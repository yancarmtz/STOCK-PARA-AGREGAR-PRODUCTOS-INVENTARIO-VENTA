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
    private string mensajeEstado = "Sistema universal de escaneo listo.";

    [ObservableProperty]
    private bool esAlertaError;

    public DispositivosViewModel(
        IBarcodeScannerService scannerService,
        IMobileWifiScannerService wifiService)
    {
        _scannerService = scannerService;
        _wifiService = wifiService;

        CargarDesdeServicioConfiguracion();

        _scannerService.DispositivosUniversalesActualizados += SincronizarDispositivos;
        _scannerService.ErroresActualizados += SincronizarErrores;
        _scannerService.EstadoCambiado += msg =>
        {
            MensajeEstado = msg;
            EsAlertaError = false;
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
    }

    [RelayCommand]
    public void Refrescar()
    {
        _scannerService.DetectarEscaneresWindows();
        SincronizarDispositivos();
        SincronizarErrores();
        ActualizarInfoWifi();
        MensajeEstado = $"Escaneo de dispositivos actualizado ({Dispositivos.Count} dispositivo(s)).";
        EsAlertaError = false;
    }

    public void ActualizarInfoWifi()
    {
        if (!_wifiService.EstaActivo && _scannerService.Configuracion.ServidorWifiHabilitado)
        {
            _wifiService.Iniciar();
        }

        UrlEmparejamientoHttps = _wifiService.UrlHttpsPrincipal;
        UrlEmparejamientoHttp = _wifiService.UrlHttpPrincipal;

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
        try
        {
            if (!string.IsNullOrWhiteSpace(qrUrl))
            {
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
            PuertoHttpsWifi = _scannerService.Configuracion.PuertoHttpsWifi
        };

        _scannerService.ActualizarConfiguracion(nueva);

        if (ServidorWifiHabilitado && !_wifiService.EstaActivo)
            _wifiService.Iniciar();
        else if (!ServidorWifiHabilitado && _wifiService.EstaActivo)
            _wifiService.Detener();

        ActualizarInfoWifi();
        MensajeEstado = "Configuración guardada y aplicada al instante.";
        EsAlertaError = false;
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
