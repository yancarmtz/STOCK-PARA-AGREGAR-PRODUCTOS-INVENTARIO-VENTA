using System.Collections.ObjectModel;
using System.Windows;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using StockProWindows.Data;
using StockProWindows.Models;
using StockProWindows.Services;
using StockProWindows.Views;

namespace StockProWindows.ViewModels;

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
    private bool abrirPantallaAlEscanear = true;

    [ObservableProperty]
    private EscanerDetectado? escanerSeleccionado;

    [ObservableProperty]
    private string estadoEscaner = "Escáner listo en toda la aplicación";

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(CambioCarrito))]
    private decimal totalCarrito;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(CambioCarrito))]
    private decimal pagoRecibidoCarrito;

    public decimal CambioCarrito => PagoRecibidoCarrito > TotalCarrito ? PagoRecibidoCarrito - TotalCarrito : 0m;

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
        _scannerService.EstadoCambiado += msg => EstadoEscaner = msg;

        DetectarEscaneres();
    }

    private void ActualizarListaEscaneres(IReadOnlyList<EscanerDetectado> dispositivos)
    {
        EscaneresDetectados.Clear();
        foreach (var d in dispositivos)
            EscaneresDetectados.Add(d);

        EscanerSeleccionado ??= EscaneresDetectados.FirstOrDefault();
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

    [RelayCommand]
    public async Task ProcesarCodigoEscaneadoAsync()
    {
        string code = CodigoEscaneado.Trim();
        CodigoEscaneado = string.Empty;

        if (string.IsNullOrWhiteSpace(code))
            return;

        BarcodeScannerService.ReproducirBeepConfirmacion();

        var producto = await _db.Productos.FirstOrDefaultAsync(p => p.CodigoBarras == code);

        if (producto is null)
        {
            MensajeAlerta = $"El producto con código '{code}' no existe en la base de datos.";
            EsAlertaError = true;

            var modalVm = _serviceProvider.GetRequiredService<NuevoProductoModalViewModel>();
            modalVm.InicializarConCodigo(code);
            var modal = new NuevoProductoWindow(modalVm)
            {
                Owner = Application.Current.MainWindow
            };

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
            var ventaVm = _serviceProvider.GetRequiredService<VentaRapidaModalViewModel>();
            ventaVm.CargarProducto(producto);
            var win = new VentaRapidaWindow(ventaVm)
            {
                Owner = Application.Current.MainWindow
            };

            bool? dialogResult = win.ShowDialog();
            if (ventaVm.FotoActualizada)
            {
                VentaCompletada?.Invoke();
            }

            if (dialogResult == true)
            {
                if (ventaVm.VentaDirectaRealizada)
                {
                    MensajeAlerta = $"Venta directa registrada: {ventaVm.Cantidad}x '{producto.Nombre}' ({ventaVm.Subtotal:C2} MXN).";
                    EsAlertaError = false;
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

        using var tx = await _db.Database.BeginTransactionAsync();
        try
        {
            var ahora = DateTime.Now;
            decimal totalVenta = 0;

            foreach (var item in Carrito)
            {
                var prodDb = await _db.Productos.FirstAsync(p => p.Id == item.Producto.Id);
                prodDb.StockActual -= item.Cantidad;
                prodDb.VendidosTotales += item.Cantidad;

                decimal ganancia = (prodDb.PrecioVenta - prodDb.PrecioCosto) * item.Cantidad;
                totalVenta += prodDb.PrecioVenta * item.Cantidad;

                _db.MovimientosVenta.Add(new MovimientoVenta
                {
                    ProductoId = prodDb.Id,
                    CantidadVendida = item.Cantidad,
                    PrecioUnitario = prodDb.PrecioVenta,
                    Ganancia = ganancia,
                    FechaHora = ahora
                });
            }

            await _db.SaveChangesAsync();
            await tx.CommitAsync();

            Carrito.Clear();
            RecalcularTotales();
            PagoRecibidoCarrito = 0;
            MensajeAlerta = $"Venta registrada por {totalVenta:C2} MXN. Inventario actualizado.";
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
        RecalcularTotales();
        PagoRecibidoCarrito = 0;
    }

    private void RecalcularTotales()
    {
        TotalCarrito = Carrito.Sum(c => c.Subtotal);
        TotalUnidadesCarrito = Carrito.Sum(c => c.Cantidad);
        if (PagoRecibidoCarrito < TotalCarrito)
            PagoRecibidoCarrito = TotalCarrito;
    }
}
