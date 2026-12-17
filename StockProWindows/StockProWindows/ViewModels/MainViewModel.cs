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
    private readonly IMobileWifiScannerService _wifiService;
    private readonly SemaphoreSlim _procesamientoLock = new(1, 1);
    private readonly SemaphoreSlim _fotoLock = new(1, 1);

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
    [NotifyPropertyChangedFor(nameof(ConfiguracionAppearance))]
    [NotifyPropertyChangedFor(nameof(AyudaAppearance))]
    [NotifyPropertyChangedFor(nameof(EsSeccionAdministracion))]
    [NotifyPropertyChangedFor(nameof(SubRespaldosAppearance))]
    [NotifyPropertyChangedFor(nameof(SubDispositivosAppearance))]
    [NotifyPropertyChangedFor(nameof(SubConfiguracionAppearance))]
    [NotifyPropertyChangedFor(nameof(SubAyudaAppearance))]
    private string seccionActiva = "Inicio";

    public ControlAppearance InicioAppearance => SeccionActiva == "Inicio" ? ControlAppearance.Primary : ControlAppearance.Transparent;
    public ControlAppearance VentasAppearance => (SeccionActiva == "Ventas" || SeccionActiva == "POS") ? ControlAppearance.Primary : ControlAppearance.Transparent;
    public ControlAppearance InventarioAppearance => SeccionActiva == "Inventario" ? ControlAppearance.Primary : ControlAppearance.Transparent;
    public ControlAppearance ComprasAppearance => SeccionActiva == "Compras" ? ControlAppearance.Primary : ControlAppearance.Transparent;
    public ControlAppearance ReportesAppearance => SeccionActiva == "Reportes" ? ControlAppearance.Primary : ControlAppearance.Transparent;
    public bool EsSeccionAdministracion => SeccionActiva is "Administracion" or "Dispositivos" or "Respaldos" or "Configuracion" or "Ayuda";
    public ControlAppearance AdministracionAppearance => EsSeccionAdministracion ? ControlAppearance.Primary : ControlAppearance.Transparent;
    public ControlAppearance SubRespaldosAppearance => (SeccionActiva is "Administracion" or "Respaldos") ? ControlAppearance.Primary : ControlAppearance.Secondary;
    public ControlAppearance SubDispositivosAppearance => SeccionActiva == "Dispositivos" ? ControlAppearance.Primary : ControlAppearance.Secondary;
    public ControlAppearance SubConfiguracionAppearance => SeccionActiva == "Configuracion" ? ControlAppearance.Primary : ControlAppearance.Secondary;
    public ControlAppearance SubAyudaAppearance => SeccionActiva == "Ayuda" ? ControlAppearance.Primary : ControlAppearance.Secondary;
    public ControlAppearance PosAppearance => VentasAppearance;
    public ControlAppearance DispositivosAppearance => AdministracionAppearance;
    public ControlAppearance RespaldosAppearance => AdministracionAppearance;
    public ControlAppearance ConfiguracionAppearance => AdministracionAppearance;
    public ControlAppearance AyudaAppearance => AdministracionAppearance;

    private static readonly CultureInfo MxCulture = new("es-MX");

    [ObservableProperty]
    private string fechaHoraActual = FormatearFechaHora(DateTime.Now);

    private readonly DispatcherTimer _clockTimer;

    private static string FormatearFechaHora(DateTime dt) =>
        $"{dt.ToString("ddd dd MMM yyyy", MxCulture)} · {dt.ToString("hh:mm:ss tt", CultureInfo.InvariantCulture)}";

    public DashboardViewModel DashboardVM { get; }
    public InventarioViewModel InventarioVM { get; }
    public ComprasViewModel ComprasVM { get; }
    public PosViewModel PosVM { get; }
    public DispositivosViewModel DispositivosVM { get; }
    public ReportesViewModel ReportesVM { get; }
    public RespaldosViewModel RespaldosVM { get; }
    public ConfiguracionViewModel ConfiguracionVM { get; }
    public AyudaViewModel AyudaVM { get; }

    public MainViewModel(
        DashboardViewModel dashboardVM,
        InventarioViewModel inventarioVM,
        ComprasViewModel comprasVM,
        PosViewModel posVM,
        DispositivosViewModel dispositivosVM,
        ReportesViewModel reportesVM,
        RespaldosViewModel respaldosVM,
        ConfiguracionViewModel configuracionVM,
        AyudaViewModel ayudaVM,
        IBarcodeScannerService scannerService,
        IBluetoothPhotoWatcherService bluetoothPhotoWatcher,
        IMobileWifiScannerService wifiService)
    {
        DashboardVM = dashboardVM;
        InventarioVM = inventarioVM;
        ComprasVM = comprasVM;
        PosVM = posVM;
        DispositivosVM = dispositivosVM;
        ReportesVM = reportesVM;
        RespaldosVM = respaldosVM;
        ConfiguracionVM = configuracionVM;
        AyudaVM = ayudaVM;
        _scannerService = scannerService;
        _bluetoothPhotoWatcher = bluetoothPhotoWatcher;
        _wifiService = wifiService;

        InventarioVM.ContextoFotoCambiado += ActualizarContextoFotoDesktopActual;
        PosVM.ModalFotoEstadoCambiado += ActualizarContextoFotoDesktopActual;

        AyudaVM.SolicitarNavegacion += async destino => await NavegarAsync(destino);
        DashboardVM.ProductoSeleccionadoParaInventario += async prod =>
        {
            SeccionActiva = "Inventario";
            VistaActual = InventarioVM;
            await InventarioVM.MostrarProductoDesdeInicioAsync(prod);
        };
        DashboardVM.CatalogoEjemploCargado += async () =>
        {
            await InventarioVM.CargarProductosAsync();
            await ReportesVM.CargarReportesAsync();
            await ComprasVM.CargarDatosAsync();
        };

        InventarioVM.InventarioActualizado += async () =>
        {
            await DashboardVM.CargarDatosAsync();
            await ReportesVM.CargarReportesAsync();
            await ComprasVM.CargarDatosAsync();
        };

        ComprasVM.CompraRegistrada += async () =>
        {
            await DashboardVM.CargarDatosAsync();
            await InventarioVM.CargarProductosAsync();
            await ReportesVM.CargarReportesAsync();
        };

        _scannerService.LecturaUniversalRecibida += async lectura =>
        {
            await ProcesarLecturaUniversalAsync(lectura);
        };

        _scannerService.FotoMovilRecibida += async (rutaRelativa, codigoSugerido) =>
        {
            await _fotoLock.WaitAsync();
            try
            {
                if (PosVM.TieneModalFotoActivo)
                {
                    return;
                }

                if (SeccionActiva != "Inventario" || !InventarioVM.EsSubTabCatalogo)
                {
                    _scannerService.RegistrarLog("Foto Móvil", "MainViewModel",
                        $"Foto recibida en '{SeccionActiva}', sección sin soporte de imagen de producto. Abre 'Productos e inventario' o la ventana de un producto.");
                    return;
                }

                await InventarioVM.AplicarFotoDesdeMovilAsync(rutaRelativa, codigoSugerido);
                PosVM.ActualizarFotoProducto(codigoSugerido, rutaRelativa);
                ActualizarContextoFotoDesktopActual();
            }
            catch (Exception ex)
            {
                _scannerService.RegistrarLog("Foto Móvil", "MainViewModel",
                    $"Error aplicando fotografía recibida: {ex.Message}");
            }
            finally
            {
                _fotoLock.Release();
            }
        };

        _bluetoothPhotoWatcher.FotoBluetoothRecibida += async (rutaRelativa, nombreArchivo) =>
        {
            await InventarioVM.AplicarFotoDesdeBluetoothAsync(rutaRelativa, nombreArchivo);
        };

        PosVM.VentaCompletada += async () =>
        {
            await DashboardVM.CargarDatosAsync();
            await InventarioVM.CargarProductosAsync();
            await ReportesVM.CargarReportesAsync();
        };

        ReportesVM.InventarioActualizadoDesdeExcel += async () =>
        {
            await DashboardVM.CargarDatosAsync();
            await InventarioVM.CargarProductosAsync();
            await PosVM.CargarVentasRegistradasAsync();
            await ComprasVM.CargarDatosAsync();
        };

        RespaldosVM.RespaldoRestaurado += async () =>
        {
            await DashboardVM.CargarDatosAsync();
            await InventarioVM.CargarProductosAsync();
            await PosVM.CargarVentasRegistradasAsync();
            await PosVM.CargarCajaAsync();
            await ComprasVM.CargarDatosAsync();
            await ReportesVM.CargarReportesAsync();
            await ConfiguracionVM.CargarAsync();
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
        ActualizarContextoFotoDesktopActual();
    }

    private void ActualizarContextoFotoDesktopActual()
    {
        if (PosVM.TieneModalFotoActivo)
            return;

        if (SeccionActiva == "Inventario" && InventarioVM.EsSubTabCatalogo)
        {
            string label = InventarioVM.ProductoIdEditando > 0
                ? "Editar Producto (Productos e Inventario)"
                : "Registrar Producto (Productos e Inventario)";
            _wifiService.ActualizarContextoFotoDesktop(
                canAcceptPhoto: true,
                targetType: "inventario-form",
                targetLabel: label,
                barcode: InventarioVM.CodigoBarras ?? string.Empty,
                productName: InventarioVM.Nombre ?? string.Empty,
                hasPhoto: !string.IsNullOrWhiteSpace(InventarioVM.RutaFoto));
            return;
        }

        _wifiService.ActualizarContextoFotoDesktop(
            canAcceptPhoto: false,
            targetType: "none",
            targetLabel: SeccionActiva,
            barcode: string.Empty,
            productName: string.Empty,
            hasPhoto: false);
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
        if (PosVM.NotificarEscaneoEnModalSinGuardar(lectura.Codigo))
        {
            BarcodeScannerService.ReproducirBeepConfirmacion();
            return;
        }

        await _procesamientoLock.WaitAsync();
        try
        {
            if (SeccionActiva == "Inventario")
            {
                await InventarioVM.ProcesarCodigoEscaneadoInventarioAsync(lectura.Codigo);
            }
            else if (SeccionActiva is not ("Ventas" or "POS"))
            {
                var existente = await InventarioVM.BuscarProductoPorCodigoAsync(lectura.Codigo);
                if (existente is not null)
                {
                    BarcodeScannerService.ReproducirBeepConfirmacion();
                    _scannerService.SincronizarCodigoActivoConMovil(
                        existente.CodigoBarras,
                        existente.Nombre,
                        true,
                        !string.IsNullOrWhiteSpace(existente.RutaFoto));

                    if (PosVM.Carrito.Any(c => c.Producto.Id == existente.Id))
                    {
                        await NavegarAsync("Ventas");
                        await PosVM.ProcesarLecturaUniversalAsync(lectura);
                        return;
                    }

                    var confirmar = global::System.Windows.MessageBox.Show(
                        $"El producto '{existente.Nombre}' (código {existente.CodigoBarras}) ya está registrado.\n\n¿Deseas actualizar la información o fotografía de este producto?\n(Presiona 'No' para enviarlo al Punto de Venta).",
                        "Producto ya registrado",
                        global::System.Windows.MessageBoxButton.YesNo,
                        global::System.Windows.MessageBoxImage.Question);

                    if (confirmar == global::System.Windows.MessageBoxResult.Yes)
                    {
                        SeccionActiva = "Inventario";
                        VistaActual = InventarioVM;
                        await InventarioVM.CargarProductosAsync();
                        InventarioVM.CargarParaEditar(existente);
                    }
                    else
                    {
                        await NavegarAsync("Ventas");
                        await PosVM.ProcesarLecturaUniversalAsync(lectura);
                    }
                }
                else
                {
                    _scannerService.SincronizarCodigoActivoConMovil(lectura.Codigo, string.Empty, false, false);
                    await PosVM.ProcesarLecturaUniversalAsync(lectura);
                }
            }
            else
            {
                var existente = await InventarioVM.BuscarProductoPorCodigoAsync(lectura.Codigo);
                _scannerService.SincronizarCodigoActivoConMovil(
                    lectura.Codigo,
                    existente?.Nombre ?? string.Empty,
                    existente is not null,
                    !string.IsNullOrWhiteSpace(existente?.RutaFoto));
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
                PosVM.ActualizarQrMovil();
                PosVM.DetectarEscaneresSilencioso();
                await PosVM.CargarVentasRegistradasAsync();
                await PosVM.CargarCajaAsync();
                break;
            case "Inventario":
                VistaActual = InventarioVM;
                InventarioVM.ActualizarQrMovil();
                await InventarioVM.CargarProductosAsync();
                await InventarioVM.CargarKardexAsync();
                await InventarioVM.CargarInventarioFisicoAsync();
                break;
            case "Compras":
                VistaActual = ComprasVM;
                await ComprasVM.CargarDatosAsync();
                break;
            case "Reportes":
                VistaActual = ReportesVM;
                await ReportesVM.CargarReportesAsync();
                break;
            case "Administracion":
            case "Respaldos":
                VistaActual = RespaldosVM;
                RespaldosVM.CargarEstado();
                break;
            case "Dispositivos":
                VistaActual = DispositivosVM;
                DispositivosVM.Refrescar();
                break;
            case "Configuracion":
                VistaActual = ConfiguracionVM;
                await ConfiguracionVM.CargarAsync();
                break;
            case "Ayuda":
                VistaActual = AyudaVM;
                break;
        }
        ActualizarContextoFotoDesktopActual();
    }
}
