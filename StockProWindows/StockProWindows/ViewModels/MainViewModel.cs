using System.Globalization;
using System.Windows.Threading;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using StockProWindows.Models;
using StockProWindows.Services;
using Wpf.Ui.Controls;

namespace StockProWindows.ViewModels;

public partial class MainViewModel : ObservableObject
{
    private readonly IBarcodeScannerService _scannerService;
    private readonly IBluetoothPhotoWatcherService _bluetoothPhotoWatcher;
    private readonly SemaphoreSlim _procesamientoLock = new(1, 1);

    [ObservableProperty]
    private object vistaActual;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(InicioAppearance))]
    [NotifyPropertyChangedFor(nameof(VentasAppearance))]
    [NotifyPropertyChangedFor(nameof(InventarioAppearance))]
    [NotifyPropertyChangedFor(nameof(ComprasAppearance))]
    [NotifyPropertyChangedFor(nameof(ReportesAppearance))]
    [NotifyPropertyChangedFor(nameof(AdministracionAppearance))]
    [NotifyPropertyChangedFor(nameof(PosAppearance))]
    [NotifyPropertyChangedFor(nameof(DispositivosAppearance))]
    [NotifyPropertyChangedFor(nameof(RespaldosAppearance))]
    [NotifyPropertyChangedFor(nameof(AyudaAppearance))]
    [NotifyPropertyChangedFor(nameof(EsSeccionAdministracion))]
    [NotifyPropertyChangedFor(nameof(SubRespaldosAppearance))]
    [NotifyPropertyChangedFor(nameof(SubDispositivosAppearance))]
    [NotifyPropertyChangedFor(nameof(SubAyudaAppearance))]
    private string seccionActiva = "Inicio";

    public ControlAppearance InicioAppearance => SeccionActiva == "Inicio" ? ControlAppearance.Primary : ControlAppearance.Transparent;
    public ControlAppearance VentasAppearance => (SeccionActiva == "Ventas" || SeccionActiva == "POS") ? ControlAppearance.Primary : ControlAppearance.Transparent;
    public ControlAppearance InventarioAppearance => SeccionActiva == "Inventario" ? ControlAppearance.Primary : ControlAppearance.Transparent;
    public ControlAppearance ComprasAppearance => SeccionActiva == "Compras" ? ControlAppearance.Primary : ControlAppearance.Transparent;
    public ControlAppearance ReportesAppearance => SeccionActiva == "Reportes" ? ControlAppearance.Primary : ControlAppearance.Transparent;
    public bool EsSeccionAdministracion => SeccionActiva is "Administracion" or "Dispositivos" or "Respaldos" or "Ayuda";
    public ControlAppearance AdministracionAppearance => EsSeccionAdministracion ? ControlAppearance.Primary : ControlAppearance.Transparent;
    public ControlAppearance SubRespaldosAppearance => (SeccionActiva is "Administracion" or "Respaldos") ? ControlAppearance.Primary : ControlAppearance.Secondary;
    public ControlAppearance SubDispositivosAppearance => SeccionActiva == "Dispositivos" ? ControlAppearance.Primary : ControlAppearance.Secondary;
    public ControlAppearance SubAyudaAppearance => SeccionActiva == "Ayuda" ? ControlAppearance.Primary : ControlAppearance.Secondary;
    public ControlAppearance PosAppearance => VentasAppearance;
    public ControlAppearance DispositivosAppearance => AdministracionAppearance;
    public ControlAppearance RespaldosAppearance => AdministracionAppearance;
    public ControlAppearance AyudaAppearance => AdministracionAppearance;

    private static readonly CultureInfo MxCulture = new("es-MX");

    [ObservableProperty]
    private string fechaHoraActual = FormatearFechaHora(DateTime.Now);

    private readonly DispatcherTimer _clockTimer;

    private static string FormatearFechaHora(DateTime dt) =>
        $"{dt.ToString("ddd dd MMM yyyy", MxCulture)} · {dt.ToString("hh:mm:ss tt", CultureInfo.InvariantCulture)}";

    public DashboardViewModel DashboardVM { get; }
    public InventarioViewModel InventarioVM { get; }
    public PosViewModel PosVM { get; }
    public DispositivosViewModel DispositivosVM { get; }
    public ReportesViewModel ReportesVM { get; }
    public RespaldosViewModel RespaldosVM { get; }
    public AyudaViewModel AyudaVM { get; }

    public MainViewModel(
        DashboardViewModel dashboardVM,
        InventarioViewModel inventarioVM,
        PosViewModel posVM,
        DispositivosViewModel dispositivosVM,
        ReportesViewModel reportesVM,
        RespaldosViewModel respaldosVM,
        AyudaViewModel ayudaVM,
        IBarcodeScannerService scannerService,
        IBluetoothPhotoWatcherService bluetoothPhotoWatcher)
    {
        DashboardVM = dashboardVM;
        InventarioVM = inventarioVM;
        PosVM = posVM;
        DispositivosVM = dispositivosVM;
        ReportesVM = reportesVM;
        RespaldosVM = respaldosVM;
        AyudaVM = ayudaVM;
        _scannerService = scannerService;
        _bluetoothPhotoWatcher = bluetoothPhotoWatcher;

        AyudaVM.SolicitarNavegacion += async destino => await NavegarAsync(destino);
        DashboardVM.ProductoSeleccionadoParaInventario += async prod =>
        {
            SeccionActiva = "Inventario";
            VistaActual = InventarioVM;
            await InventarioVM.MostrarProductoDesdeInicioAsync(prod);
        };

        _scannerService.LecturaUniversalRecibida += async lectura =>
        {
            await ProcesarLecturaUniversalAsync(lectura);
        };

        _scannerService.FotoMovilRecibida += async (rutaRelativa, codigoSugerido) =>
        {
            await InventarioVM.AplicarFotoDesdeMovilAsync(rutaRelativa, codigoSugerido);
        };

        _bluetoothPhotoWatcher.FotoBluetoothRecibida += async (rutaRelativa, nombreArchivo) =>
        {
            await InventarioVM.AplicarFotoDesdeBluetoothAsync(rutaRelativa, nombreArchivo);
        };

        PosVM.VentaCompletada += async () =>
        {
            await DashboardVM.CargarDatosAsync();
            await InventarioVM.CargarProductosAsync();
        };

        ReportesVM.InventarioActualizadoDesdeExcel += async () =>
        {
            await DashboardVM.CargarDatosAsync();
            await InventarioVM.CargarProductosAsync();
            await PosVM.CargarVentasRegistradasAsync();
        };

        RespaldosVM.RespaldoRestaurado += async () =>
        {
            await DashboardVM.CargarDatosAsync();
            await InventarioVM.CargarProductosAsync();
            await PosVM.CargarVentasRegistradasAsync();
            await ReportesVM.CargarReportesAsync();
        };

        vistaActual = DashboardVM;

        _clockTimer = new DispatcherTimer
        {
            Interval = TimeSpan.FromSeconds(1)
        };
        _clockTimer.Tick += (_, _) =>
        {
            FechaHoraActual = FormatearFechaHora(DateTime.Now);
        };
        _clockTimer.Start();
    }

    public void DetenerEnCierre()
    {
        try
        {
            _clockTimer.Stop();
            _bluetoothPhotoWatcher.Detener();
        }
        catch
        {
            // Ignorar al cerrar
        }
    }

    private async Task ProcesarLecturaUniversalAsync(LecturaEscaneo lectura)
    {
        await _procesamientoLock.WaitAsync();
        try
        {
            if (SeccionActiva == "Inventario")
            {
                await InventarioVM.ProcesarCodigoEscaneadoInventarioAsync(lectura.Codigo);
            }
            else
            {
                await PosVM.ProcesarLecturaUniversalAsync(lectura);
            }
        }
        catch (Exception ex)
        {
            _scannerService.RegistrarLog(
                lectura.NombreDispositivo,
                lectura.MetodoConexion,
                $"Error procesando código '{lectura.Codigo}': {ex.Message}");
        }
        finally
        {
            _procesamientoLock.Release();
        }
    }

    [RelayCommand]
    public async Task NavegarAsync(string destino)
    {
        SeccionActiva = destino;
        switch (destino)
        {
            case "Inicio":
                VistaActual = DashboardVM;
                await DashboardVM.CargarDatosAsync();
                break;
            case "Ventas":
            case "POS":
                VistaActual = PosVM;
                PosVM.DetectarEscaneres();
                await PosVM.CargarVentasRegistradasAsync();
                break;
            case "Inventario":
                VistaActual = InventarioVM;
                await InventarioVM.CargarProductosAsync();
                break;
            case "Compras":
                VistaActual = InventarioVM;
                await InventarioVM.CargarProductosAsync();
                break;
            case "Reportes":
                VistaActual = ReportesVM;
                await ReportesVM.CargarReportesAsync();
                break;
            case "Administracion":
                VistaActual = RespaldosVM;
                RespaldosVM.CargarEstado();
                break;
            case "Dispositivos":
                VistaActual = DispositivosVM;
                DispositivosVM.Refrescar();
                break;
            case "Respaldos":
                VistaActual = RespaldosVM;
                RespaldosVM.CargarEstado();
                break;
            case "Ayuda":
                VistaActual = AyudaVM;
                break;
        }
    }
}
