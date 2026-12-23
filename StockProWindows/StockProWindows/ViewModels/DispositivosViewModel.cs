using System.Collections.ObjectModel;
using System.IO;
using System.Windows;
using System.Windows.Media.Imaging;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using StockProWindows.Models;
using StockProWindows.Services;

namespace StockProWindows.ViewModels;

public sealed record OpcionTerminador(TerminadorEscaneo Valor, string Etiqueta);

public partial class DispositivosViewModel : ObservableObject
{
    private readonly IBarcodeScannerService _scannerService;
    private readonly IMobileWifiScannerService _wifiService;
    private readonly IBluetoothPhotoWatcherService _bluetoothPhotoWatcher;

    public ObservableCollection<DispositivoEscaneoInfo> Dispositivos { get; } = [];
    public ObservableCollection<RegistroErrorEscaneo> RegistroErrores { get; } = [];

    public IReadOnlyList<OpcionTerminador> OpcionesTerminador { get; } =
    [
        new(TerminadorEscaneo.EnterOTab, "Enter o Tab (Automático)"),
        new(TerminadorEscaneo.Enter, "Solo Enter"),
        new(TerminadorEscaneo.Tab, "Solo Tab"),
        new(TerminadorEscaneo.SinTerminadorPausa, "Sin terminador (Pausa rápida)")
    ];

    [ObservableProperty]
    private TerminadorEscaneo terminadorSeleccionado;

    [ObservableProperty]
    private int tiempoEsperaDuplicadosMs;

    [ObservableProperty]
    private int tiempoPausaSinTerminadorMs;

    [ObservableProperty]
    private bool servidorWifiHabilitado;

    [ObservableProperty]
    private string estadoServidorWifi = "Iniciando servidor Wi-Fi...";

    [ObservableProperty]
    private string urlEmparejamientoHttps = string.Empty;

    [ObservableProperty]
    private string urlEmparejamientoHttp = string.Empty;

    [ObservableProperty]
    private BitmapImage? qrImagen;

    [ObservableProperty]
    private bool autoImportarFotosBluetooth = true;

    [ObservableProperty]
    private string carpetaFotosBluetooth = string.Empty;

    [ObservableProperty]
    private string ipsRedYBluetoothTexto = string.Empty;

    [ObservableProperty]
    private string mensajeEstado = "Sistema universal de escaneo listo.";

    [ObservableProperty]
    private bool esAlertaError;

    public DispositivosViewModel(
        IBarcodeScannerService scannerService,
        IMobileWifiScannerService wifiService,
        IBluetoothPhotoWatcherService bluetoothPhotoWatcher)
    {
        _scannerService = scannerService;
        _wifiService = wifiService;
        _bluetoothPhotoWatcher = bluetoothPhotoWatcher;

        CargarDesdeServicioConfiguracion();

        _scannerService.DispositivosUniversalesActualizados += SincronizarDispositivos;
        _scannerService.ErroresActualizados += SincronizarErrores;
        _wifiService.RedActualizada += () =>
        {
            var dispatcher = Application.Current?.Dispatcher;
            if (dispatcher is null || dispatcher.HasShutdownStarted || dispatcher.HasShutdownFinished)
                return;

            if (dispatcher.CheckAccess())
                ActualizarInfoWifi();
            else
                dispatcher.BeginInvoke(ActualizarInfoWifi);
        };
        _scannerService.EstadoCambiado += msg =>
        {
            var dispatcher = Application.Current?.Dispatcher;
            if (dispatcher is null || dispatcher.HasShutdownStarted || dispatcher.HasShutdownFinished)
                return;

            void Apply()
            {
                MensajeEstado = msg;
                EsAlertaError = false;
            }

            if (dispatcher.CheckAccess())
                Apply();
            else
                dispatcher.BeginInvoke(Apply);
        };

        SincronizarDispositivos();
        SincronizarErrores();
        ActualizarInfoWifi();
    }

    private void CargarDesdeServicioConfiguracion()
    {
        var cfg = _scannerService.Configuracion;
        TerminadorSeleccionado = cfg.Terminador;
        TiempoEsperaDuplicadosMs = cfg.TiempoEsperaDuplicadosMs;
        TiempoPausaSinTerminadorMs = cfg.TiempoPausaSinTerminadorMs;
        ServidorWifiHabilitado = cfg.ServidorWifiHabilitado;
        AutoImportarFotosBluetooth = cfg.AutoImportarFotosBluetooth;
        CarpetaFotosBluetooth = !string.IsNullOrWhiteSpace(cfg.CarpetaFotosBluetooth)
            ? cfg.CarpetaFotosBluetooth
            : _bluetoothPhotoWatcher.CarpetaVigilada;
    }

    private int _refrescoEnCurso;
    private string _ultimoUrlQrDispositivos = string.Empty;

    [RelayCommand]
    public async Task Refrescar()
    {
        if (Interlocked.Exchange(ref _refrescoEnCurso, 1) == 1)
            return;

        try
        {
            MensajeEstado = "Detectando hardware y dispositivos Bluetooth / USB en segundo plano...";
            EsAlertaError = false;

            await Task.Run(() =>
            {
                _scannerService.DetectarEscaneresWindows();
            });

            SincronizarDispositivos();
            SincronizarErrores();
            ActualizarInfoWifi();
            MensajeEstado = $"Escaneo de dispositivos actualizado ({Dispositivos.Count} dispositivo(s) detectado(s)).";
            EsAlertaError = false;
        }
        finally
        {
            Interlocked.Exchange(ref _refrescoEnCurso, 0);
        }
    }

    public void ActualizarInfoWifi()
    {
        if (!_wifiService.EstaActivo && _scannerService.Configuracion.ServidorWifiHabilitado)
        {
            _wifiService.Iniciar();
        }

        UrlEmparejamientoHttps = _wifiService.UrlHttpsPrincipal;
        UrlEmparejamientoHttp = _wifiService.UrlHttpPrincipal;

        IpsRedYBluetoothTexto = _wifiService.IpsLocales.Count > 0
            ? $"IPs activas (Wi-Fi / Red Bluetooth): {string.Join(", ", _wifiService.IpsLocales)}"
            : "Sin red local activa todavía. Conéctate a Wi-Fi o activa Anclaje / Red por Bluetooth y pulsa Detectar Hardware.";

        if (_wifiService.HttpsActivo)
        {
            EstadoServidorWifi =
                $"Servidor Android Wi-Fi activo (HTTPS puerto {_wifiService.PuertoHttps} · HTTP puerto {_wifiService.PuertoHttp}).";
        }
        else if (_wifiService.EstaActivo)
        {
            EstadoServidorWifi =
                $"Servidor Android HTTP activo (puerto {_wifiService.PuertoHttp}). Usa captura de foto o envío manual si Android bloquea cámara sin HTTPS.";
        }
        else
        {
            EstadoServidorWifi = "Servidor Wi-Fi detenido o deshabilitado.";
        }

        string qrUrl = _wifiService.HttpsActivo ? UrlEmparejamientoHttps : UrlEmparejamientoHttp;
        if (string.Equals(_ultimoUrlQrDispositivos, qrUrl, StringComparison.Ordinal) && QrImagen is not null)
            return;

        try
        {
            if (!string.IsNullOrWhiteSpace(qrUrl))
            {
                _ultimoUrlQrDispositivos = qrUrl;
                byte[] png = _wifiService.GenerarQrEmparejamientoPng(qrUrl);
                using var ms = new MemoryStream(png);
                var bmp = new BitmapImage();
                bmp.BeginInit();
                bmp.CacheOption = BitmapCacheOption.OnLoad;
                bmp.StreamSource = ms;
                bmp.EndInit();
                bmp.Freeze();
                QrImagen = bmp;
            }
        }
        catch
        {
            QrImagen = null;
        }
    }

    private void SincronizarDispositivos()
    {
        void Apply()
        {
            Dispositivos.Clear();
            foreach (var d in _scannerService.DispositivosUniversales)
                Dispositivos.Add(d);
        }

        var dispatcher = Application.Current?.Dispatcher;
        if (dispatcher is not null && !dispatcher.CheckAccess())
            dispatcher.BeginInvoke(Apply);
        else
            Apply();
    }

    private void SincronizarErrores()
    {
        void Apply()
        {
            RegistroErrores.Clear();
            foreach (var e in _scannerService.RegistroErrores)
                RegistroErrores.Add(e);
        }

        var dispatcher = Application.Current?.Dispatcher;
        if (dispatcher is not null && !dispatcher.CheckAccess())
            dispatcher.BeginInvoke(Apply);
        else
            Apply();
    }

    [RelayCommand]
    public async Task ProbarDispositivoAsync(DispositivoEscaneoInfo? dispositivo)
    {
        if (dispositivo is null) return;
        string resultado = await _scannerService.ProbarDispositivoAsync(dispositivo.Id);
        MensajeEstado = resultado;
        EsAlertaError = dispositivo.Estado == EstadoDispositivoEscaneo.Desconectado;
    }

    [RelayCommand]
    public void ConectarODesconectar(DispositivoEscaneoInfo? dispositivo)
    {
        if (dispositivo is null) return;
        _scannerService.ConectarODesconectarDispositivo(dispositivo.Id);
        SincronizarDispositivos();
    }

    [RelayCommand]
    public void CalibrarHid()
    {
        _scannerService.IniciarCalibracionHid();
        MensajeEstado = "Modo identificación activo: escanea cualquier código con tu lector USB o Bluetooth.";
        EsAlertaError = false;
    }

    [RelayCommand]
    public void GuardarConfiguracion()
    {
        var nueva = new ConfiguracionEscaneo
        {
            Terminador = TerminadorSeleccionado,
            TiempoEsperaDuplicadosMs = Math.Clamp(TiempoEsperaDuplicadosMs, 0, 5000),
            TiempoPausaSinTerminadorMs = Math.Clamp(TiempoPausaSinTerminadorMs, 60, 500),
            TiempoMaxEntreTeclasHidMs = _scannerService.Configuracion.TiempoMaxEntreTeclasHidMs,
            ServidorWifiHabilitado = ServidorWifiHabilitado,
            PuertoHttpWifi = _scannerService.Configuracion.PuertoHttpWifi,
            PuertoHttpsWifi = _scannerService.Configuracion.PuertoHttpsWifi,
            AutoImportarFotosBluetooth = AutoImportarFotosBluetooth,
            CarpetaFotosBluetooth = CarpetaFotosBluetooth?.Trim() ?? string.Empty
        };

        _scannerService.ActualizarConfiguracion(nueva);
        _bluetoothPhotoWatcher.RecargarDesdeConfiguracion();

        if (ServidorWifiHabilitado && !_wifiService.EstaActivo)
            _wifiService.Iniciar();
        else if (!ServidorWifiHabilitado && _wifiService.EstaActivo)
            _wifiService.Detener();

        ActualizarInfoWifi();
        MensajeEstado = "Configuración guardada y aplicada al instante.";
        EsAlertaError = false;
    }

    [RelayCommand]
    public void SeleccionarCarpetaBluetooth()
    {
        var dialog = new Microsoft.Win32.OpenFolderDialog
        {
            Title = "Elige la carpeta donde Windows guarda las fotos recibidas por Bluetooth",
            InitialDirectory = Directory.Exists(CarpetaFotosBluetooth)
                ? CarpetaFotosBluetooth
                : BluetoothPhotoWatcherService.ResolverCarpetaPorDefecto()
        };

        if (dialog.ShowDialog() == true && !string.IsNullOrWhiteSpace(dialog.FolderName))
        {
            CarpetaFotosBluetooth = dialog.FolderName;
            GuardarConfiguracion();
            MensajeEstado = $"Vigilancia de fotos Bluetooth configurada en: {CarpetaFotosBluetooth}";
            EsAlertaError = false;
        }
    }

    [RelayCommand]
    public void AbrirRecibirBluetooth()
    {
        bool ok = _bluetoothPhotoWatcher.AbrirAsistenteRecibirBluetooth();
        if (ok)
        {
            MensajeEstado = "Asistente Bluetooth abierto. Acepta y guarda la foto en la carpeta vigilada para agregarla automáticamente.";
            EsAlertaError = false;
        }
        else
        {
            MensajeEstado = "No se pudo abrir el asistente Bluetooth de Windows. Verifica que el Bluetooth esté activado.";
            EsAlertaError = true;
        }
    }

    [RelayCommand]
    public void AbrirCarpetaBluetooth()
    {
        _bluetoothPhotoWatcher.AbrirCarpetaVigilada();
    }

    [RelayCommand]
    public void CopiarUrlHttps()
    {
        if (!string.IsNullOrWhiteSpace(UrlEmparejamientoHttps))
        {
            Clipboard.SetText(UrlEmparejamientoHttps);
            MensajeEstado = $"URL HTTPS copiada al portapapeles: {UrlEmparejamientoHttps}";
            EsAlertaError = false;
        }
    }

    [RelayCommand]
    public void CopiarUrlHttp()
    {
        if (!string.IsNullOrWhiteSpace(UrlEmparejamientoHttp))
        {
            Clipboard.SetText(UrlEmparejamientoHttp);
            MensajeEstado = $"URL HTTP copiada al portapapeles: {UrlEmparejamientoHttp}";
            EsAlertaError = false;
        }
    }

    [RelayCommand]
    public void LimpiarErrores()
    {
        _scannerService.LimpiarRegistroErrores();
        MensajeEstado = "Registro de eventos limpiado.";
        EsAlertaError = false;
    }
}
