using System.Diagnostics;
using System.IO;
using System.IO.Ports;
using System.Management;
using System.Media;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using System.Windows;
using Microsoft.Win32;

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

public interface IBarcodeScannerService : IDisposable
{
    IReadOnlyList<EscanerDetectado> EscaneresDetectados { get; }
    string? PuertoComActivo { get; }
    bool EscuchaComActiva { get; }
    bool EsperandoCalibracion { get; }
    string? DispositivoHidCalibrado { get; }

    event Action<string>? CodigoEscaneado;
    event Action<IReadOnlyList<EscanerDetectado>>? DispositivosActualizados;
    event Action<string>? EstadoCambiado;

    List<EscanerDetectado> DetectarEscaneresWindows();
    bool ConectarPuertoCom(string puertoCom, int baudRate = 9600);
    void DesconectarPuertoCom();
    void IniciarCalibracionHid();
    void RegistrarRawInput(IntPtr hwnd);
    bool ProcesarMensajeVentana(int msg, IntPtr wParam, IntPtr lParam);
    bool ProcesarTeclaHidGlobal(string? textoTecla, bool esTerminador);
}

public class BarcodeScannerService : IBarcodeScannerService
{
    private SerialPort? _serialPort;
    private ManagementEventWatcher? _plugInWatcher;
    private ManagementEventWatcher? _unplugWatcher;

    private readonly StringBuilder _hidBuffer = new();
    private readonly Stopwatch _hidStopwatch = new();
    private readonly System.Timers.Timer _hidQuietTimer;
    private readonly object _hidLock = new();
    private const long MaxMsEntreTeclasScanner = 120;

    private IntPtr _lastRawKeyboardHandle = IntPtr.Zero;
    private string _lastRawKeyboardPath = string.Empty;
    private IntPtr _calibratedRawHandle = IntPtr.Zero;
    private readonly List<EscannerAprendido> _aprendidos = [];

    private static readonly string LearnedScannersFilePath =
        Path.Combine(AppContext.BaseDirectory, "scanners_aprendidos.json");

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
        "posiflex", "wasp", "cipherlab", "cino", "corescanner", "opos", "hid pos"
    ];

    public IReadOnlyList<EscanerDetectado> EscaneresDetectados { get; private set; } = [];
    public string? PuertoComActivo => _serialPort?.IsOpen == true ? _serialPort.PortName : null;
    public bool EscuchaComActiva => _serialPort?.IsOpen == true;
    public bool EsperandoCalibracion { get; private set; }
    public string? DispositivoHidCalibrado { get; private set; }

    public event Action<string>? CodigoEscaneado;
    public event Action<IReadOnlyList<EscanerDetectado>>? DispositivosActualizados;
    public event Action<string>? EstadoCambiado;

    public BarcodeScannerService()
    {
        CargarEscanneresAprendidos();

        _hidQuietTimer = new System.Timers.Timer(150) { AutoReset = false };
        _hidQuietTimer.Elapsed += (_, _) =>
        {
            string? codigo = null;
            lock (_hidLock)
            {
                if (_hidBuffer.Length >= 6)
                {
                    codigo = _hidBuffer.ToString().Trim();
                }
                _hidBuffer.Clear();
            }

            if (!string.IsNullOrEmpty(codigo) && codigo.Length >= 6)
            {
                RegistrarAprendizajeAutomaticoSiAplica();
                ReproducirBeepConfirmacion();
                Application.Current?.Dispatcher.BeginInvoke(() => CodigoEscaneado?.Invoke(codigo));
            }
        };

        IniciarMonitorHotPlug();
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
        catch
        {
            // Ignorar si no existe o está dañado
        }
    }

    private void GuardarEscanneresAprendidos()
    {
        try
        {
            string json = JsonSerializer.Serialize(_aprendidos, new JsonSerializerOptions { WriteIndented = true });
            File.WriteAllText(LearnedScannersFilePath, json);
        }
        catch
        {
            // Ignorar error de escritura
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
            bool esBt = _lastRawKeyboardPath.Contains("BTH", StringComparison.OrdinalIgnoreCase);
            string vid = ExtraerTokenHex(_lastRawKeyboardPath, "VID_");
            KnownScannerVendors.TryGetValue(vid, out string? marca);

            var nuevo = new EscannerAprendido(
                sig,
                marca is not null ? $"Escáner {marca}" : $"Escáner HID Aprendido ({sig})",
                esBt ? "Bluetooth HID (Aprendido)" : "USB HID (Aprendido)",
                DateTime.Now);

            _aprendidos.Add(nuevo);
            GuardarEscanneresAprendidos();
            Application.Current?.Dispatcher.BeginInvoke(() =>
            {
                EstadoCambiado?.Invoke($"Nuevo escáner reconocido automáticamente y guardado: {nuevo.Nombre}");
                DetectarEscaneresWindows();
            });
        }
    }

    private void IniciarMonitorHotPlug()
    {
        try
        {
            var insertQuery = new WqlEventQuery(
                "SELECT * FROM __InstanceCreationEvent WITHIN 2 WHERE TargetInstance ISA 'Win32_PnPEntity'");
            _plugInWatcher = new ManagementEventWatcher(insertQuery);
            _plugInWatcher.EventArrived += (_, _) =>
            {
                Application.Current?.Dispatcher.BeginInvoke(() =>
                {
                    DetectarEscaneresWindows();
                    EstadoCambiado?.Invoke("Nuevo dispositivo USB/Bluetooth detectado en Windows. Lista actualizada.");
                });
            };
            _plugInWatcher.Start();

            var removeQuery = new WqlEventQuery(
                "SELECT * FROM __InstanceDeletionEvent WITHIN 2 WHERE TargetInstance ISA 'Win32_PnPEntity'");
            _unplugWatcher = new ManagementEventWatcher(removeQuery);
            _unplugWatcher.EventArrived += (_, _) =>
            {
                Application.Current?.Dispatcher.BeginInvoke(() => DetectarEscaneresWindows());
            };
            _unplugWatcher.Start();
        }
        catch
        {
            // Continuar sin hot-plug automático si WMI está restringido
        }
    }

    public List<EscanerDetectado> DetectarEscaneresWindows()
    {
        var lista = new List<EscanerDetectado>();
        var wmiCache = ObtenerMapaHardwareWmi();

        // 1. Puertos Serie / Virtual COM (USB-CDC y Bluetooth SPP)
        DetectarPuertosCom(lista, wmiCache);

        // 2. Windows Raw Input API (Teclados HID USB/BT + HID POS 0x8C + Aprendidos automáticamente)
        DetectarDispositivosRawInput(lista, wmiCache);

        // 3. WMI Win32_PnPEntity (Descriptores reales de fabricante/producto USB y Bluetooth)
        DetectarDispositivosWmi(lista, wmiCache);

        // 4. Software / Drivers de Fabricante instalados en Windows (Zebra CoreScanner, Honeywell, OPOS)
        DetectarSoftwareDriversFabricante(lista);

        // Siempre incluir el receptor universal de ráfagas rápidas para cualquier marca/modelo futuro
        lista.Add(new EscanerDetectado(
            "Receptor Universal Plug & Play (Cualquier Marca/Modelo)",
            "Teclado HID USB / Bluetooth",
            "HID-UNIVERSAL",
            "Activo en toda la app",
            "Auto-aprende cualquier escáner nuevo al primer disparo"));

        EscaneresDetectados = lista;
        DispositivosActualizados?.Invoke(EscaneresDetectados);

        // Auto-conectar si se detecta un puerto COM de escáner / Bluetooth SPP y aún no hay puerto abierto
        if (_serialPort is null || !_serialPort.IsOpen)
        {
            var comAuto = lista.FirstOrDefault(d =>
                d.TipoConexion.Contains("COM", StringComparison.OrdinalIgnoreCase) &&
                (PalabrasClaveEscaner.Any(k => d.Nombre.Contains(k, StringComparison.OrdinalIgnoreCase)) ||
                 d.TipoConexion.Contains("Bluetooth SPP", StringComparison.OrdinalIgnoreCase) ||
                 d.DetalleDriver.Contains("CH340", StringComparison.OrdinalIgnoreCase) ||
                 d.DetalleDriver.Contains("CP210", StringComparison.OrdinalIgnoreCase) ||
                 d.DetalleDriver.Contains("FTDI", StringComparison.OrdinalIgnoreCase) ||
                 d.DetalleDriver.Contains("Prolific", StringComparison.OrdinalIgnoreCase) ||
                 d.DetalleDriver.Contains("STMicro", StringComparison.OrdinalIgnoreCase)));

            if (comAuto is not null)
            {
                ConectarPuertoComInterno(comAuto.PuertoOId, 9600, refrescarLista: false);
            }
        }

        return lista;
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
                    port == PuertoComActivo ? "Conectado" : "Disponible",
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

                bool esBluetooth = devicePath.Contains("BTH", StringComparison.OrdinalIgnoreCase);
                bool esCalibrado = _calibratedRawHandle != IntPtr.Zero && _calibratedRawHandle == dev.hDevice;
                var aprendidoMatch = _aprendidos.FirstOrDefault(a =>
                    !string.IsNullOrEmpty(sig) && a.SignatureVidPid.Equals(sig, StringComparison.OrdinalIgnoreCase));

                KnownScannerVendors.TryGetValue(vid, out string? marca);

                // Buscar nombre real reportado por el descriptor USB/Bluetooth en Windows
                var wmiMatch = wmiCache.FirstOrDefault(w =>
                    !string.IsNullOrEmpty(sig) &&
                    w.DeviceId.Contains(sig, StringComparison.OrdinalIgnoreCase));

                bool coincideDescriptor = wmiMatch is not null && (
                    PalabrasClaveEscaner.Any(k =>
                        wmiMatch.Name.Contains(k, StringComparison.OrdinalIgnoreCase) ||
                        wmiMatch.Manufacturer.Contains(k, StringComparison.OrdinalIgnoreCase) ||
                        wmiMatch.Description.Contains(k, StringComparison.OrdinalIgnoreCase)));

                if (esHidPosBarcode || marca is not null || esBluetooth || esCalibrado || aprendidoMatch is not null || coincideDescriptor)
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

            bool coincidePalabra = PalabrasClaveEscaner.Any(k =>
                obj.Name.Contains(k, StringComparison.OrdinalIgnoreCase) ||
                obj.Service.Contains(k, StringComparison.OrdinalIgnoreCase) ||
                obj.Manufacturer.Contains(k, StringComparison.OrdinalIgnoreCase) ||
                obj.Description.Contains(k, StringComparison.OrdinalIgnoreCase));

            bool esClasePosOImagen =
                obj.PnpClass.Equals("POSBarcodeScanner", StringComparison.OrdinalIgnoreCase) ||
                obj.PnpClass.Equals("BarcodeScanner", StringComparison.OrdinalIgnoreCase);

            bool esBluetoothScanner =
                (obj.PnpClass.Equals("Bluetooth", StringComparison.OrdinalIgnoreCase) ||
                 obj.DeviceId.StartsWith("BTHENUM\\", StringComparison.OrdinalIgnoreCase)) &&
                coincidePalabra;

            if (coincidePalabra || esClasePosOImagen || esBluetoothScanner)
            {
                string sig = ExtraerFirmaVidPid(obj.DeviceId);
                bool yaListada = lista.Any(x =>
                    x.PuertoOId.Equals(obj.DeviceId, StringComparison.OrdinalIgnoreCase) ||
                    (!string.IsNullOrEmpty(sig) && x.PuertoOId.Contains(sig, StringComparison.OrdinalIgnoreCase)));

                if (!yaListada)
                {
                    string tipo = obj.DeviceId.Contains("BTH", StringComparison.OrdinalIgnoreCase)
                        ? "Bluetooth"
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

                if (PalabrasClaveEscaner.Any(k =>
                    name.Contains(k, StringComparison.OrdinalIgnoreCase) ||
                    display.Contains(k, StringComparison.OrdinalIgnoreCase)))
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
                NewLine = "\r",
                ReadTimeout = 500,
                DtrEnable = true,
                RtsEnable = true
            };

            _serialPort.DataReceived += SerialPort_DataReceived;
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
            EstadoCambiado?.Invoke($"No se pudo abrir {puertoCom}: {ex.Message}");
            return false;
        }
    }

    public void DesconectarPuertoCom()
    {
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

        try
        {
            string raw = _serialPort.ReadExisting();
            string[] lines = raw.Split(['\r', '\n'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
            foreach (string code in lines)
            {
                if (code.Length >= 3)
                {
                    ReproducirBeepConfirmacion();
                    Application.Current?.Dispatcher.Invoke(() => CodigoEscaneado?.Invoke(code));
                }
            }
        }
        catch
        {
            // Ignorar trama incompleta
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
                dwFlags = RIDEV_INPUTSINK,
                hwndTarget = hwnd
            },
            new()
            {
                usUsagePage = 0x8C,
                usUsage = 0x02,
                dwFlags = RIDEV_INPUTSINK,
                hwndTarget = hwnd
            }
        };

        RegisterRawInputDevices(devices, (uint)devices.Length, (uint)Marshal.SizeOf<RAWINPUTDEVICE>());
    }

    public bool ProcesarMensajeVentana(int msg, IntPtr wParam, IntPtr lParam)
    {
        const int WM_INPUT = 0x00FF;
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
                            ReproducirBeepConfirmacion();
                            Application.Current?.Dispatcher.BeginInvoke(() => CodigoEscaneado?.Invoke(hidPosCode));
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
        lock (_hidLock)
        {
            long elapsed = _hidStopwatch.IsRunning ? _hidStopwatch.ElapsedMilliseconds : long.MaxValue;
            _hidStopwatch.Restart();

            if (esTerminador)
            {
                _hidQuietTimer.Stop();
                if (_hidBuffer.Length >= 4 && elapsed <= 280)
                {
                    string codigo = _hidBuffer.ToString().Trim();
                    _hidBuffer.Clear();
                    RegistrarAprendizajeAutomaticoSiAplica();
                    ReproducirBeepConfirmacion();
                    CodigoEscaneado?.Invoke(codigo);
                    return true;
                }

                _hidBuffer.Clear();
                return false;
            }

            if (string.IsNullOrEmpty(textoTecla) || char.IsControl(textoTecla[0]))
                return false;

            if (elapsed > MaxMsEntreTeclasScanner && _hidBuffer.Length > 0)
                _hidBuffer.Clear();

            _hidBuffer.Append(textoTecla);

            _hidQuietTimer.Stop();
            if (_hidBuffer.Length >= 6)
                _hidQuietTimer.Start();

            return false;
        }
    }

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
        _hidQuietTimer.Stop();
        _hidQuietTimer.Dispose();
        DesconectarPuertoCom();
        _plugInWatcher?.Stop();
        _plugInWatcher?.Dispose();
        _unplugWatcher?.Stop();
        _unplugWatcher?.Dispose();
    }

    #region Win32 Raw Input Interop

    private const uint RIM_TYPEKEYBOARD = 1;
    private const uint RIM_TYPEHID = 2;
    private const uint RIDI_DEVICENAME = 0x20000007;
    private const uint RIDI_DEVICEINFO = 0x2000000b;
    private const uint RID_INPUT = 0x10000003;
    private const uint RIDEV_INPUTSINK = 0x00000100;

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
