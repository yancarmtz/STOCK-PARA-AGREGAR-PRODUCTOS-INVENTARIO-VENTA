using System.Globalization;
using System.Windows.Threading;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using StockProWindows.Services;
using Wpf.Ui.Controls;

namespace StockProWindows.ViewModels;

public partial class MainViewModel : ObservableObject
{
    private readonly IBarcodeScannerService _scannerService;

    [ObservableProperty]
    private object vistaActual;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(InicioAppearance))]
    [NotifyPropertyChangedFor(nameof(InventarioAppearance))]
    [NotifyPropertyChangedFor(nameof(PosAppearance))]
    [NotifyPropertyChangedFor(nameof(ReportesAppearance))]
    [NotifyPropertyChangedFor(nameof(AyudaAppearance))]
    private string seccionActiva = "Inicio";

    public ControlAppearance InicioAppearance => SeccionActiva == "Inicio" ? ControlAppearance.Primary : ControlAppearance.Transparent;
    public ControlAppearance InventarioAppearance => SeccionActiva == "Inventario" ? ControlAppearance.Primary : ControlAppearance.Transparent;
    public ControlAppearance PosAppearance => SeccionActiva == "POS" ? ControlAppearance.Primary : ControlAppearance.Transparent;
    public ControlAppearance ReportesAppearance => SeccionActiva == "Reportes" ? ControlAppearance.Primary : ControlAppearance.Transparent;
    public ControlAppearance AyudaAppearance => SeccionActiva == "Ayuda" ? ControlAppearance.Primary : ControlAppearance.Transparent;

    [ObservableProperty]
    private string codigoEscaneoRapido = string.Empty;

    private static readonly CultureInfo MxCulture = new("es-MX");

    [ObservableProperty]
    private string fechaHoraActual = FormatearFechaHora(DateTime.Now);

    private readonly DispatcherTimer _clockTimer;

    private static string FormatearFechaHora(DateTime dt) =>
        $"{dt.ToString("ddd dd MMM yyyy", MxCulture)} · {dt.ToString("hh:mm:ss tt", CultureInfo.InvariantCulture)}";

    public DashboardViewModel DashboardVM { get; }
    public InventarioViewModel InventarioVM { get; }
    public PosViewModel PosVM { get; }
    public ReportesViewModel ReportesVM { get; }
    public AyudaViewModel AyudaVM { get; }

    public MainViewModel(
        DashboardViewModel dashboardVM,
        InventarioViewModel inventarioVM,
        PosViewModel posVM,
        ReportesViewModel reportesVM,
        AyudaViewModel ayudaVM,
        IBarcodeScannerService scannerService)
    {
        DashboardVM = dashboardVM;
        InventarioVM = inventarioVM;
        PosVM = posVM;
        ReportesVM = reportesVM;
        AyudaVM = ayudaVM;
        _scannerService = scannerService;

        AyudaVM.SolicitarNavegacion += async destino => await NavegarAsync(destino);

        _scannerService.CodigoEscaneado += async code =>
        {
            if (SeccionActiva == "Inventario")
            {
                await InventarioVM.ProcesarCodigoEscaneadoInventarioAsync(code);
            }
            else
            {
                PosVM.CodigoEscaneado = code;
                await PosVM.ProcesarCodigoEscaneadoAsync();
            }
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

    [RelayCommand]
    public async Task EjecutarEscaneoRapidoAsync()
    {
        string code = CodigoEscaneoRapido.Trim();
        CodigoEscaneoRapido = string.Empty;
        if (string.IsNullOrWhiteSpace(code)) return;

        PosVM.CodigoEscaneado = code;
        await PosVM.ProcesarCodigoEscaneadoAsync();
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
            case "Inventario":
                VistaActual = InventarioVM;
                await InventarioVM.CargarProductosAsync();
                break;
            case "POS":
                VistaActual = PosVM;
                PosVM.DetectarEscaneres();
                break;
            case "Reportes":
                VistaActual = ReportesVM;
                await ReportesVM.CargarReportesAsync();
                break;
            case "Ayuda":
                VistaActual = AyudaVM;
                break;
        }
    }
}
