using System.Collections.ObjectModel;
using System.Globalization;
using System.Windows;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using StockProWindows.Data;
using StockProWindows.Models;
using StockProWindows.Services;
using StockProWindows.Views;
using Wpf.Ui.Controls;

namespace StockProWindows.ViewModels;

public class VentaRegistradaItem
{
    public string Folio { get; init; } = string.Empty;
    public DateTime FechaHora { get; init; }
    public string ProductosResumen { get; init; } = string.Empty;
    public string MetodoPago { get; init; } = "Efectivo";
    public decimal Total { get; init; }
    public decimal MontoRecibido { get; init; }
    public decimal CambioEntregado { get; init; }
    public decimal Ganancia { get; init; }
    public string DetalleRecibidoCambio =>
        MetodoPago == "Tarjeta"
            ? "Pago exacto"
            : $"Pagó con: {MontoRecibido:C2} · Cambio regresado: {CambioEntregado:C2}";
}

public partial class CartItemViewModel : ObservableObject
{
    public Producto Producto { get; }

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(Subtotal))]
    private int cantidad;

    public decimal Subtotal => Cantidad * Producto.PrecioVenta;

    public CartItemViewModel(Producto producto, int cantidad = 1)
    {
        Producto = producto;
        Cantidad = cantidad;
    }
}

public partial class PosViewModel : ObservableObject
{
    private readonly AppDbContext _db;
    private readonly IBarcodeScannerService _scannerService;
    private readonly IServiceProvider _serviceProvider;

    [ObservableProperty]
    private string codigoEscaneado = string.Empty;

    [ObservableProperty]
    private bool modoReabastecer;

    [ObservableProperty]
    private bool abrirPantallaAlEscanear = false;

    [ObservableProperty]
    private EscanerDetectado? escanerSeleccionado;

    [ObservableProperty]
    private string estadoEscaner = "Escáner listo en toda la aplicación";

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(CambioCarrito))]
    [NotifyPropertyChangedFor(nameof(FaltaPorCubrir))]
    [NotifyPropertyChangedFor(nameof(EfectivoInsuficiente))]
    [NotifyPropertyChangedFor(nameof(MontoCambioMostrar))]
    [NotifyPropertyChangedFor(nameof(EtiquetaCambio))]
    [NotifyPropertyChangedFor(nameof(DetalleCambioTexto))]
    [NotifyPropertyChangedFor(nameof(PagoRecibidoMostrarCarrito))]
    private decimal totalCarrito;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(CambioCarrito))]
    [NotifyPropertyChangedFor(nameof(FaltaPorCubrir))]
    [NotifyPropertyChangedFor(nameof(EfectivoInsuficiente))]
    [NotifyPropertyChangedFor(nameof(MontoCambioMostrar))]
    [NotifyPropertyChangedFor(nameof(EtiquetaCambio))]
    [NotifyPropertyChangedFor(nameof(DetalleCambioTexto))]
    [NotifyPropertyChangedFor(nameof(PagoRecibidoMostrarCarrito))]
    private decimal pagoRecibidoCarrito;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(CambioCarrito))]
    [NotifyPropertyChangedFor(nameof(FaltaPorCubrir))]
    [NotifyPropertyChangedFor(nameof(EfectivoInsuficiente))]
    [NotifyPropertyChangedFor(nameof(MontoCambioMostrar))]
    [NotifyPropertyChangedFor(nameof(EtiquetaCambio))]
    [NotifyPropertyChangedFor(nameof(DetalleCambioTexto))]
    [NotifyPropertyChangedFor(nameof(PagoRecibidoMostrarCarrito))]
    private string pagoRecibidoTexto = string.Empty;

    partial void OnPagoRecibidoTextoChanged(string value)
    {
        string limpio = value.Replace("$", "").Replace(",", "").Trim();
        if (string.IsNullOrWhiteSpace(limpio))
        {
            PagoRecibidoCarrito = 0m;
            return;
        }
        if (decimal.TryParse(limpio, NumberStyles.Any, CultureInfo.InvariantCulture, out decimal parsed) && parsed >= 0m)
        {
            PagoRecibidoCarrito = parsed;
        }
    }

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(EsPagoEfectivo))]
    [NotifyPropertyChangedFor(nameof(EsPagoTarjeta))]
    [NotifyPropertyChangedFor(nameof(BotonEfectivoAppearance))]
    [NotifyPropertyChangedFor(nameof(BotonTarjetaAppearance))]
    [NotifyPropertyChangedFor(nameof(TextoBotonCobrar))]
    [NotifyPropertyChangedFor(nameof(CambioCarrito))]
    [NotifyPropertyChangedFor(nameof(FaltaPorCubrir))]
    [NotifyPropertyChangedFor(nameof(EfectivoInsuficiente))]
    [NotifyPropertyChangedFor(nameof(MontoCambioMostrar))]
    [NotifyPropertyChangedFor(nameof(EtiquetaCambio))]
    [NotifyPropertyChangedFor(nameof(DetalleCambioTexto))]
    [NotifyPropertyChangedFor(nameof(PagoRecibidoMostrarCarrito))]
    private string metodoPago = "Efectivo";

    public decimal PagoRecibidoMostrarCarrito =>
        EsPagoTarjeta || string.IsNullOrWhiteSpace(PagoRecibidoTexto)
            ? TotalCarrito
            : PagoRecibidoCarrito;

    public bool EsPagoEfectivo => MetodoPago == "Efectivo";
    public bool EsPagoTarjeta => MetodoPago == "Tarjeta";
    public ControlAppearance BotonEfectivoAppearance => EsPagoEfectivo ? ControlAppearance.Primary : ControlAppearance.Secondary;
    public ControlAppearance BotonTarjetaAppearance => EsPagoTarjeta ? ControlAppearance.Primary : ControlAppearance.Secondary;
    public string TextoBotonCobrar => $"Cobrar en {MetodoPago} y Registrar Venta";

    public decimal CambioCarrito => EsPagoTarjeta
        ? 0m
        : (PagoRecibidoCarrito > TotalCarrito ? PagoRecibidoCarrito - TotalCarrito : 0m);

    public decimal FaltaPorCubrir =>
        EsPagoEfectivo && !string.IsNullOrWhiteSpace(PagoRecibidoTexto) && PagoRecibidoCarrito < TotalCarrito
            ? TotalCarrito - PagoRecibidoCarrito
            : 0m;

    public bool EfectivoInsuficiente => FaltaPorCubrir > 0.001m;

    public decimal MontoCambioMostrar => EfectivoInsuficiente ? FaltaPorCubrir : CambioCarrito;

    public string EtiquetaCambio => EfectivoInsuficiente ? "Falta por pagar:" : "Cambio a devolver:";

    public string DetalleCambioTexto
    {
        get
        {
            if (EsPagoTarjeta)
                return "Cobro exacto con tarjeta (sin cambio).";
            if (string.IsNullOrWhiteSpace(PagoRecibidoTexto))
                return TotalCarrito > 0m
                    ? $"Ingresa o elige el billete del cliente (Costo: {TotalCarrito:C2})."
                    : "Agrega productos al carrito para calcular el cambio.";
            if (EfectivoInsuficiente)
                return $"Recibido: {PagoRecibidoCarrito:C2} · Costo total: {TotalCarrito:C2}";
            return $"{PagoRecibidoCarrito:C2} recibido − {TotalCarrito:C2} costo = {CambioCarrito:C2} de cambio";
        }
    }

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(HayProductosEnCarrito))]
    private int totalUnidadesCarrito;

    public bool HayProductosEnCarrito => TotalUnidadesCarrito > 0;

    [ObservableProperty]
    private string mensajeAlerta = string.Empty;

    [ObservableProperty]
    private bool esAlertaError;

    public ObservableCollection<EscanerDetectado> EscaneresDetectados { get; } = [];
    public ObservableCollection<CartItemViewModel> Carrito { get; } = [];
    public ObservableCollection<VentaRegistradaItem> VentasRegistradas { get; } = [];

    public event Action? VentaCompletada;

    public PosViewModel(
        AppDbContext db,
        IBarcodeScannerService scannerService,
        IServiceProvider serviceProvider)
    {
        _db = db;
        _scannerService = scannerService;
        _serviceProvider = serviceProvider;

        _scannerService.DispositivosActualizados += ActualizarListaEscaneres;
        _scannerService.EstadoCambiado += msg => EjecutarEnUi(() => EstadoEscaner = msg);

        DetectarEscaneres();
        _ = CargarVentasRegistradasAsync();
    }

    private static void EjecutarEnUi(Action accion)
    {
        var dispatcher = Application.Current?.Dispatcher;
        if (dispatcher is null || dispatcher.HasShutdownStarted || dispatcher.HasShutdownFinished)
            return;

        if (dispatcher.CheckAccess())
            accion();
        else
            dispatcher.BeginInvoke(accion);
    }

    private static bool PuedeMostrarModal(out Window? owner)
    {
        owner = null;
        var app = Application.Current;
        var dispatcher = app?.Dispatcher;
        if (app is null || dispatcher is null || dispatcher.HasShutdownStarted || dispatcher.HasShutdownFinished)
            return false;

        var mainWin = app.MainWindow;
        if (mainWin is not null && mainWin.IsLoaded && mainWin.IsVisible && mainWin.WindowState != WindowState.Minimized)
            owner = mainWin;

        return true;
    }

    [RelayCommand]
    public void SeleccionarMetodoPago(string metodo)
    {
        MetodoPago = string.Equals(metodo, "Tarjeta", StringComparison.OrdinalIgnoreCase)
            ? "Tarjeta"
            : "Efectivo";
        if (EsPagoTarjeta)
        {
            PagoRecibidoCarrito = TotalCarrito;
            PagoRecibidoTexto = TotalCarrito > 0m ? TotalCarrito.ToString("0.00", CultureInfo.InvariantCulture) : string.Empty;
        }
    }

    [RelayCommand]
    public void FijarEfectivo(string montoTexto)
    {
        MetodoPago = "Efectivo";
        if (string.Equals(montoTexto, "Exacto", StringComparison.OrdinalIgnoreCase))
        {
            PagoRecibidoTexto = TotalCarrito > 0m ? TotalCarrito.ToString("0.00", CultureInfo.InvariantCulture) : string.Empty;
            return;
        }
        if (decimal.TryParse(montoTexto, NumberStyles.Any, CultureInfo.InvariantCulture, out decimal valor) && valor >= 0m)
        {
            PagoRecibidoTexto = valor.ToString("0.##", CultureInfo.InvariantCulture);
        }
    }

    public async Task CargarVentasRegistradasAsync()
    {
        var recientes = await _db.MovimientosVenta
            .Include(m => m.Producto)
            .OrderByDescending(m => m.FechaHora)
            .ThenByDescending(m => m.Id)
            .AsNoTracking()
            .Take(100)
            .ToListAsync();

        var grupos = recientes
            .GroupBy(m => string.IsNullOrWhiteSpace(m.FolioVenta) ? $"M-{m.Id}" : $"{m.FolioVenta}|{m.FechaHora:O}")
            .Take(25)
            .Select(g =>
            {
                var first = g.First();
                string folio = string.IsNullOrWhiteSpace(first.FolioVenta)
                    ? $"V-{first.Id:D5}"
                    : first.FolioVenta;
                decimal total = g.Sum(x => x.Subtotal);
                string metodo = string.Equals(first.MetodoPago, "Tarjeta", StringComparison.OrdinalIgnoreCase)
                    ? "Tarjeta"
                    : "Efectivo";
                decimal recibido = first.MontoRecibido > 0m ? first.MontoRecibido : total;
                decimal cambio = metodo == "Tarjeta" ? 0m : first.CambioEntregado;
                string resumen = string.Join(", ", g.Select(x =>
                    $"{x.CantidadVendida}× {x.Producto?.Nombre ?? $"Producto #{x.ProductoId}"}"));

                return new VentaRegistradaItem
                {
                    Folio = folio,
                    FechaHora = first.FechaHora,
                    ProductosResumen = resumen,
                    MetodoPago = metodo,
                    Total = total,
                    MontoRecibido = recibido,
                    CambioEntregado = cambio,
                    Ganancia = g.Sum(x => x.Ganancia)
                };
            })
            .ToList();

        VentasRegistradas.Clear();
        foreach (var item in grupos)
            VentasRegistradas.Add(item);
    }

    private void ActualizarListaEscaneres(IReadOnlyList<EscanerDetectado> dispositivos)
    {
        EjecutarEnUi(() =>
        {
            EscaneresDetectados.Clear();
            foreach (var d in dispositivos)
                EscaneresDetectados.Add(d);

            EscanerSeleccionado ??= EscaneresDetectados.FirstOrDefault();
        });
    }

    [RelayCommand]
    public void DetectarEscaneres()
    {
        var lista = _scannerService.DetectarEscaneresWindows();
        ActualizarListaEscaneres(lista);
        EstadoEscaner = $"Detectados: {lista.Count} escáner(es) / receptor(es) en Windows.";
    }

    [RelayCommand]
    public void CalibrarEscaner() => _scannerService.IniciarCalibracionHid();

    [RelayCommand]
    public void ConectarEscanerSeleccionado()
    {
        if (EscanerSeleccionado is null)
        {
            EstadoEscaner = "Selecciona un escáner de la lista.";
            return;
        }

        if (EscanerSeleccionado.TipoConexion.Contains("COM", StringComparison.OrdinalIgnoreCase))
        {
            bool ok = _scannerService.ConectarPuertoCom(EscanerSeleccionado.PuertoOId);
            if (!ok) EsAlertaError = true;
        }
        else
        {
            EstadoEscaner = $"Escáner '{EscanerSeleccionado.Nombre}' listo ({EscanerSeleccionado.TipoConexion}).";
        }
    }

    public bool EsTerminadorValido(bool esEnter, bool esTab) =>
        _scannerService.EsTerminadorConfigurado(esEnter, esTab);

    public int TiempoPausaSinTerminadorMs =>
        Math.Clamp(_scannerService.Configuracion.TiempoPausaSinTerminadorMs, 60, 500);

    public async Task ProcesarLecturaUniversalAsync(LecturaEscaneo lectura)
    {
        CodigoEscaneado = lectura.Codigo;
        await ProcesarCodigoInternoAsync(lectura.Codigo, reproducirBeep: false, origenTexto: $"{lectura.NombreDispositivo} ({lectura.MetodoConexion})");
    }

    [RelayCommand]
    public async Task ProcesarCodigoEscaneadoAsync()
    {
        string code = CodigoEscaneado.Trim();
        CodigoEscaneado = string.Empty;
        await ProcesarCodigoInternoAsync(code, reproducirBeep: true, origenTexto: null);
    }

    private async Task ProcesarCodigoInternoAsync(string code, bool reproducirBeep, string? origenTexto)
    {
        CodigoEscaneado = string.Empty;

        if (string.IsNullOrWhiteSpace(code))
            return;

        if (reproducirBeep)
            BarcodeScannerService.ReproducirBeepConfirmacion();

        var producto = await _db.Productos.FirstOrDefaultAsync(p => p.CodigoBarras == code);

        if (producto is null)
        {
            MensajeAlerta = origenTexto is null
                ? $"El producto con código '{code}' no existe en la base de datos."
                : $"[{origenTexto}] El producto con código '{code}' no existe en la base de datos.";
            EsAlertaError = true;

            if (!PuedeMostrarModal(out var owner))
                return;

            var modalVm = _serviceProvider.GetRequiredService<NuevoProductoModalViewModel>();
            modalVm.InicializarConCodigo(code);
            var modal = new NuevoProductoWindow(modalVm);
            if (owner is not null)
                modal.Owner = owner;
            else
                modal.WindowStartupLocation = WindowStartupLocation.CenterScreen;

            if (modal.ShowDialog() == true && modalVm.ProductoGuardado is not null)
            {
                producto = modalVm.ProductoGuardado;
                MensajeAlerta = $"Producto '{producto.Nombre}' creado y listo.";
                EsAlertaError = false;
                VentaCompletada?.Invoke();
            }
            else
            {
                return;
            }
        }

        if (ModoReabastecer)
        {
            producto.StockActual += 1;
            await _db.SaveChangesAsync();
            MensajeAlerta = $"Reabastecido: +1 '{producto.Nombre}' (Stock actual: {producto.StockActual}).";
            EsAlertaError = false;
            VentaCompletada?.Invoke();
            return;
        }

        // Abrir pantalla emergente dedicada de Venta Rápida al escanear
        if (AbrirPantallaAlEscanear)
        {
            if (!PuedeMostrarModal(out var ownerVenta))
                return;

            var ventaVm = _serviceProvider.GetRequiredService<VentaRapidaModalViewModel>();
            ventaVm.CargarProducto(producto);
            var win = new VentaRapidaWindow(ventaVm);
            if (ownerVenta is not null)
                win.Owner = ownerVenta;
            else
                win.WindowStartupLocation = WindowStartupLocation.CenterScreen;

            bool? dialogResult = win.ShowDialog();
            if (ventaVm.FotoActualizada)
            {
                VentaCompletada?.Invoke();
            }

            if (dialogResult == true)
            {
                if (ventaVm.VentaDirectaRealizada)
                {
                    MensajeAlerta = ventaVm.EsPagoTarjeta
                        ? $"Venta directa (Tarjeta) registrada: {ventaVm.Cantidad}x '{producto.Nombre}' ({ventaVm.Subtotal:C2} MXN)."
                        : $"Venta directa (Efectivo) registrada: {ventaVm.Cantidad}x '{producto.Nombre}' · Costo: {ventaVm.Subtotal:C2} · Pagó con: {ventaVm.PagoRecibido:C2} · Cambio regresado: {ventaVm.Cambio:C2} MXN.";
                    EsAlertaError = false;
                    await CargarVentasRegistradasAsync();
                    VentaCompletada?.Invoke();
                    return;
                }
                if (ventaVm.Reabastecido)
                {
                    MensajeAlerta = $"Stock reabastecido para '{producto.Nombre}'.";
                    EsAlertaError = false;
                    VentaCompletada?.Invoke();
                    return;
                }
                if (ventaVm.AgregarAlCarritoSolicitado)
                {
                    AgregarCantidadACarrito(producto, ventaVm.Cantidad);
                    return;
                }
            }
            return;
        }

        AgregarCantidadACarrito(producto, 1);
    }

    private void AgregarCantidadACarrito(Producto producto, int cantidad)
    {
        var itemExistente = Carrito.FirstOrDefault(c => c.Producto.Id == producto.Id);
        if (itemExistente is not null)
        {
            if (itemExistente.Cantidad + cantidad > producto.StockActual)
            {
                MensajeAlerta = $"Stock insuficiente para '{producto.Nombre}'. Disponible: {producto.StockActual}.";
                EsAlertaError = true;
                return;
            }
            itemExistente.Cantidad += cantidad;
        }
        else
        {
            if (producto.StockActual <= 0 || cantidad > producto.StockActual)
            {
                MensajeAlerta = $"'{producto.Nombre}' sin stock suficiente (Disponible: {producto.StockActual}).";
                EsAlertaError = true;
                return;
            }
            Carrito.Add(new CartItemViewModel(producto, cantidad));
        }

        MensajeAlerta = $"Agregado al carrito: {cantidad}x {producto.Nombre}";
        EsAlertaError = false;
        RecalcularTotales();
    }

    [RelayCommand]
    public void IncrementarCantidad(CartItemViewModel? item)
    {
        if (item is null) return;

        if (item.Cantidad + 1 > item.Producto.StockActual)
        {
            MensajeAlerta = $"No puedes vender más de {item.Producto.StockActual} unidades de '{item.Producto.Nombre}'.";
            EsAlertaError = true;
            return;
        }

        item.Cantidad += 1;
        EsAlertaError = false;
        RecalcularTotales();
    }

    [RelayCommand]
    public void DisminuirCantidad(CartItemViewModel? item)
    {
        if (item is null) return;

        if (item.Cantidad <= 1)
            Carrito.Remove(item);
        else
            item.Cantidad -= 1;

        RecalcularTotales();
    }

    [RelayCommand]
    public void QuitarDelCarrito(CartItemViewModel? item)
    {
        if (item is null) return;
        Carrito.Remove(item);
        RecalcularTotales();
    }

    [RelayCommand]
    public async Task CobrarAsync()
    {
        if (Carrito.Count == 0)
        {
            MensajeAlerta = "El carrito está vacío.";
            EsAlertaError = true;
            return;
        }

        foreach (var item in Carrito)
        {
            var prodDb = await _db.Productos.FirstOrDefaultAsync(p => p.Id == item.Producto.Id);
            if (prodDb is null || item.Cantidad > prodDb.StockActual)
            {
                MensajeAlerta = $"Stock insuficiente para '{item.Producto.Nombre}'. Disponible: {prodDb?.StockActual ?? 0}.";
                EsAlertaError = true;
                return;
            }
        }

        if (EsPagoEfectivo && !string.IsNullOrWhiteSpace(PagoRecibidoTexto) && PagoRecibidoCarrito + 0.001m < TotalCarrito)
        {
            MensajeAlerta = $"El efectivo recibido ({PagoRecibidoCarrito:C2}) es menor al total a cobrar ({TotalCarrito:C2}).";
            EsAlertaError = true;
            return;
        }

        using var tx = await _db.Database.BeginTransactionAsync();
        try
        {
            var ahora = DateTime.Now;
            decimal totalVenta = Carrito.Sum(item => item.Subtotal);
            int maxId = await _db.MovimientosVenta.Select(m => (int?)m.Id).MaxAsync() ?? 0;
            string folio = $"V-{maxId + 1:D5}";
            bool hayEfectivoCapturado = !string.IsNullOrWhiteSpace(PagoRecibidoTexto);
            decimal recibido = EsPagoTarjeta ? totalVenta : (hayEfectivoCapturado ? PagoRecibidoCarrito : totalVenta);
            decimal cambio = EsPagoTarjeta ? 0m : Math.Max(0m, recibido - totalVenta);
            string metodoActual = MetodoPago;

            foreach (var item in Carrito)
            {
                var prodDb = await _db.Productos.FirstAsync(p => p.Id == item.Producto.Id);
                prodDb.StockActual -= item.Cantidad;
                prodDb.VendidosTotales += item.Cantidad;

                decimal ganancia = (prodDb.PrecioVenta - prodDb.PrecioCosto) * item.Cantidad;

                _db.MovimientosVenta.Add(new MovimientoVenta
                {
                    ProductoId = prodDb.Id,
                    CantidadVendida = item.Cantidad,
                    PrecioUnitario = prodDb.PrecioVenta,
                    Ganancia = ganancia,
                    FechaHora = ahora,
                    MetodoPago = metodoActual,
                    FolioVenta = folio,
                    MontoRecibido = recibido,
                    CambioEntregado = cambio
                });
            }

            await _db.SaveChangesAsync();
            await tx.CommitAsync();

            Carrito.Clear();
            PagoRecibidoTexto = string.Empty;
            PagoRecibidoCarrito = 0;
            RecalcularTotales();
            await CargarVentasRegistradasAsync();
            MensajeAlerta = metodoActual == "Tarjeta"
                ? $"Venta {folio} cobrada con Tarjeta por {totalVenta:C2} MXN. Inventario actualizado."
                : $"Venta {folio} cobrada en Efectivo por {totalVenta:C2} MXN (Pagó con: {recibido:C2} · Cambio regresado: {cambio:C2} MXN).";
            EsAlertaError = false;
            VentaCompletada?.Invoke();
        }
        catch (Exception ex)
        {
            await tx.RollbackAsync();
            MensajeAlerta = $"Error al procesar venta: {ex.Message}";
            EsAlertaError = true;
        }
    }

    [RelayCommand]
    public void VaciarCarrito()
    {
        Carrito.Clear();
        PagoRecibidoTexto = string.Empty;
        PagoRecibidoCarrito = 0;
        RecalcularTotales();
    }

    private void RecalcularTotales()
    {
        TotalCarrito = Carrito.Sum(c => c.Subtotal);
        TotalUnidadesCarrito = Carrito.Sum(c => c.Cantidad);
        if (EsPagoTarjeta)
        {
            PagoRecibidoCarrito = TotalCarrito;
            PagoRecibidoTexto = TotalCarrito > 0m ? TotalCarrito.ToString("0.00", CultureInfo.InvariantCulture) : string.Empty;
        }
    }
}
