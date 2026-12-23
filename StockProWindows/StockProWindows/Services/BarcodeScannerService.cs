using System.Collections.Concurrent;
using System.Diagnostics;
using System.IO;
using System.IO.Ports;
using System.Management;
using System.Media;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading.Channels;
using System.Windows;
using Microsoft.EntityFrameworkCore;
using Microsoft.Win32;
using StockProWindows.Models;

namespace StockProWindows.Services;

public record EscanerDetectado(
    string Nombre,
    string TipoConexion,
    string PuertoOId,
    string Estado,
    string DetalleDriver = "");

public record EscannerAprendido(
    string SignatureVidPid,
    string Nombre,
    string TipoConexion,
    DateTime AprendidoEn);

public record ResumenEscaneresConectados(
    int TotalActivos,
    int UsbCount,
    int BluetoothCount,
    int ComCount,
    int MovilQrCount,
    int HidActivoCount,
    IReadOnlyList<string> NombresActivos);

public interface IBarcodeScannerService : IDisposable
{
    IReadOnlyList<EscanerDetectado> EscaneresDetectados { get; }
    IReadOnlyList<DispositivoEscaneoInfo> DispositivosUniversales { get; }
    IReadOnlyList<RegistroErrorEscaneo> RegistroErrores { get; }
    ConfiguracionEscaneo Configuracion { get; }

    string? PuertoComActivo { get; }
    bool EscuchaComActiva { get; }
    bool EsperandoCalibracion { get; }
    string? DispositivoHidCalibrado { get; }
    bool UltimaTeclaFueDeEscanerReconocido { get; }

    event Action<string>? CodigoEscaneado;
    event Action<LecturaEscaneo>? LecturaUniversalRecibida;
    event Action<string, string?>? FotoMovilRecibida;
    event Action<IReadOnlyList<EscanerDetectado>>? DispositivosActualizados;
    event Action? DispositivosUniversalesActualizados;
    event Action? ErroresActualizados;
    event Action<string>? EstadoCambiado;
    event Func<string, Task>? PingDispositivoRemotoSolicitado;
    event Func<string, string, bool, bool, bool, bool, Task>? CodigoActivoMovilSolicitado;

    List<EscanerDetectado> DetectarEscaneresWindows();
    ResumenEscaneresConectados ObtenerResumenEscaneresConectados();
    bool ConectarPuertoCom(string puertoCom, int baudRate = 9600);
    void DesconectarPuertoCom();
    void IniciarCalibracionHid();
    void RegistrarRawInput(IntPtr hwnd);
    bool ProcesarMensajeVentana(int msg, IntPtr wParam, IntPtr lParam);
    bool ProcesarTeclaHidGlobal(string? textoTecla, bool esTerminador);

    void ActualizarConfiguracion(ConfiguracionEscaneo nuevaConfig);
    bool EsTerminadorConfigurado(bool esEnter, bool esTab);
    bool RecibirCodigoExterno(
        string codigoRaw,
        string dispositivoId,
        string nombreDispositivo,
        TipoDispositivoEscaneo tipo,
        string metodoConexion,
        string formato = "BARCODE",
        bool reproducirBeep = true);
    bool RecibirFotoMovil(
        string imagenBase64ODataUrl,
        string dispositivoId,
        string nombreDispositivo,
        string? codigoSugerido,
        out string? rutaRelativa);
    void RegistrarOActualizarDispositivoRemoto(DispositivoEscaneoInfo info);
    void MarcarEstadoDispositivo(string dispositivoId, EstadoDispositivoEscaneo estado, string? motivo = null);
    bool EsDispositivoBloqueado(string dispositivoId);
    void ConectarODesconectarDispositivo(string dispositivoId);
    Task<string> ProbarDispositivoAsync(string dispositivoId);
    void RegistrarLog(string dispositivo, string origen, string mensaje, string nivel = "Error");
    void LimpiarRegistroErrores();
    void SincronizarCodigoActivoConMovil(string codigo, string nombre, bool existe, bool tieneFoto, bool solicitarFoto = false, bool fotoEliminada = false);
}

public class BarcodeScannerService : IBarcodeScannerService
{
    private sealed class HidBufferState
    {
        public StringBuilder Buffer { get; } = new();
        public Stopwatch Stopwatch { get; } = new();
        public string DevicePath { get; set; } = string.Empty;
        public string DeviceName { get; set; } = "Escáner HID";
        public TipoDispositivoEscaneo Tipo { get; set; } = TipoDispositivoEscaneo.UsbHid;
        public DateTime LastActivityUtc { get; set; } = DateTime.UtcNow;
    }

    private SerialPort? _serialPort;
    private readonly StringBuilder _serialLineBuffer = new();
    private readonly object _serialLock = new();
    private readonly System.Timers.Timer _serialQuietTimer;

    private ManagementEventWatcher? _plugInWatcher;
    private ManagementEventWatcher? _unplugWatcher;
    private readonly System.Timers.Timer _hotPlugDebounceTimer;
    private int _deteccionAutoEnCurso;
    private int _deteccionAutoPendiente;
    private string? _mensajeHotPlugPendiente;

    private readonly object _hidLock = new();
    private readonly Dictionary<IntPtr, HidBufferState> _hidBuffers = new();
    private readonly System.Timers.Timer _hidQuietTimer;

    private IntPtr _lastRawKeyboardHandle = IntPtr.Zero;
    private string _lastRawKeyboardPath = string.Empty;
    private DateTime _lastRawKeyboardEventUtc = DateTime.MinValue;
    private IntPtr _calibratedRawHandle = IntPtr.Zero;

    private readonly List<EscannerAprendido> _aprendidos = [];
    private readonly ConcurrentDictionary<string, DispositivoEscaneoInfo> _dispositivosMapa = new(StringComparer.OrdinalIgnoreCase);
    private readonly ConcurrentDictionary<string, DateTime> _ultimoEscaneoPorClave = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, bool> _dispositivosBloqueados = new(StringComparer.OrdinalIgnoreCase);
    private readonly List<RegistroErrorEscaneo> _registroErrores = [];
    private readonly object _erroresLock = new();

    private readonly Channel<LecturaEscaneo> _scanChannel = Channel.CreateUnbounded<LecturaEscaneo>(
        new UnboundedChannelOptions { SingleReader = true, SingleWriter = false });
    private readonly CancellationTokenSource _disposeCts = new();
    private volatile bool _disposed;

    private static readonly string LearnedScannersFilePath =
        StockProWindows.Data.AppStoragePaths.LearnedScannersFilePath;
    private static readonly string ScannerConfigFilePath =
        StockProWindows.Data.AppStoragePaths.ScannerConfigFilePath;

    // Vendor IDs (VID) reales de fabricantes POS y chipsets OEM usados por escáneres USB/Bluetooth
    private static readonly Dictionary<string, string> KnownScannerVendors = new(StringComparer.OrdinalIgnoreCase)
    {
        ["05E0"] = "Zebra / Symbol / Motorola",
        ["0C2E"] = "Honeywell / Metrologic",
        ["0536"] = "Hand Held / Honeywell / Intermec",
        ["05F9"] = "Datalogic / PSC",
        ["080C"] = "Datalogic Scanning",
        ["1EAB"] = "Newland Auto-ID",
        ["065A"] = "Opticon",
        ["1BA4"] = "Socket Mobile (Bluetooth)",
        ["1685"] = "CipherLab",
        ["11D8"] = "Code Corporation",
        ["28E9"] = "Unitech",
        ["2DD6"] = "Cino / FuzzyScan",
        ["1504"] = "Bixolon / POS",
        ["04B8"] = "Epson POS",
        ["0AA7"] = "Wasp Barcode",
        ["2017"] = "Inateck Barcode Scanner",
        ["0483"] = "STMicroelectronics (Escáner OEM / Virtual COM)",
        ["04D9"] = "Holtek HID (Escáner Genérico / OEM)",
        ["27DD"] = "Escáner OEM / Netum / Tera",
        ["258A"] = "Escáner HID OEM / Wireless",
        ["1D57"] = "Escáner Inalámbrico 2.4GHz",
        ["1A86"] = "USB-Serial CH340 (Escáner COM)",
        ["10C4"] = "Silicon Labs CP210x (Escáner COM)",
        ["0403"] = "FTDI USB-Serial (Escáner COM)",
        ["067B"] = "Prolific USB-Serial (Escáner COM)"
    };

    private static readonly string[] PalabrasClaveEscaner =
    [
        "barcode", "scanner", "escáner", "escaner", "lector", "honeywell", "zebra", "symbol",
        "motorola", "datalogic", "newland", "opticon", "intermec", "unitech", "metrologic",
        "eyoyo", "netum", "munbyn", "tera", "steren", "epcom", "ec line", "ecline", "3nstar",
        "ghia", "symcode", "inateck", "nadamoo", "alacrity", "wonenice", "yanzeo", "sunmi",
        "posiflex", "wasp", "cipherlab", "cino", "corescanner", "opos", "hid pos", "spp",
        "socket mobile", "socketscan", "ring scanner", "handheld scanner", "laser scanner",
        "2d scanner", "1d scanner", "qr scanner", "code reader", "imager", "ccd scanner",
        "ds2278", "ds2208", "cs6080", "li4278", "voyager", "xenon", "granit", "hyperion",
        "bcst", "c750", "e800", "hw0002", "hw0005", "ct10x", "ct20", "taohorse"
    ];

    private static readonly HashSet<string> PnpClassesExcluidas = new(StringComparer.OrdinalIgnoreCase)
    {
        "Net", "NetService", "NetTrans", "NetClient", "System", "SoftwareComponent",
        "AudioEndpoint", "MEDIA", "Display", "Battery", "DiskDrive", "Volume",
        "Processor", "Printer", "PrintQueue", "Firmware", "Camera", "Monitor",
        "SecurityDevices", "WSDPrintDevice", "USBDeviceHub"
    };

    private static readonly string[] PalabrasExcluidasSistema =
    [
        "wan miniport", "pppoe", "l2tp", "pptp", "sstp", "ikev2", "ras async",
        "ndis", "tap-windows", "vpn", "ethernet", "wi-fi", "wifi", "wireless lan",
        "collector", "telemetry", "telemetria", "diagnostic", "updater", "software protection",
        "root hub", "realtek", "nvidia", "amd ", "radeon", "geforce", "intel(r) ",
        "touchpad", "trackpad", "webcam", "microphone", "speaker", "headset"
    ];

    private static bool CoincidePalabraClaveEscaner(string? texto)
    {
        if (string.IsNullOrWhiteSpace(texto)) return false;
        foreach (string kw in PalabrasClaveEscaner)
        {
            if (Regex.IsMatch(texto, $@"(?<![A-Za-z0-9]){Regex.Escape(kw)}(?![A-Za-z0-9])", RegexOptions.IgnoreCase))
                return true;
        }
        return false;
    }

    private static bool EsHardwareOServicioExcluido(params string?[] campos)
    {
        foreach (string? campo in campos)
        {
            if (string.IsNullOrWhiteSpace(campo)) continue;
            if (PalabrasExcluidasSistema.Any(ex => campo.Contains(ex, StringComparison.OrdinalIgnoreCase)))
                return true;
        }
        return false;
    }

    public IReadOnlyList<EscanerDetectado> EscaneresDetectados { get; private set; } = [];

    public IReadOnlyList<DispositivoEscaneoInfo> DispositivosUniversales =>
        _dispositivosMapa.Values
            .OrderBy(d => d.TipoDispositivo)
            .ThenBy(d => d.Nombre, StringComparer.CurrentCultureIgnoreCase)
            .ToList();

    public IReadOnlyList<RegistroErrorEscaneo> RegistroErrores
    {
        get
        {
            lock (_erroresLock)
                return _registroErrores.ToList();
        }
    }

    public ConfiguracionEscaneo Configuracion { get; private set; } = new();

    public string? PuertoComActivo => _serialPort?.IsOpen == true ? _serialPort.PortName : null;
    public bool EscuchaComActiva => _serialPort?.IsOpen == true;
    public bool EsperandoCalibracion { get; private set; }
    public string? DispositivoHidCalibrado { get; private set; }

    public bool UltimaTeclaFueDeEscanerReconocido
    {
        get
        {
            if ((DateTime.UtcNow - _lastRawKeyboardEventUtc).TotalMilliseconds > 250)
                return false;

            if (_lastRawKeyboardHandle == IntPtr.Zero)
                return false;

            if (_calibratedRawHandle != IntPtr.Zero && _calibratedRawHandle == _lastRawKeyboardHandle)
                return true;

            if (string.IsNullOrWhiteSpace(_lastRawKeyboardPath))
                return false;

            if (EsRutaBluetooth(_lastRawKeyboardPath))
                return true;

            string vid = ExtraerTokenHex(_lastRawKeyboardPath, "VID_");
            if (KnownScannerVendors.ContainsKey(vid))
                return true;

            string sig = ExtraerFirmaVidPid(_lastRawKeyboardPath);
            return !string.IsNullOrEmpty(sig) &&
                   _aprendidos.Any(a => a.SignatureVidPid.Equals(sig, StringComparison.OrdinalIgnoreCase));
        }
    }

    public event Action<string>? CodigoEscaneado;
    public event Action<LecturaEscaneo>? LecturaUniversalRecibida;
    public event Action<string, string?>? FotoMovilRecibida;
    public event Action<IReadOnlyList<EscanerDetectado>>? DispositivosActualizados;
    public event Action? DispositivosUniversalesActualizados;
    public event Action? ErroresActualizados;
    public event Action<string>? EstadoCambiado;
    public event Func<string, Task>? PingDispositivoRemotoSolicitado;
    public event Func<string, string, bool, bool, bool, bool, Task>? CodigoActivoMovilSolicitado;

    public BarcodeScannerService()
    {
        CargarConfiguracion();
        CargarEscanneresAprendidos();

        _hidQuietTimer = new System.Timers.Timer(Math.Clamp(Configuracion.TiempoPausaSinTerminadorMs, 60, 500))
        {
            AutoReset = false
        };
        _hidQuietTimer.Elapsed += (_, _) => FlushHidQuietBuffers();

        _serialQuietTimer = new System.Timers.Timer(120) { AutoReset = false };
        _serialQuietTimer.Elapsed += (_, _) => FlushSerialQuietBuffer();

        _hotPlugDebounceTimer = new System.Timers.Timer(280) { AutoReset = false };
        _hotPlugDebounceTimer.Elapsed += (_, _) => EjecutarDeteccionAutomaticaFondo();

        _ = Task.Run(() => ProcesarColaLecturasAsync(_disposeCts.Token));

        IniciarMonitorHotPlug();
    }

    private void SafeBeginInvoke(Action action)
    {
        if (_disposed) return;
        try
        {
            var dispatcher = Application.Current?.Dispatcher;
            if (dispatcher is null)
            {
                return;
            }
            if (dispatcher.HasShutdownStarted || dispatcher.HasShutdownFinished)
                return;

            if (dispatcher.CheckAccess())
            {
                action();
            }
            else
            {
                dispatcher.BeginInvoke(() =>
                {
                    if (_disposed || dispatcher.HasShutdownStarted || dispatcher.HasShutdownFinished)
                        return;
                    try { action(); } catch { }
                });
            }
        }
        catch
        {
            // Ignorar durante el cierre de la aplicación
        }
    }

    private async Task ProcesarColaLecturasAsync(CancellationToken ct)
    {
        try
        {
            await foreach (var lectura in _scanChannel.Reader.ReadAllAsync(ct))
            {
                if (_disposed || ct.IsCancellationRequested)
                    break;

                try
                {
                    var dispatcher = Application.Current?.Dispatcher;
                    if (dispatcher is not null && !dispatcher.HasShutdownStarted && !dispatcher.HasShutdownFinished)
                    {
                        await dispatcher.InvokeAsync(() =>
                        {
                            if (_disposed || dispatcher.HasShutdownStarted || dispatcher.HasShutdownFinished)
                                return;
                            LecturaUniversalRecibida?.Invoke(lectura);
                            CodigoEscaneado?.Invoke(lectura.Codigo);
                        }, System.Windows.Threading.DispatcherPriority.Normal, ct);
                    }
                }
                catch (OperationCanceledException)
                {
                    break;
                }
                catch (Exception ex)
                {
                    if (!_disposed)
                    {
                        RegistrarLog(lectura.NombreDispositivo, "ProcesadorUniversal",
                            $"Error procesando lectura '{lectura.Codigo}': {ex.Message}");
                    }
                }
            }
        }
        catch (OperationCanceledException)
        {
            // Cierre normal de la aplicación
        }
    }

    private void CargarConfiguracion()
    {
        try
        {
            if (File.Exists(ScannerConfigFilePath))
            {
                string json = File.ReadAllText(ScannerConfigFilePath);
                var cfg = JsonSerializer.Deserialize<ConfiguracionEscaneo>(json);
                if (cfg is not null)
                    Configuracion = cfg;
            }
        }
        catch (Exception ex)
        {
            RegistrarLog("Sistema", "Configuración", $"No se pudo leer scanner_config.json: {ex.Message}", "Advertencia");
        }
    }

    public void ActualizarConfiguracion(ConfiguracionEscaneo nuevaConfig)
    {
        Configuracion = new ConfiguracionEscaneo
        {
            Terminador = nuevaConfig.Terminador,
            TiempoEsperaDuplicadosMs = Math.Clamp(nuevaConfig.TiempoEsperaDuplicadosMs, 0, 5000),
            TiempoPausaSinTerminadorMs = Math.Clamp(nuevaConfig.TiempoPausaSinTerminadorMs, 60, 500),
            TiempoMaxEntreTeclasHidMs = Math.Clamp(nuevaConfig.TiempoMaxEntreTeclasHidMs, 40, 250),
            ServidorWifiHabilitado = nuevaConfig.ServidorWifiHabilitado,
            PuertoHttpWifi = nuevaConfig.PuertoHttpWifi is > 1024 and < 65535 ? nuevaConfig.PuertoHttpWifi : 5842,
            PuertoHttpsWifi = nuevaConfig.PuertoHttpsWifi is > 1024 and < 65535 ? nuevaConfig.PuertoHttpsWifi : 5843,
            AutoImportarFotosBluetooth = nuevaConfig.AutoImportarFotosBluetooth,
            CarpetaFotosBluetooth = nuevaConfig.CarpetaFotosBluetooth?.Trim() ?? string.Empty
        };

        _hidQuietTimer.Interval = Configuracion.TiempoPausaSinTerminadorMs;

        try
        {
            string json = JsonSerializer.Serialize(Configuracion, new JsonSerializerOptions { WriteIndented = true });
            File.WriteAllText(ScannerConfigFilePath, json);
        }
        catch (Exception ex)
        {
            RegistrarLog("Sistema", "Configuración", $"Error al guardar scanner_config.json: {ex.Message}");
        }

        EstadoCambiado?.Invoke("Configuración de escáneres guardada correctamente.");
    }

    public bool EsTerminadorConfigurado(bool esEnter, bool esTab) => Configuracion.Terminador switch
    {
        TerminadorEscaneo.Enter => esEnter,
        TerminadorEscaneo.Tab => esTab,
        TerminadorEscaneo.EnterOTab => esEnter || esTab,
        TerminadorEscaneo.SinTerminadorPausa => esEnter || esTab,
        _ => esEnter || esTab
    };

    public bool RecibirCodigoExterno(
        string codigoRaw,
        string dispositivoId,
        string nombreDispositivo,
        TipoDispositivoEscaneo tipo,
        string metodoConexion,
        string formato = "BARCODE",
        bool reproducirBeep = true)
    {
        if (EsDispositivoBloqueado(dispositivoId))
        {
            RegistrarLog(nombreDispositivo, metodoConexion,
                $"Lectura rechazada: el dispositivo '{nombreDispositivo}' está desconectado manualmente.", "Advertencia");
            return false;
        }

        string codigoLimpio = LimpiarCodigoConservandoCeros(codigoRaw);
        if (!EsCodigoBarrasValido(codigoLimpio, formato, out string motivoInvalido))
        {
            RegistrarLog(nombreDispositivo, metodoConexion,
                $"Lectura descartada: '{codigoLimpio}' no es un código de barras válido ({motivoInvalido}).", "Advertencia");
            return false;
        }

        var ahora = DateTime.Now;
        int debounceMs = Math.Max(0, Configuracion.TiempoEsperaDuplicadosMs);
        if (debounceMs > 0)
        {
            string clave = $"{dispositivoId}||{codigoLimpio}";
            if (_ultimoEscaneoPorClave.TryGetValue(clave, out var previo))
            {
                double diff = (ahora - previo).TotalMilliseconds;
                if (diff < debounceMs)
                {
                    RegistrarLog(nombreDispositivo, metodoConexion,
                        $"Lectura duplicada bloqueada ({codigoLimpio}) en {diff:F0} ms < {debounceMs} ms.", "Info");
                    return false;
                }
            }
            _ultimoEscaneoPorClave[clave] = ahora;
        }

        ActualizarDispositivoAlLeer(dispositivoId, nombreDispositivo, tipo, metodoConexion, codigoLimpio, ahora);

        if (reproducirBeep)
            ReproducirBeepConfirmacion();

        var lectura = new LecturaEscaneo(
            codigoLimpio,
            dispositivoId,
            nombreDispositivo,
            tipo,
            metodoConexion,
            ahora,
            string.IsNullOrWhiteSpace(formato) ? "BARCODE" : formato.Trim().ToUpperInvariant());

        if (!_scanChannel.Writer.TryWrite(lectura))
        {
            RegistrarLog(nombreDispositivo, metodoConexion, $"No se pudo encolar la lectura '{codigoLimpio}'.");
            return false;
        }

        return true;
    }

    public bool RecibirFotoMovil(
        string imagenBase64ODataUrl,
        string dispositivoId,
        string nombreDispositivo,
        string? codigoSugerido,
        out string? rutaRelativa)
    {
        rutaRelativa = null;
        if (_disposed || EsDispositivoBloqueado(dispositivoId) || string.IsNullOrWhiteSpace(imagenBase64ODataUrl))
            return false;

        try
        {
            string raw = imagenBase64ODataUrl.Trim();
            string ext = ".jpg";
            int commaIdx = raw.IndexOf(',');
            if (raw.StartsWith("data:", StringComparison.OrdinalIgnoreCase) && commaIdx > 0)
            {
                string header = raw[..commaIdx];
                if (header.Contains("image/png", StringComparison.OrdinalIgnoreCase)) ext = ".png";
                else if (header.Contains("image/webp", StringComparison.OrdinalIgnoreCase)) ext = ".webp";
                raw = raw[(commaIdx + 1)..];
            }

            byte[] bytes = Convert.FromBase64String(raw);
            if (bytes.Length == 0 || bytes.Length > 4_194_304)
                return false;

            Directory.CreateDirectory(StockProWindows.Data.AppStoragePaths.ImagesFolderPath);
            string prefix = string.IsNullOrWhiteSpace(codigoSugerido)
                ? "MOVIL"
                : string.Concat(codigoSugerido.Trim().Select(c => Path.GetInvalidFileNameChars().Contains(c) ? '_' : c));
            string uniqueSuffix = Guid.NewGuid().ToString("N")[..4];
            string fileName = $"FOTO_{prefix}_{DateTime.Now:yyyyMMddHHmmssfff}_{uniqueSuffix}{ext}";
            string fullPath = Path.Combine(StockProWindows.Data.AppStoragePaths.ImagesFolderPath, fileName);
            File.WriteAllBytes(fullPath, bytes);

            rutaRelativa = Path.Combine("ImagenesProductos", fileName);
            string capturedRuta = rutaRelativa;
            string? capturedCode = string.IsNullOrWhiteSpace(codigoSugerido) ? null : LimpiarCodigoConservandoCeros(codigoSugerido);

            ReproducirBeepConfirmacion();
            SafeBeginInvoke(() =>
            {
                FotoMovilRecibida?.Invoke(capturedRuta, capturedCode);
                EstadoCambiado?.Invoke($"Foto de producto recibida desde '{nombreDispositivo}'.");
            });
            return true;
        }
        catch (Exception ex)
        {
            RegistrarLog(nombreDispositivo, "Foto Móvil", $"No se pudo procesar fotografía: {ex.Message}", "Advertencia");
            return false;
        }
    }

    public static string LimpiarCodigoConservandoCeros(string? raw)
    {
        if (string.IsNullOrEmpty(raw))
            return string.Empty;

        var sb = new StringBuilder(raw.Length);
        foreach (char c in raw)
        {
            if (c == '\r' || c == '\n' || c == '\t' || c == '\0')
                continue;
            if (!char.IsControl(c))
                sb.Append(c);
        }
        return sb.ToString().Trim();
    }

    private static readonly Regex BarcodeCharsetRegex = new(@"^[A-Za-z0-9\-_./+$*#]+$", RegexOptions.Compiled);
    private static readonly Regex DecimalPriceRegex = new(@"^-?\d+[,.]\d+$", RegexOptions.Compiled);

    public static bool EsDigitoVerificadorGtinValido(string code)
    {
        if (string.IsNullOrEmpty(code) || !code.All(char.IsDigit))
            return true;
        if (code.Length is not (8 or 12 or 13 or 14))
            return true;

        int sum = 0;
        for (int i = code.Length - 2, pos = 0; i >= 0; i--, pos++)
        {
            int digit = code[i] - '0';
            sum += digit * (pos % 2 == 0 ? 3 : 1);
        }
        int expected = (10 - (sum % 10)) % 10;
        return expected == (code[^1] - '0');
    }

    public static bool EsCodigoBarrasValido(string? raw, string? formato, out string motivo)
    {
        string clean = LimpiarCodigoConservandoCeros(raw);
        if (string.IsNullOrEmpty(clean))
        {
            motivo = "El código está vacío o no contiene caracteres válidos.";
            return false;
        }

        if (clean.Any(char.IsWhiteSpace))
        {
            motivo = "Un código de barras no puede contener espacios internos ni saltos de línea.";
            return false;
        }

        if (clean.Length < 6)
        {
            motivo = $"Tiene solo {clean.Length} caracter(es). Los números cortos (1, 2, 10, 50, 100...) son cantidades o precios, no códigos de barras (mínimo 6 caracteres).";
            return false;
        }

        if (clean.Length > 64)
        {
            motivo = "Excede la longitud máxima admitida para códigos de barras (máximo 64 caracteres).";
            return false;
        }

        if (clean[0] is '$' or '€' or '£' or '¥' ||
            DecimalPriceRegex.IsMatch(clean) ||
            clean.Contains('%') ||
            clean.Contains('='))
        {
            motivo = "Parece un precio, cantidad monetaria o valor decimal, no un código de barras.";
            return false;
        }

        if (!BarcodeCharsetRegex.IsMatch(clean))
        {
            motivo = "Contiene caracteres no permitidos en códigos de barras (signos de puntuación, comas, acentos o caracteres especiales).";
            return false;
        }

        string fmtUpper = (formato ?? string.Empty).ToUpperInvariant();
        bool esGtinExplicito =
            fmtUpper.Contains("EAN_13") || fmtUpper.Contains("EAN-13") || fmtUpper == "13" ||
            fmtUpper.Contains("EAN_8") || fmtUpper.Contains("EAN-8") || fmtUpper == "8" ||
            fmtUpper.Contains("UPC_A") || fmtUpper.Contains("UPC-A") || fmtUpper == "14";

        if (esGtinExplicito && clean.All(char.IsDigit) && clean.Length is 8 or 12 or 13 or 14 && !EsDigitoVerificadorGtinValido(clean))
        {
            motivo = $"El dígito verificador GS1/EAN no coincide para el formato {formato}.";
            return false;
        }

        motivo = string.Empty;
        return true;
    }

    public static bool EsCodigoBarrasValido(string? raw, string? formato = null) =>
        EsCodigoBarrasValido(raw, formato, out _);

    public static List<string> ObtenerCandidatosEquivalentesCodigo(string? raw)
    {
        string clean = LimpiarCodigoConservandoCeros(raw);
        var candidatos = new List<string>();
        if (string.IsNullOrEmpty(clean))
            return candidatos;

        void AgregarUnico(string val)
        {
            if (!string.IsNullOrEmpty(val) && !candidatos.Contains(val, StringComparer.OrdinalIgnoreCase))
                candidatos.Add(val);
        }

        AgregarUnico(clean);
        string sinEspacios = string.Concat(clean.Where(c => !char.IsWhiteSpace(c)));
        AgregarUnico(sinEspacios);

        if (sinEspacios.All(char.IsDigit))
        {
            if (sinEspacios.Length == 13 && sinEspacios.StartsWith('0'))
                AgregarUnico(sinEspacios[1..]);
            if (sinEspacios.Length == 12)
                AgregarUnico("0" + sinEspacios);
            if (sinEspacios.Length == 14 && sinEspacios.StartsWith('0'))
            {
                AgregarUnico(sinEspacios[1..]);
                if (sinEspacios.StartsWith("00", StringComparison.Ordinal))
                    AgregarUnico(sinEspacios[2..]);
            }
        }

        return candidatos;
    }

    public static async Task<Producto?> BuscarProductoPorCodigoEquivalenteAsync(
        IQueryable<Producto> query,
        string? rawCode)
    {
        var candidatos = ObtenerCandidatosEquivalentesCodigo(rawCode);
        if (candidatos.Count == 0)
            return null;

        var candidatosLower = candidatos.Select(c => c.ToLowerInvariant()).ToList();
        var posibles = await query
            .Where(p => candidatosLower.Contains(p.CodigoBarras.ToLower()))
            .ToListAsync();

        if (posibles.Count > 0)
        {
            foreach (string cand in candidatos)
            {
                var exacto = posibles.FirstOrDefault(p =>
                    string.Equals(LimpiarCodigoConservandoCeros(p.CodigoBarras), cand, StringComparison.OrdinalIgnoreCase));
                if (exacto is not null)
                    return exacto;
            }
            return posibles[0];
        }

        string soloDigitos = string.Concat(candidatos[0].Where(c => !char.IsWhiteSpace(c)));
        if (soloDigitos.Length >= 6 && soloDigitos.All(char.IsDigit))
        {
            string sinCeros = soloDigitos.TrimStart('0');
            if (sinCeros.Length >= 6)
            {
                var terminadosIgual = await query
                    .Where(p => p.CodigoBarras.EndsWith(sinCeros))
                    .ToListAsync();

                var equivalentes = terminadosIgual
                    .Where(p =>
                    {
                        string norm = string.Concat(LimpiarCodigoConservandoCeros(p.CodigoBarras).Where(c => !char.IsWhiteSpace(c)));
                        return norm.Length >= 6 && norm.All(char.IsDigit) && norm.TrimStart('0') == sinCeros;
                    })
                    .ToList();

                if (equivalentes.Count == 1)
                    return equivalentes[0];
            }
        }

        return null;
    }

    private void ActualizarDispositivoAlLeer(
        string id,
        string nombre,
        TipoDispositivoEscaneo tipo,
        string metodo,
        string codigo,
        DateTime fechaHora)
    {
        if (_disposed) return;

        var dev = _dispositivosMapa.GetOrAdd(id, _ => new DispositivoEscaneoInfo
        {
            Id = id,
            TipoDispositivo = tipo,
            PuertoOId = id,
            Nombre = nombre,
            MetodoConexion = metodo,
            PuedeConectarDesconectar = tipo is TipoDispositivoEscaneo.UsbCom or TipoDispositivoEscaneo.BluetoothSpp or TipoDispositivoEscaneo.AndroidWifi
        });

        SafeBeginInvoke(() =>
        {
            dev.Nombre = nombre;
            dev.MetodoConexion = metodo;
            dev.Estado = EstadoDispositivoEscaneo.Conectado;
            dev.UltimoCodigo = codigo;
            dev.UltimaLecturaFechaHora = fechaHora;
            dev.LecturasTotales += 1;
            DispositivosUniversalesActualizados?.Invoke();
        });
    }

    public void RegistrarOActualizarDispositivoRemoto(DispositivoEscaneoInfo info)
    {
        if (_disposed) return;
        _dispositivosMapa.AddOrUpdate(
            info.Id,
            _ => info,
            (_, existing) =>
            {
                existing.Nombre = info.Nombre;
                existing.MetodoConexion = info.MetodoConexion;
                if (!EsDispositivoBloqueado(info.Id))
                    existing.Estado = info.Estado;
                existing.DetalleDriver = info.DetalleDriver;
                return existing;
            });

        NotificarDispositivosUniversales();
    }

    public void MarcarEstadoDispositivo(string dispositivoId, EstadoDispositivoEscaneo estado, string? motivo = null)
    {
        if (_disposed) return;
        if (_dispositivosMapa.TryGetValue(dispositivoId, out var dev))
        {
            SafeBeginInvoke(() =>
            {
                dev.Estado = estado;
                if (!string.IsNullOrWhiteSpace(motivo))
                    dev.DetalleDriver = motivo;
                DispositivosUniversalesActualizados?.Invoke();
            });
        }
    }

    public bool EsDispositivoBloqueado(string dispositivoId) =>
        _dispositivosBloqueados.TryGetValue(dispositivoId, out bool blocked) && blocked;

    public void ConectarODesconectarDispositivo(string dispositivoId)
    {
        if (!_dispositivosMapa.TryGetValue(dispositivoId, out var dev))
        {
            RegistrarLog(dispositivoId, "Dispositivos", "Dispositivo no encontrado para cambiar estado.");
            return;
        }

        if (dev.TipoDispositivo is TipoDispositivoEscaneo.UsbCom or TipoDispositivoEscaneo.BluetoothSpp)
        {
            if (dev.Estado == EstadoDispositivoEscaneo.Conectado &&
                string.Equals(PuertoComActivo, dev.PuertoOId, StringComparison.OrdinalIgnoreCase))
            {
                DesconectarPuertoCom();
                dev.Estado = EstadoDispositivoEscaneo.Desconectado;
                _dispositivosBloqueados[dev.Id] = true;
                EstadoCambiado?.Invoke($"Escáner / Puerto '{dev.Nombre}' ({dev.PuertoOId}) desconectado. Puedes volver a conectarlo en cualquier momento.");
            }
            else
            {
                _dispositivosBloqueados.TryRemove(dev.Id, out _);
                bool ok = ConectarPuertoCom(dev.PuertoOId);
                dev.Estado = ok ? EstadoDispositivoEscaneo.Conectado : EstadoDispositivoEscaneo.Desconectado;
                if (ok)
                {
                    EstadoCambiado?.Invoke($"Escáner conectado exitosamente: '{dev.Nombre}' ({dev.PuertoOId}).");
                }
                else
                {
                    EstadoCambiado?.Invoke($"No se pudo conectar el escáner '{dev.Nombre}'. Verifica que esté encendido y emparejado.");
                }
            }
            NotificarDispositivosUniversales();
            return;
        }

        if (dev.TipoDispositivo == TipoDispositivoEscaneo.AndroidWifi)
        {
            if (dev.Estado == EstadoDispositivoEscaneo.Conectado)
            {
                _dispositivosBloqueados[dev.Id] = true;
                dev.Estado = EstadoDispositivoEscaneo.Desconectado;
                EstadoCambiado?.Invoke($"Celular / Teléfono '{dev.Nombre}' desconectado.");
            }
            else
            {
                _dispositivosBloqueados.TryRemove(dev.Id, out _);
                dev.Estado = EstadoDispositivoEscaneo.EsperandoConexion;
                EstadoCambiado?.Invoke($"Celular / Teléfono '{dev.Nombre}' reconectado. Esperando lectura.");
            }
            NotificarDispositivosUniversales();
            return;
        }

        if (dev.TipoDispositivo is TipoDispositivoEscaneo.UsbHid or TipoDispositivoEscaneo.BluetoothHid)
        {
            if (dev.Estado == EstadoDispositivoEscaneo.Conectado)
            {
                _dispositivosBloqueados[dev.Id] = true;
                dev.Estado = EstadoDispositivoEscaneo.Desconectado;
                EstadoCambiado?.Invoke($"Escáner '{dev.Nombre}' desconectado. Puedes volver a conectarlo cuando desees.");
            }
            else
            {
                _dispositivosBloqueados.TryRemove(dev.Id, out _);
                dev.Estado = EstadoDispositivoEscaneo.Conectado;
                EstadoCambiado?.Invoke($"Escáner '{dev.Nombre}' reconectado y listo para escanear.");
            }
            NotificarDispositivosUniversales();
        }
    }

    public async Task<string> ProbarDispositivoAsync(string dispositivoId)
    {
        if (!_dispositivosMapa.TryGetValue(dispositivoId, out var dev))
            return "Dispositivo no encontrado.";

        if (EsDispositivoBloqueado(dev.Id) || dev.Estado == EstadoDispositivoEscaneo.Desconectado)
        {
            string msgErr = $"El dispositivo '{dev.Nombre}' está desconectado. Presiona 'Conectar' primero.";
            RegistrarLog(dev.Nombre, dev.MetodoConexion, msgErr, "Advertencia");
            return msgErr;
        }

        if (dev.TipoDispositivo is TipoDispositivoEscaneo.UsbCom or TipoDispositivoEscaneo.BluetoothSpp)
        {
            if (_serialPort is not null && _serialPort.IsOpen &&
                string.Equals(_serialPort.PortName, dev.PuertoOId, StringComparison.OrdinalIgnoreCase))
            {
                ReproducirBeepConfirmacion();
                return $"Puerto {dev.PuertoOId} abierto a {_serialPort.BaudRate} bps ({_serialPort.BytesToRead} bytes en espera). Escanea un código ahora para comprobar.";
            }

            bool ok = ConectarPuertoCom(dev.PuertoOId);
            return ok
                ? $"Conexión verificada correctamente en {dev.PuertoOId}."
                : $"No se pudo abrir {dev.PuertoOId}. Verifica que esté emparejado y libre.";
        }

        if (dev.TipoDispositivo == TipoDispositivoEscaneo.AndroidWifi)
        {
            if (PingDispositivoRemotoSolicitado is not null)
            {
                await PingDispositivoRemotoSolicitado.Invoke(dev.Id);
            }
            return $"Ping de prueba enviado al teléfono '{dev.Nombre}'. Revisa la confirmación visual/sonora en el celular o escanea un código.";
        }

        IniciarCalibracionHid();
        ReproducirBeepConfirmacion();
        return $"Receptor HID listo para '{dev.Nombre}'. Apunta el lector a cualquier código de barras para comprobar recepción inmediata.";
    }

    public void RegistrarLog(string dispositivo, string origen, string mensaje, string nivel = "Error")
    {
        if (_disposed) return;

        lock (_erroresLock)
        {
            _registroErrores.Insert(0, new RegistroErrorEscaneo(DateTime.Now, dispositivo, origen, mensaje, nivel));
            if (_registroErrores.Count > 150)
                _registroErrores.RemoveRange(150, _registroErrores.Count - 150);
        }

        SafeBeginInvoke(() => ErroresActualizados?.Invoke());
    }

    public void LimpiarRegistroErrores()
    {
        lock (_erroresLock)
            _registroErrores.Clear();
        SafeBeginInvoke(() => ErroresActualizados?.Invoke());
    }

    public void SincronizarCodigoActivoConMovil(string codigo, string nombre, bool existe, bool tieneFoto, bool solicitarFoto = false, bool fotoEliminada = false)
    {
        if (_disposed) return;
        string clean = LimpiarCodigoConservandoCeros(codigo);
        if ((string.IsNullOrEmpty(clean) && !solicitarFoto && !fotoEliminada) || CodigoActivoMovilSolicitado is null)
            return;

        _ = Task.Run(async () =>
        {
            try
            {
                await CodigoActivoMovilSolicitado.Invoke(clean, nombre ?? string.Empty, existe, tieneFoto, solicitarFoto, fotoEliminada);
            }
            catch
            {
                // Ignorar error de difusión al móvil
            }
        });
    }

    private void NotificarDispositivosUniversales()
    {
        SafeBeginInvoke(() => DispositivosUniversalesActualizados?.Invoke());
    }

    private void CargarEscanneresAprendidos()
    {
        try
        {
            if (!File.Exists(LearnedScannersFilePath)) return;
            string json = File.ReadAllText(LearnedScannersFilePath);
            var list = JsonSerializer.Deserialize<List<EscannerAprendido>>(json);
            if (list is not null)
            {
                _aprendidos.Clear();
                _aprendidos.AddRange(list);
            }
        }
        catch (Exception ex)
        {
            RegistrarLog("Sistema", "Aprendizaje HID", $"No se pudo leer scanners_aprendidos.json: {ex.Message}", "Advertencia");
        }
    }

    private void GuardarEscanneresAprendidos()
    {
        try
        {
            string json = JsonSerializer.Serialize(_aprendidos, new JsonSerializerOptions { WriteIndented = true });
            File.WriteAllText(LearnedScannersFilePath, json);
        }
        catch (Exception ex)
        {
            RegistrarLog("Sistema", "Aprendizaje HID", $"No se pudo guardar scanners_aprendidos.json: {ex.Message}", "Advertencia");
        }
    }

    private void RegistrarAprendizajeAutomaticoSiAplica()
    {
        if (_lastRawKeyboardHandle == IntPtr.Zero || string.IsNullOrWhiteSpace(_lastRawKeyboardPath))
            return;

        string sig = ExtraerFirmaVidPid(_lastRawKeyboardPath);
        if (string.IsNullOrWhiteSpace(sig)) return;

        bool yaExiste = _aprendidos.Any(a =>
            a.SignatureVidPid.Equals(sig, StringComparison.OrdinalIgnoreCase));

        if (!yaExiste)
        {
            bool esBt = EsRutaBluetooth(_lastRawKeyboardPath);
            string vid = ExtraerTokenHex(_lastRawKeyboardPath, "VID_");
            KnownScannerVendors.TryGetValue(vid, out string? marca);

            var nuevo = new EscannerAprendido(
                sig,
                marca is not null ? $"Escáner {marca}" : $"Escáner HID Aprendido ({sig})",
                esBt ? "Bluetooth HID (Aprendido)" : "USB HID (Aprendido)",
                DateTime.Now);

            _aprendidos.Add(nuevo);
            GuardarEscanneresAprendidos();
            SafeBeginInvoke(() =>
            {
                EstadoCambiado?.Invoke($"Nuevo escáner reconocido automáticamente y guardado: {nuevo.Nombre}");
                DetectarEscaneresWindows();
            });
        }
    }

    private void ProgramarDeteccionAutomatica(string? mensajeEstado = null, int delayMs = 280)
    {
        if (_disposed) return;

        if (!string.IsNullOrWhiteSpace(mensajeEstado))
            _mensajeHotPlugPendiente = mensajeEstado;

        try
        {
            _hotPlugDebounceTimer.Stop();
            _hotPlugDebounceTimer.Interval = Math.Clamp(delayMs, 80, 1500);
            _hotPlugDebounceTimer.Start();
        }
        catch
        {
            // Ignorar si ya se está cerrando
        }
    }

    private void EjecutarDeteccionAutomaticaFondo()
    {
        if (_disposed) return;
        if (Interlocked.Exchange(ref _deteccionAutoEnCurso, 1) == 1)
        {
            Interlocked.Exchange(ref _deteccionAutoPendiente, 1);
            return;
        }

        _ = Task.Run(() =>
        {
            try
            {
                do
                {
                    Interlocked.Exchange(ref _deteccionAutoPendiente, 0);
                    if (_disposed) break;

                    string? msg = Interlocked.Exchange(ref _mensajeHotPlugPendiente, null);
                    DetectarEscaneresWindows();
                    if (!string.IsNullOrWhiteSpace(msg))
                        SafeBeginInvoke(() => EstadoCambiado?.Invoke(msg));
                }
                while (!_disposed && Interlocked.Exchange(ref _deteccionAutoPendiente, 0) == 1);
            }
            catch
            {
                // Ignorar errores transitorios durante hot-plug
            }
            finally
            {
                Interlocked.Exchange(ref _deteccionAutoEnCurso, 0);
                if (!_disposed && Interlocked.CompareExchange(ref _deteccionAutoPendiente, 0, 1) == 1)
                    EjecutarDeteccionAutomaticaFondo();
            }
        });
    }

    private void IniciarMonitorHotPlug()
    {
        try
        {
            var insertQuery = new WqlEventQuery(
                "SELECT * FROM __InstanceCreationEvent WITHIN 2 WHERE TargetInstance ISA 'Win32_PnPEntity'");
            _plugInWatcher = new ManagementEventWatcher(insertQuery);
            _plugInWatcher.EventArrived += (sender, e) =>
            {
                if (_disposed) return;
                string infoDispositivo = "Dispositivo USB / Bluetooth";
                try
                {
                    if (e.NewEvent?["TargetInstance"] is ManagementBaseObject target)
                    {
                        string rawName = target["Name"]?.ToString() ?? "";
                        string rawId = target["DeviceID"]?.ToString() ?? "";
                        string pnpClass = target["PNPClass"]?.ToString() ?? "";
                        string desc = target["Description"]?.ToString() ?? "";

                        bool esBt = EsRutaBluetooth(rawId) || pnpClass.Equals("Bluetooth", StringComparison.OrdinalIgnoreCase);
                        bool esCelular = rawName.Contains("phone", StringComparison.OrdinalIgnoreCase) ||
                                         rawName.Contains("celular", StringComparison.OrdinalIgnoreCase) ||
                                         rawName.Contains("smartphone", StringComparison.OrdinalIgnoreCase) ||
                                         rawName.Contains("android", StringComparison.OrdinalIgnoreCase) ||
                                         rawName.Contains("iphone", StringComparison.OrdinalIgnoreCase);

                        bool esScanner = CoincidePalabraClaveEscaner(rawName) ||
                                         CoincidePalabraClaveEscaner(desc) ||
                                         pnpClass.Contains("Scanner", StringComparison.OrdinalIgnoreCase);

                        bool esPuertoCom = pnpClass.Equals("Ports", StringComparison.OrdinalIgnoreCase) ||
                                           rawName.Contains("(COM", StringComparison.OrdinalIgnoreCase);

                        string label = !string.IsNullOrWhiteSpace(rawName) ? rawName : desc;
                        if (esBt)
                        {
                            infoDispositivo = esCelular
                                ? $"Celular / Móvil Bluetooth '{label}'"
                                : $"Escáner / Dispositivo Bluetooth '{label}'";
                        }
                        else if (esScanner)
                        {
                            infoDispositivo = $"Escáner USB '{label}'";
                        }
                        else if (esPuertoCom)
                        {
                            infoDispositivo = $"Puerto COM '{label}'";
                        }
                        else if (!string.IsNullOrWhiteSpace(label))
                        {
                            infoDispositivo = $"Dispositivo '{label}'";
                        }
                    }
                }
                catch
                {
                    // Fallback genérico
                }

                ProgramarDeteccionAutomatica($"Hardware conectado en Windows: {infoDispositivo}. Listo para escanear.");
            };
            _plugInWatcher.Start();

            var removeQuery = new WqlEventQuery(
                "SELECT * FROM __InstanceDeletionEvent WITHIN 2 WHERE TargetInstance ISA 'Win32_PnPEntity'");
            _unplugWatcher = new ManagementEventWatcher(removeQuery);
            _unplugWatcher.EventArrived += (sender, e) =>
            {
                if (_disposed) return;
                string label = "Dispositivo";
                try
                {
                    if (e.NewEvent?["TargetInstance"] is ManagementBaseObject target)
                    {
                        string rawName = target["Name"]?.ToString() ?? "";
                        if (!string.IsNullOrWhiteSpace(rawName))
                            label = rawName;
                    }
                }
                catch { }

                ProgramarDeteccionAutomatica($"Dispositivo '{label}' desconectado de Windows. Lista actualizada.");
            };
            _unplugWatcher.Start();
        }
        catch (Exception ex)
        {
            RegistrarLog("Windows PnP", "HotPlug WMI", $"Monitor Plug & Play limitado: {ex.Message}", "Info");
        }
    }

    public List<EscanerDetectado> DetectarEscaneresWindows()
    {
        var lista = new List<EscanerDetectado>();
        var wmiCache = ObtenerMapaHardwareWmi();

        DetectarPuertosCom(lista, wmiCache);
        DetectarDispositivosRawInput(lista, wmiCache);
        DetectarDispositivosWmi(lista, wmiCache);
        DetectarSoftwareDriversFabricante(lista);

        lista.Add(new EscanerDetectado(
            "Receptor Universal Plug & Play (Cualquier Marca/Modelo)",
            "Teclado HID USB / Bluetooth",
            "HID-UNIVERSAL",
            "Activo en toda la app",
            "Auto-aprende cualquier escáner nuevo al primer disparo"));

        SincronizarMapaUniversalConHardware(lista);

        foreach (var movil in _dispositivosMapa.Values
            .Where(d => d.TipoDispositivo == TipoDispositivoEscaneo.AndroidWifi &&
                        d.Estado == EstadoDispositivoEscaneo.Conectado &&
                        !EsDispositivoBloqueado(d.Id))
            .OrderBy(d => d.Nombre, StringComparer.CurrentCultureIgnoreCase))
        {
            lista.Insert(0, new EscanerDetectado(
                $"Celular QR ({movil.Nombre})",
                "Celular QR (Wi-Fi / Bluetooth)",
                movil.Id,
                "Conectado",
                movil.DetalleDriver));
        }

        // Si el puerto COM activo fue desconectado físicamente, liberarlo para permitir auto-reconexión
        if (_serialPort is not null)
        {
            string puertoActual = _serialPort.PortName;
            bool siguePresente = lista.Any(d =>
                d.TipoConexion.Contains("COM", StringComparison.OrdinalIgnoreCase) &&
                string.Equals(d.PuertoOId, puertoActual, StringComparison.OrdinalIgnoreCase));
            if (!siguePresente || !_serialPort.IsOpen)
            {
                DesconectarPuertoCom();
            }
        }

        // Auto-conectar escáneres USB-COM / Bluetooth SPP recién conectados y reflejar estado 'Conectado'
        if (_serialPort is null || !_serialPort.IsOpen)
        {
            var comAuto = lista.FirstOrDefault(d =>
                d.TipoConexion.Contains("COM", StringComparison.OrdinalIgnoreCase) &&
                !EsDispositivoBloqueado(d.PuertoOId) &&
                (PalabrasClaveEscaner.Any(k => d.Nombre.Contains(k, StringComparison.OrdinalIgnoreCase)) ||
                 d.TipoConexion.Contains("Bluetooth SPP", StringComparison.OrdinalIgnoreCase) ||
                 d.DetalleDriver.Contains("CH340", StringComparison.OrdinalIgnoreCase) ||
                 d.DetalleDriver.Contains("CP210", StringComparison.OrdinalIgnoreCase) ||
                 d.DetalleDriver.Contains("FTDI", StringComparison.OrdinalIgnoreCase) ||
                 d.DetalleDriver.Contains("Prolific", StringComparison.OrdinalIgnoreCase) ||
                 d.DetalleDriver.Contains("STMicro", StringComparison.OrdinalIgnoreCase)));

            if (comAuto is not null && ConectarPuertoComInterno(comAuto.PuertoOId, 9600, refrescarLista: false))
            {
                int idx = lista.FindIndex(d => string.Equals(d.PuertoOId, comAuto.PuertoOId, StringComparison.OrdinalIgnoreCase));
                if (idx >= 0)
                {
                    lista[idx] = lista[idx] with { Estado = "Conectado" };
                }
                if (_dispositivosMapa.TryGetValue(comAuto.PuertoOId, out var devCom))
                {
                    devCom.Estado = EstadoDispositivoEscaneo.Conectado;
                }
            }
        }

        EscaneresDetectados = lista;

        var bluetoothEncontrados = lista.Where(d =>
            d.TipoConexion.Contains("Bluetooth", StringComparison.OrdinalIgnoreCase) &&
            !d.TipoConexion.Contains("Celular QR", StringComparison.OrdinalIgnoreCase)).ToList();
        if (bluetoothEncontrados.Count > 0)
        {
            var primerBt = bluetoothEncontrados.First();
            bool esCelular = primerBt.Nombre.Contains("phone", StringComparison.OrdinalIgnoreCase) ||
                             primerBt.Nombre.Contains("celular", StringComparison.OrdinalIgnoreCase) ||
                             primerBt.Nombre.Contains("smartphone", StringComparison.OrdinalIgnoreCase) ||
                             primerBt.Nombre.Contains("android", StringComparison.OrdinalIgnoreCase) ||
                             primerBt.Nombre.Contains("iphone", StringComparison.OrdinalIgnoreCase);
            string tipoBt = esCelular ? "Celular / Móvil Bluetooth" : "Escáner Bluetooth";
            SafeBeginInvoke(() =>
                EstadoCambiado?.Invoke($"Dispositivo Bluetooth encontrado: {tipoBt} '{primerBt.Nombre}' ({primerBt.TipoConexion})"));
        }

        DispositivosActualizados?.Invoke(EscaneresDetectados);
        NotificarDispositivosUniversales();

        return lista;
    }

    public ResumenEscaneresConectados ObtenerResumenEscaneresConectados()
    {
        int usb = 0;
        int bt = 0;
        int com = 0;
        int movilQr = 0;
        int hidActivo = 0;
        var nombres = new List<string>();

        foreach (var dev in _dispositivosMapa.Values)
        {
            if (EsDispositivoBloqueado(dev.Id) || dev.Estado == EstadoDispositivoEscaneo.Desconectado)
                continue;

            if (dev.TipoDispositivo == TipoDispositivoEscaneo.AndroidWifi)
            {
                if (dev.Estado == EstadoDispositivoEscaneo.Conectado)
                {
                    movilQr++;
                    nombres.Add($"Celular QR ({dev.Nombre})");
                }
                continue;
            }

            if (string.Equals(dev.Id, "HID-UNIVERSAL", StringComparison.OrdinalIgnoreCase))
            {
                if (dev.UltimaLecturaFechaHora.HasValue)
                {
                    hidActivo++;
                    nombres.Add(dev.Nombre);
                }
                continue;
            }

            switch (dev.TipoDispositivo)
            {
                case TipoDispositivoEscaneo.BluetoothHid:
                case TipoDispositivoEscaneo.BluetoothSpp:
                    bt++;
                    nombres.Add(dev.Nombre);
                    break;
                case TipoDispositivoEscaneo.UsbCom:
                    com++;
                    nombres.Add(dev.Nombre);
                    break;
                case TipoDispositivoEscaneo.UsbHid:
                    if (dev.Estado == EstadoDispositivoEscaneo.Conectado)
                    {
                        usb++;
                        nombres.Add(dev.Nombre);
                    }
                    break;
            }
        }

        int total = usb + bt + com + movilQr + hidActivo;
        return new ResumenEscaneresConectados(total, usb, bt, com, movilQr, hidActivo, nombres);
    }

    private void SincronizarMapaUniversalConHardware(List<EscanerDetectado> hardwareLista)
    {
        var idsHardwarePresentes = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        foreach (var item in hardwareLista)
        {
            if (item.PuertoOId == "HID-UNIVERSAL" ||
                item.PuertoOId.StartsWith("SRV:", StringComparison.OrdinalIgnoreCase) ||
                item.PuertoOId.StartsWith("OPOS:", StringComparison.OrdinalIgnoreCase) ||
                item.TipoConexion.Contains("Celular QR", StringComparison.OrdinalIgnoreCase))
                continue;

            string id = item.PuertoOId;
            idsHardwarePresentes.Add(id);

            TipoDispositivoEscaneo tipo = item.TipoConexion switch
            {
                var t when t.Contains("Bluetooth SPP", StringComparison.OrdinalIgnoreCase) => TipoDispositivoEscaneo.BluetoothSpp,
                var t when t.Contains("Bluetooth", StringComparison.OrdinalIgnoreCase) => TipoDispositivoEscaneo.BluetoothHid,
                var t when t.Contains("COM", StringComparison.OrdinalIgnoreCase) || t.Contains("Serial", StringComparison.OrdinalIgnoreCase) => TipoDispositivoEscaneo.UsbCom,
                _ => TipoDispositivoEscaneo.UsbHid
            };

            bool bloqueado = EsDispositivoBloqueado(id);
            EstadoDispositivoEscaneo estado = bloqueado
                ? EstadoDispositivoEscaneo.Desconectado
                : tipo is TipoDispositivoEscaneo.UsbCom or TipoDispositivoEscaneo.BluetoothSpp
                    ? (string.Equals(PuertoComActivo, id, StringComparison.OrdinalIgnoreCase)
                        ? EstadoDispositivoEscaneo.Conectado
                        : EstadoDispositivoEscaneo.EsperandoConexion)
                    : EstadoDispositivoEscaneo.Conectado;

            _dispositivosMapa.AddOrUpdate(
                id,
                _ => new DispositivoEscaneoInfo
                {
                    Id = id,
                    TipoDispositivo = tipo,
                    PuertoOId = id,
                    Nombre = item.Nombre,
                    MetodoConexion = item.TipoConexion,
                    Estado = estado,
                    DetalleDriver = item.DetalleDriver,
                    PuedeConectarDesconectar = true
                },
                (_, existing) =>
                {
                    existing.Nombre = item.Nombre;
                    existing.MetodoConexion = item.TipoConexion;
                    existing.Estado = estado;
                    existing.DetalleDriver = item.DetalleDriver;
                    return existing;
                });
        }

        // Marcar hardware físico USB/COM/BT ausente como Desconectado (sin borrar el historial de última lectura)
        foreach (var kv in _dispositivosMapa)
        {
            if (kv.Value.TipoDispositivo != TipoDispositivoEscaneo.AndroidWifi &&
                !idsHardwarePresentes.Contains(kv.Key))
            {
                kv.Value.Estado = EstadoDispositivoEscaneo.Desconectado;
            }
        }
    }

    private sealed record InfoWmiHardware(
        string Name,
        string DeviceId,
        string PnpClass,
        string Service,
        string Manufacturer,
        string Description);

    private static List<InfoWmiHardware> ObtenerMapaHardwareWmi()
    {
        var items = new List<InfoWmiHardware>();
        try
        {
            using var searcher = new ManagementObjectSearcher(
                "SELECT Name, DeviceID, PNPClass, Service, Manufacturer, Description FROM Win32_PnPEntity WHERE Status = 'OK'");

            foreach (ManagementObject obj in searcher.Get())
            {
                items.Add(new InfoWmiHardware(
                    obj["Name"]?.ToString() ?? "",
                    obj["DeviceID"]?.ToString() ?? "",
                    obj["PNPClass"]?.ToString() ?? "",
                    obj["Service"]?.ToString() ?? "",
                    obj["Manufacturer"]?.ToString() ?? "",
                    obj["Description"]?.ToString() ?? ""));
            }
        }
        catch
        {
            // Ignorar si WMI no responde
        }
        return items;
    }

    private void DetectarPuertosCom(List<EscanerDetectado> lista, List<InfoWmiHardware> wmiCache)
    {
        try
        {
            string[] puertos = SerialPort.GetPortNames();
            foreach (string port in puertos.OrderBy(p => p))
            {
                var match = wmiCache.FirstOrDefault(w =>
                    w.Name.Contains($"({port})", StringComparison.OrdinalIgnoreCase));

                string desc = match?.Name ?? string.Empty;
                bool esBluetooth = desc.Contains("bluetooth", StringComparison.OrdinalIgnoreCase) ||
                                   desc.Contains("bth", StringComparison.OrdinalIgnoreCase) ||
                                   (match?.DeviceId.Contains("BTHENUM", StringComparison.OrdinalIgnoreCase) ?? false);

                lista.Add(new EscanerDetectado(
                    string.IsNullOrWhiteSpace(desc) ? $"Puerto Serie ({port})" : desc,
                    esBluetooth ? "Bluetooth SPP (COM)" : "USB-COM / Serial",
                    port,
                    string.Equals(port, PuertoComActivo, StringComparison.OrdinalIgnoreCase) ? "Conectado" : "Disponible",
                    $"Puerto {port} · {(!string.IsNullOrWhiteSpace(match?.Manufacturer) ? match.Manufacturer : "9600 bps")}"));
            }
        }
        catch
        {
            // Ignorar si no hay puertos COM
        }
    }

    private void DetectarDispositivosRawInput(List<EscanerDetectado> lista, List<InfoWmiHardware> wmiCache)
    {
        try
        {
            uint deviceCount = 0;
            uint size = (uint)Marshal.SizeOf<RAWINPUTDEVICELIST>();
            if (GetRawInputDeviceList(null, ref deviceCount, size) != 0 || deviceCount == 0)
                return;

            var rawDevices = new RAWINPUTDEVICELIST[deviceCount];
            if (GetRawInputDeviceList(rawDevices, ref deviceCount, size) == uint.MaxValue)
                return;

            foreach (var dev in rawDevices)
            {
                uint nameLen = 0;
                GetRawInputDeviceInfo(dev.hDevice, RIDI_DEVICENAME, IntPtr.Zero, ref nameLen);
                if (nameLen == 0) continue;

                var sb = new StringBuilder((int)nameLen);
                if (GetRawInputDeviceInfo(dev.hDevice, RIDI_DEVICENAME, sb, ref nameLen) == uint.MaxValue)
                    continue;

                string devicePath = sb.ToString();
                if (string.IsNullOrWhiteSpace(devicePath)) continue;

                var devInfo = new RID_DEVICE_INFO { cbSize = (uint)Marshal.SizeOf<RID_DEVICE_INFO>() };
                uint infoSize = devInfo.cbSize;
                GetRawInputDeviceInfo(dev.hDevice, RIDI_DEVICEINFO, ref devInfo, ref infoSize);

                bool esHidPosBarcode = dev.dwType == RIM_TYPEHID && devInfo.hid.usUsagePage == 0x8C;
                bool esTeclado = dev.dwType == RIM_TYPEKEYBOARD;

                if (!esHidPosBarcode && !esTeclado)
                    continue;

                string vid = ExtraerTokenHex(devicePath, "VID_");
                string pid = ExtraerTokenHex(devicePath, "PID_");
                string sig = ExtraerFirmaVidPid(devicePath);

                bool esBluetooth = EsRutaBluetooth(devicePath);
                bool esCalibrado = _calibratedRawHandle != IntPtr.Zero && _calibratedRawHandle == dev.hDevice;
                var aprendidoMatch = _aprendidos.FirstOrDefault(a =>
                    !string.IsNullOrEmpty(sig) && a.SignatureVidPid.Equals(sig, StringComparison.OrdinalIgnoreCase));

                KnownScannerVendors.TryGetValue(vid, out string? marca);

                var wmiMatch = wmiCache.FirstOrDefault(w =>
                    !string.IsNullOrEmpty(sig) &&
                    w.DeviceId.Contains(sig, StringComparison.OrdinalIgnoreCase));

                bool hardwareExcluido = wmiMatch is not null && (
                    (!string.IsNullOrWhiteSpace(wmiMatch.PnpClass) && PnpClassesExcluidas.Contains(wmiMatch.PnpClass)) ||
                    EsHardwareOServicioExcluido(wmiMatch.Name, wmiMatch.Description, wmiMatch.Service, wmiMatch.Manufacturer));

                bool coincideDescriptor = !hardwareExcluido && wmiMatch is not null && (
                    CoincidePalabraClaveEscaner(wmiMatch.Name) ||
                    CoincidePalabraClaveEscaner(wmiMatch.Manufacturer) ||
                    CoincidePalabraClaveEscaner(wmiMatch.Description));

                if (!hardwareExcluido && (esHidPosBarcode || marca is not null || esBluetooth || esCalibrado || aprendidoMatch is not null || coincideDescriptor))
                {
                    string nombreHardware = wmiMatch?.Name ?? string.Empty;
                    string nombre = esHidPosBarcode
                        ? $"Escáner POS Nativo ({(!string.IsNullOrWhiteSpace(nombreHardware) ? nombreHardware : marca ?? $"VID {vid}")})"
                        : aprendidoMatch is not null
                            ? aprendidoMatch.Nombre
                            : coincideDescriptor && !string.IsNullOrWhiteSpace(nombreHardware)
                                ? nombreHardware
                                : marca is not null
                                    ? $"Escáner {marca}"
                                    : esBluetooth
                                        ? "Dispositivo HID Bluetooth"
                                        : "Escáner HID Calibrado";

                    string tipo = esHidPosBarcode
                        ? "USB HID POS (0x8C)"
                        : esBluetooth
                            ? "Bluetooth HID (Teclado)"
                            : "USB HID (Raw Input)";

                    string estado = esCalibrado || aprendidoMatch is not null
                        ? "Aprendido y Activo"
                        : "Detectado (Listo)";

                    string detalle = !string.IsNullOrWhiteSpace(wmiMatch?.Manufacturer)
                        ? $"{wmiMatch.Manufacturer} · {sig}"
                        : $"VID:{vid} PID:{pid}";

                    lista.Add(new EscanerDetectado(nombre, tipo, devicePath, estado, detalle));
                }
            }
        }
        catch
        {
            // Ignorar si Raw Input no está disponible
        }
    }

    private static void DetectarDispositivosWmi(List<EscanerDetectado> lista, List<InfoWmiHardware> wmiCache)
    {
        foreach (var obj in wmiCache)
        {
            if (string.IsNullOrWhiteSpace(obj.Name)) continue;

            if (!string.IsNullOrWhiteSpace(obj.PnpClass) && PnpClassesExcluidas.Contains(obj.PnpClass))
                continue;

            if (EsHardwareOServicioExcluido(obj.Name, obj.Service, obj.Manufacturer, obj.Description, obj.DeviceId))
                continue;

            bool coincidePalabra =
                CoincidePalabraClaveEscaner(obj.Name) ||
                CoincidePalabraClaveEscaner(obj.Service) ||
                CoincidePalabraClaveEscaner(obj.Manufacturer) ||
                CoincidePalabraClaveEscaner(obj.Description);

            bool esClasePosOImagen =
                obj.PnpClass.Equals("POSBarcodeScanner", StringComparison.OrdinalIgnoreCase) ||
                obj.PnpClass.Equals("BarcodeScanner", StringComparison.OrdinalIgnoreCase);

            bool esBluetoothScanner =
                (obj.PnpClass.Equals("Bluetooth", StringComparison.OrdinalIgnoreCase) ||
                 obj.DeviceId.StartsWith("BTHENUM\\", StringComparison.OrdinalIgnoreCase) ||
                 obj.DeviceId.StartsWith("BTHLE", StringComparison.OrdinalIgnoreCase)) &&
                coincidePalabra;

            if (coincidePalabra || esClasePosOImagen || esBluetoothScanner)
            {
                string sig = ExtraerFirmaVidPid(obj.DeviceId);
                bool yaListada = lista.Any(x =>
                    x.PuertoOId.Equals(obj.DeviceId, StringComparison.OrdinalIgnoreCase) ||
                    (!string.IsNullOrEmpty(sig) && x.PuertoOId.Contains(sig, StringComparison.OrdinalIgnoreCase)));

                if (!yaListada)
                {
                    string tipo = EsRutaBluetooth(obj.DeviceId)
                        ? "Bluetooth HID / Emparejado"
                        : "USB / Plug & Play";

                    string detalle = !string.IsNullOrWhiteSpace(obj.Manufacturer)
                        ? $"{obj.Manufacturer} · {obj.PnpClass}"
                        : string.IsNullOrWhiteSpace(obj.Service) ? obj.PnpClass : $"Driver: {obj.Service}";

                    lista.Add(new EscanerDetectado(obj.Name, tipo, obj.DeviceId, "Listo en Windows", detalle));
                }
            }
        }
    }

    private static void DetectarSoftwareDriversFabricante(List<EscanerDetectado> lista)
    {
        try
        {
            using var srvSearcher = new ManagementObjectSearcher(
                "SELECT Name, DisplayName, State FROM Win32_Service");
            foreach (ManagementObject srv in srvSearcher.Get())
            {
                string name = srv["Name"]?.ToString() ?? "";
                string display = srv["DisplayName"]?.ToString() ?? "";
                string state = srv["State"]?.ToString() ?? "";

                if (EsHardwareOServicioExcluido(name, display))
                    continue;

                if (CoincidePalabraClaveEscaner(name) || CoincidePalabraClaveEscaner(display))
                {
                    lista.Add(new EscanerDetectado(
                        $"Software/Servicio: {display}",
                        "Driver Fabricante",
                        $"SRV:{name}",
                        state == "Running" ? "En ejecución" : state,
                        "Servicio Windows de escáner"));
                }
            }
        }
        catch
        {
            // Ignorar si no hay permisos para servicios
        }

        try
        {
            using var oposKey = Registry.LocalMachine.OpenSubKey(@"SOFTWARE\OLEforRetail\ServiceOPOS\Scanner");
            if (oposKey is not null)
            {
                foreach (string subName in oposKey.GetSubKeyNames())
                {
                    lista.Add(new EscanerDetectado(
                        $"Escáner OPOS: {subName}",
                        "Driver OPOS",
                        $"OPOS:{subName}",
                        "Registrado",
                        "OLE for Retail Scanner"));
                }
            }
        }
        catch
        {
            // Ignorar si no existe clave OPOS
        }
    }

    public bool ConectarPuertoCom(string puertoCom, int baudRate = 9600)
        => ConectarPuertoComInterno(puertoCom, baudRate, refrescarLista: true);

    private bool ConectarPuertoComInterno(string puertoCom, int baudRate, bool refrescarLista)
    {
        DesconectarPuertoCom();

        try
        {
            _serialPort = new SerialPort(puertoCom, baudRate, Parity.None, 8, StopBits.One)
            {
                Encoding = Encoding.UTF8,
                ReadTimeout = 500,
                DtrEnable = true,
                RtsEnable = true
            };

            _serialPort.DataReceived += SerialPort_DataReceived;
            _serialPort.ErrorReceived += (_, errArgs) =>
            {
                RegistrarLog($"Puerto {puertoCom}", "Serial / Bluetooth SPP",
                    $"Error de trama serie ({errArgs.EventType}).");
            };
            _serialPort.Open();

            EstadoCambiado?.Invoke($"Escáner COM conectado automáticamente en {puertoCom} ({baudRate} bps).");
            if (refrescarLista)
                DetectarEscaneresWindows();
            return true;
        }
        catch (Exception ex)
        {
            _serialPort?.Dispose();
            _serialPort = null;
            string msg = $"No se pudo abrir {puertoCom}: {ex.Message}";
            EstadoCambiado?.Invoke(msg);
            RegistrarLog($"Puerto {puertoCom}", "Serial / Bluetooth SPP", msg);
            return false;
        }
    }

    public void DesconectarPuertoCom()
    {
        _serialQuietTimer.Stop();
        lock (_serialLock)
            _serialLineBuffer.Clear();

        if (_serialPort is not null)
        {
            try
            {
                _serialPort.DataReceived -= SerialPort_DataReceived;
                if (_serialPort.IsOpen)
                    _serialPort.Close();
            }
            catch
            {
                // Ignorar al cerrar
            }
            finally
            {
                _serialPort.Dispose();
                _serialPort = null;
            }
        }
    }

    private void SerialPort_DataReceived(object sender, SerialDataReceivedEventArgs e)
    {
        if (_serialPort is null || !_serialPort.IsOpen)
            return;

        string portName = _serialPort.PortName;
        var codigosCompletos = new List<string>();

        try
        {
            string chunk = _serialPort.ReadExisting();
            if (string.IsNullOrEmpty(chunk))
                return;

            lock (_serialLock)
            {
                _serialQuietTimer.Stop();

                foreach (char ch in chunk)
                {
                    if (ch == '\r' || ch == '\n' || ch == '\t')
                    {
                        if (_serialLineBuffer.Length > 0)
                        {
                            codigosCompletos.Add(_serialLineBuffer.ToString());
                            _serialLineBuffer.Clear();
                        }
                    }
                    else if (!char.IsControl(ch))
                    {
                        _serialLineBuffer.Append(ch);
                    }
                }

                if (_serialLineBuffer.Length > 0)
                    _serialQuietTimer.Start();
            }

            bool esBt = _dispositivosMapa.TryGetValue(portName, out var info) &&
                        info.TipoDispositivo == TipoDispositivoEscaneo.BluetoothSpp;

            foreach (string rawCode in codigosCompletos)
            {
                RecibirCodigoExterno(
                    rawCode,
                    portName,
                    info?.Nombre ?? $"Puerto {portName}",
                    esBt ? TipoDispositivoEscaneo.BluetoothSpp : TipoDispositivoEscaneo.UsbCom,
                    esBt ? $"Bluetooth SPP ({portName})" : $"Puerto Serie ({portName})");
            }
        }
        catch (Exception ex)
        {
            RegistrarLog($"Puerto {portName}", "Serial / Bluetooth SPP", $"Error leyendo datos serie: {ex.Message}");
        }
    }

    private void FlushSerialQuietBuffer()
    {
        string? pendiente = null;
        string? portName = _serialPort?.PortName;

        lock (_serialLock)
        {
            if (_serialLineBuffer.Length >= 3)
                pendiente = _serialLineBuffer.ToString();
            _serialLineBuffer.Clear();
        }

        if (!string.IsNullOrWhiteSpace(pendiente) && !string.IsNullOrWhiteSpace(portName))
        {
            bool esBt = _dispositivosMapa.TryGetValue(portName, out var info) &&
                        info.TipoDispositivo == TipoDispositivoEscaneo.BluetoothSpp;

            RecibirCodigoExterno(
                pendiente,
                portName,
                info?.Nombre ?? $"Puerto {portName}",
                esBt ? TipoDispositivoEscaneo.BluetoothSpp : TipoDispositivoEscaneo.UsbCom,
                esBt ? $"Bluetooth SPP ({portName})" : $"Puerto Serie ({portName})");
        }
    }

    public void IniciarCalibracionHid()
    {
        EsperandoCalibracion = true;
        EstadoCambiado?.Invoke("Escanea cualquier código de barras con tu lector USB o Bluetooth para guardarlo permanentemente...");
    }

    public void RegistrarRawInput(IntPtr hwnd)
    {
        var devices = new RAWINPUTDEVICE[]
        {
            new()
            {
                usUsagePage = 0x01,
                usUsage = 0x06,
                dwFlags = RIDEV_INPUTSINK | RIDEV_DEVNOTIFY,
                hwndTarget = hwnd
            },
            new()
            {
                usUsagePage = 0x8C,
                usUsage = 0x02,
                dwFlags = RIDEV_INPUTSINK | RIDEV_DEVNOTIFY,
                hwndTarget = hwnd
            }
        };

        if (!RegisterRawInputDevices(devices, (uint)devices.Length, (uint)Marshal.SizeOf<RAWINPUTDEVICE>()))
        {
            RegistrarLog("Windows Raw Input", "USB/BT HID",
                $"Advertencia al registrar Raw Input (código Win32: {Marshal.GetLastWin32Error()}).", "Advertencia");
        }
    }

    public bool ProcesarMensajeVentana(int msg, IntPtr wParam, IntPtr lParam)
    {
        const int WM_INPUT = 0x00FF;
        const int WM_INPUT_DEVICE_CHANGE = 0x00FE;
        const int WM_DEVICECHANGE = 0x0219;
        const int GIDC_ARRIVAL = 1;
        const int GIDC_REMOVAL = 2;
        const int DBT_DEVNODES_CHANGED = 0x0007;
        const int DBT_DEVICEARRIVAL = 0x8000;
        const int DBT_DEVICEREMOVECOMPLETE = 0x8004;

        if (_disposed)
            return false;

        if (msg == WM_INPUT_DEVICE_CHANGE)
        {
            int cambio = wParam.ToInt32();
            if (cambio == GIDC_ARRIVAL)
            {
                string path = lParam != IntPtr.Zero ? ObtenerNombreDispositivoRaw(lParam) : string.Empty;
                bool esBt = !string.IsNullOrEmpty(path) && EsRutaBluetooth(path);
                string desc = esBt ? "Escáner / dispositivo Bluetooth HID" : "Escáner / dispositivo USB HID";
                ProgramarDeteccionAutomatica($"Detectado en automático: {desc} conectado.", delayMs: 180);
            }
            else if (cambio == GIDC_REMOVAL)
            {
                ProgramarDeteccionAutomatica("Dispositivo HID desconectado. Lista actualizada automáticamente.", delayMs: 180);
            }
            return false;
        }

        if (msg == WM_DEVICECHANGE)
        {
            int evento = wParam.ToInt32();
            if (evento == DBT_DEVICEARRIVAL)
            {
                ProgramarDeteccionAutomatica("Nuevo dispositivo USB / Bluetooth / COM conectado. Actualizando escáneres...", delayMs: 250);
            }
            else if (evento == DBT_DEVICEREMOVECOMPLETE)
            {
                ProgramarDeteccionAutomatica("Dispositivo USB / Bluetooth / COM desconectado. Actualizando escáneres...", delayMs: 250);
            }
            else if (evento == DBT_DEVNODES_CHANGED)
            {
                ProgramarDeteccionAutomatica(delayMs: 380);
            }
            return false;
        }

        if (msg != WM_INPUT)
            return false;

        uint dwSize = 0;
        uint headerSize = (uint)Marshal.SizeOf<RAWINPUTHEADER>();
        GetRawInputData(lParam, RID_INPUT, IntPtr.Zero, ref dwSize, headerSize);
        if (dwSize == 0)
            return false;

        IntPtr buffer = Marshal.AllocHGlobal((int)dwSize);
        try
        {
            if (GetRawInputData(lParam, RID_INPUT, buffer, ref dwSize, headerSize) != dwSize)
                return false;

            var header = Marshal.PtrToStructure<RAWINPUTHEADER>(buffer);
            if (header.dwType == RIM_TYPEKEYBOARD && header.hDevice != IntPtr.Zero)
            {
                _lastRawKeyboardHandle = header.hDevice;
                _lastRawKeyboardPath = ObtenerNombreDispositivoRaw(header.hDevice);
                _lastRawKeyboardEventUtc = DateTime.UtcNow;

                if (EsperandoCalibracion)
                {
                    EsperandoCalibracion = false;
                    _calibratedRawHandle = header.hDevice;
                    DispositivoHidCalibrado = $"0x{header.hDevice.ToInt64():X}";
                    RegistrarAprendizajeAutomaticoSiAplica();
                    EstadoCambiado?.Invoke($"Escáner HID identificado y guardado ({DispositivoHidCalibrado}).");
                    DetectarEscaneresWindows();
                }
            }
            else if (header.dwType == RIM_TYPEHID)
            {
                string path = header.hDevice != IntPtr.Zero ? ObtenerNombreDispositivoRaw(header.hDevice) : "HID-POS-0x8C";
                bool esBt = EsRutaBluetooth(path);
                int offset = (int)headerSize;
                if (dwSize > offset + 8)
                {
                    uint dwSizeHid = (uint)Marshal.ReadInt32(buffer, offset);
                    uint dwCount = (uint)Marshal.ReadInt32(buffer, offset + 4);
                    int dataStart = offset + 8;
                    int totalBytes = (int)Math.Min(dwSizeHid * dwCount, dwSize - (uint)dataStart);

                    if (totalBytes > 0)
                    {
                        byte[] rawBytes = new byte[totalBytes];
                        Marshal.Copy(IntPtr.Add(buffer, dataStart), rawBytes, 0, totalBytes);

                        var sbCode = new StringBuilder();
                        foreach (byte b in rawBytes)
                        {
                            if (b >= 0x20 && b <= 0x7E)
                                sbCode.Append((char)b);
                        }

                        string hidPosCode = sbCode.ToString().Trim();
                        if (hidPosCode.Length >= 4)
                        {
                            RecibirCodigoExterno(
                                hidPosCode,
                                path,
                                esBt ? "Escáner Bluetooth HID POS" : "Escáner USB HID POS (0x8C)",
                                esBt ? TipoDispositivoEscaneo.BluetoothHid : TipoDispositivoEscaneo.UsbHid,
                                esBt ? "Bluetooth HID POS" : "USB HID POS (0x8C)");
                            return true;
                        }
                    }
                }
            }
        }
        finally
        {
            Marshal.FreeHGlobal(buffer);
        }

        return false;
    }

    private static string ObtenerNombreDispositivoRaw(IntPtr hDevice)
    {
        try
        {
            uint nameLen = 0;
            GetRawInputDeviceInfo(hDevice, RIDI_DEVICENAME, IntPtr.Zero, ref nameLen);
            if (nameLen == 0) return string.Empty;
            var sb = new StringBuilder((int)nameLen);
            if (GetRawInputDeviceInfo(hDevice, RIDI_DEVICENAME, sb, ref nameLen) == uint.MaxValue)
                return string.Empty;
            return sb.ToString();
        }
        catch
        {
            return string.Empty;
        }
    }

    public bool ProcesarTeclaHidGlobal(string? textoTecla, bool esTerminador)
    {
        IntPtr handle = (DateTime.UtcNow - _lastRawKeyboardEventUtc).TotalMilliseconds <= 250
            ? _lastRawKeyboardHandle
            : IntPtr.Zero;
        string rawPath = handle != IntPtr.Zero ? _lastRawKeyboardPath : "HID-UNIVERSAL";
        bool esBt = EsRutaBluetooth(rawPath);

        lock (_hidLock)
        {
            if (!_hidBuffers.TryGetValue(handle, out var state))
            {
                state = new HidBufferState
                {
                    DevicePath = rawPath,
                    Tipo = esBt ? TipoDispositivoEscaneo.BluetoothHid : TipoDispositivoEscaneo.UsbHid,
                    DeviceName = ObtenerNombreAmigablePorRuta(rawPath, esBt)
                };
                _hidBuffers[handle] = state;
            }
            else if (!string.IsNullOrWhiteSpace(rawPath) && state.DevicePath != rawPath)
            {
                state.DevicePath = rawPath;
                state.Tipo = esBt ? TipoDispositivoEscaneo.BluetoothHid : TipoDispositivoEscaneo.UsbHid;
                state.DeviceName = ObtenerNombreAmigablePorRuta(rawPath, esBt);
            }

            state.LastActivityUtc = DateTime.UtcNow;
            long elapsed = state.Stopwatch.IsRunning ? state.Stopwatch.ElapsedMilliseconds : long.MaxValue;
            state.Stopwatch.Restart();

            if (esTerminador)
            {
                _hidQuietTimer.Stop();
                if (state.Buffer.Length >= 6 && elapsed <= 300)
                {
                    string codigo = state.Buffer.ToString();
                    state.Buffer.Clear();
                    if (!EsCodigoBarrasValido(codigo))
                        return false;
                    RegistrarAprendizajeAutomaticoSiAplica();

                    string devId = string.IsNullOrWhiteSpace(state.DevicePath) ? "HID-UNIVERSAL" : state.DevicePath;
                    RecibirCodigoExterno(
                        codigo,
                        devId,
                        state.DeviceName,
                        state.Tipo,
                        state.Tipo == TipoDispositivoEscaneo.BluetoothHid ? "Bluetooth HID (Teclado)" : "USB HID (Teclado)");
                    return true;
                }

                state.Buffer.Clear();
                return false;
            }

            if (textoTecla is null)
            {
                state.Buffer.Clear();
                return false;
            }

            if (string.IsNullOrEmpty(textoTecla) || char.IsControl(textoTecla[0]))
                return false;

            if (elapsed > Configuracion.TiempoMaxEntreTeclasHidMs && state.Buffer.Length > 0)
                state.Buffer.Clear();

            state.Buffer.Append(textoTecla);

            _hidQuietTimer.Stop();
            if (state.Buffer.Length >= 4)
                _hidQuietTimer.Start();

            return false;
        }
    }

    private void FlushHidQuietBuffers()
    {
        var listos = new List<(string Codigo, string DevId, string Nombre, TipoDispositivoEscaneo Tipo)>();
        int pauseMs = Math.Clamp(Configuracion.TiempoPausaSinTerminadorMs, 60, 500);

        lock (_hidLock)
        {
            foreach (var kv in _hidBuffers)
            {
                var st = kv.Value;
                if (st.Buffer.Length >= 6 &&
                    (DateTime.UtcNow - st.LastActivityUtc).TotalMilliseconds >= pauseMs - 10)
                {
                    string devId = string.IsNullOrWhiteSpace(st.DevicePath) ? "HID-UNIVERSAL" : st.DevicePath;
                    listos.Add((st.Buffer.ToString(), devId, st.DeviceName, st.Tipo));
                    st.Buffer.Clear();
                }
            }
        }

        foreach (var item in listos)
        {
            if (!EsCodigoBarrasValido(item.Codigo))
                continue;
            RegistrarAprendizajeAutomaticoSiAplica();
            RecibirCodigoExterno(
                item.Codigo,
                item.DevId,
                item.Nombre,
                item.Tipo,
                item.Tipo == TipoDispositivoEscaneo.BluetoothHid ? "Bluetooth HID (Sin sufijo)" : "USB HID (Sin sufijo)");
        }
    }

    private string ObtenerNombreAmigablePorRuta(string rawPath, bool esBt)
    {
        if (string.IsNullOrWhiteSpace(rawPath) || rawPath == "HID-UNIVERSAL")
            return esBt ? "Escáner Bluetooth HID" : "Escáner USB HID";

        if (_dispositivosMapa.TryGetValue(rawPath, out var dev))
            return dev.Nombre;

        string vid = ExtraerTokenHex(rawPath, "VID_");
        if (KnownScannerVendors.TryGetValue(vid, out string? marca))
            return $"Escáner {marca}";

        return esBt ? "Escáner Bluetooth HID" : "Escáner USB HID";
    }

    private static bool EsRutaBluetooth(string path) =>
        path.Contains("BTH", StringComparison.OrdinalIgnoreCase) ||
        path.Contains("BLUETOOTH", StringComparison.OrdinalIgnoreCase) ||
        path.Contains("00001812", StringComparison.OrdinalIgnoreCase) ||
        path.Contains("00001124", StringComparison.OrdinalIgnoreCase);

    public static void ReproducirBeepConfirmacion()
    {
        Task.Run(() =>
        {
            try
            {
                Console.Beep(1450, 110);
            }
            catch
            {
                SystemSounds.Beep.Play();
            }
        });
    }

    private static string ExtraerTokenHex(string text, string prefix)
    {
        int idx = text.IndexOf(prefix, StringComparison.OrdinalIgnoreCase);
        if (idx < 0 || idx + prefix.Length + 4 > text.Length)
            return "0000";
        return text.Substring(idx + prefix.Length, 4).ToUpperInvariant();
    }

    private static string ExtraerFirmaVidPid(string text)
    {
        string vid = ExtraerTokenHex(text, "VID_");
        string pid = ExtraerTokenHex(text, "PID_");
        if (vid != "0000" && pid != "0000")
            return $"VID_{vid}&PID_{pid}";
        return string.Empty;
    }

    public void Dispose()
    {
        if (_disposed) return;
        _disposed = true;

        try { _disposeCts.Cancel(); } catch { }
        try { _scanChannel.Writer.TryComplete(); } catch { }
        try { _hidQuietTimer.Stop(); } catch { }
        try { _hidQuietTimer.Dispose(); } catch { }
        try { _serialQuietTimer.Stop(); } catch { }
        try { _serialQuietTimer.Dispose(); } catch { }
        try { _hotPlugDebounceTimer.Stop(); } catch { }
        try { _hotPlugDebounceTimer.Dispose(); } catch { }
        try { DesconectarPuertoCom(); } catch { }

        var plugInWatcher = _plugInWatcher;
        var unplugWatcher = _unplugWatcher;
        _plugInWatcher = null;
        _unplugWatcher = null;

        if (plugInWatcher is not null || unplugWatcher is not null)
        {
            _ = Task.Run(() =>
            {
                try { plugInWatcher?.Stop(); } catch { }
                try { plugInWatcher?.Dispose(); } catch { }
                try { unplugWatcher?.Stop(); } catch { }
                try { unplugWatcher?.Dispose(); } catch { }
            });
        }

        try { _disposeCts.Dispose(); } catch { }
    }

    #region Win32 Raw Input Interop

    private const uint RIM_TYPEKEYBOARD = 1;
    private const uint RIM_TYPEHID = 2;
    private const uint RIDI_DEVICENAME = 0x20000007;
    private const uint RIDI_DEVICEINFO = 0x2000000b;
    private const uint RID_INPUT = 0x10000003;
    private const uint RIDEV_INPUTSINK = 0x00000100;
    private const uint RIDEV_DEVNOTIFY = 0x00002000;

    [StructLayout(LayoutKind.Sequential)]
    private struct RAWINPUTDEVICELIST
    {
        public IntPtr hDevice;
        public uint dwType;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct RAWINPUTDEVICE
    {
        public ushort usUsagePage;
        public ushort usUsage;
        public uint dwFlags;
        public IntPtr hwndTarget;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct RAWINPUTHEADER
    {
        public uint dwType;
        public uint dwSize;
        public IntPtr hDevice;
        public IntPtr wParam;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct RID_DEVICE_INFO_HID
    {
        public uint dwVendorId;
        public uint dwProductId;
        public uint dwVersionNumber;
        public ushort usUsagePage;
        public ushort usUsage;
    }

    [StructLayout(LayoutKind.Explicit)]
    private struct RID_DEVICE_INFO
    {
        [FieldOffset(0)] public uint cbSize;
        [FieldOffset(4)] public uint dwType;
        [FieldOffset(8)] public RID_DEVICE_INFO_HID hid;
    }

    [DllImport("user32.dll", SetLastError = true)]
    private static extern uint GetRawInputDeviceList(
        [Out] RAWINPUTDEVICELIST[]? pRawInputDeviceList,
        ref uint puiNumDevices,
        uint cbSize);

    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern uint GetRawInputDeviceInfo(
        IntPtr hDevice,
        uint uiCommand,
        IntPtr pData,
        ref uint pcbSize);

    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern uint GetRawInputDeviceInfo(
        IntPtr hDevice,
        uint uiCommand,
        StringBuilder pData,
        ref uint pcbSize);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern uint GetRawInputDeviceInfo(
        IntPtr hDevice,
        uint uiCommand,
        ref RID_DEVICE_INFO pData,
        ref uint pcbSize);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool RegisterRawInputDevices(
        RAWINPUTDEVICE[] pRawInputDevices,
        uint uiNumDevices,
        uint cbSize);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern uint GetRawInputData(
        IntPtr hRawInput,
        uint uiCommand,
        IntPtr pData,
        ref uint pcbSize,
        uint cbSizeHeader);

    #endregion
}
