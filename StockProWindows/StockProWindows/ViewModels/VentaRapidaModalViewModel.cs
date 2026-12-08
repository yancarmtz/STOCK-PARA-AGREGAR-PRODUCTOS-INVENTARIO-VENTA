using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Microsoft.Win32;
using StockProWindows.Data;
using StockProWindows.Models;
using StockProWindows.Services;

namespace StockProWindows.ViewModels;

public partial class VentaRapidaModalViewModel : ObservableObject
{
    private readonly AppDbContext _db;
    private readonly IBarcodeLookupService _lookupService;

    [ObservableProperty]
    private Producto producto = new();

    [ObservableProperty]
    private string? rutaFotoProducto;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(Subtotal))]
    [NotifyPropertyChangedFor(nameof(GananciaEstimada))]
    [NotifyPropertyChangedFor(nameof(StockRestante))]
    [NotifyPropertyChangedFor(nameof(StockRestanteBajo))]
    [NotifyPropertyChangedFor(nameof(Cambio))]
    private int cantidad = 1;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(Cambio))]
    private decimal pagoRecibido;

    [ObservableProperty]
    private string mensajeError = string.Empty;

    public decimal Subtotal => Cantidad * Producto.PrecioVenta;
    public decimal GananciaEstimada => Cantidad * (Producto.PrecioVenta - Producto.PrecioCosto);
    public int StockRestante => Math.Max(0, Producto.StockActual - Cantidad);
    public bool StockRestanteBajo => StockRestante <= Producto.StockMinimo;
    public decimal Cambio => PagoRecibido > Subtotal ? PagoRecibido - Subtotal : 0m;

    public bool VentaDirectaRealizada { get; private set; }
    public bool AgregarAlCarritoSolicitado { get; private set; }
    public bool Reabastecido { get; private set; }
    public bool FotoActualizada { get; private set; }

    public event Action<bool>? CerrarSolicitado;

    public VentaRapidaModalViewModel(AppDbContext db, IBarcodeLookupService lookupService)
    {
        _db = db;
        _lookupService = lookupService;
    }

    public void CargarProducto(Producto prod)
    {
        Producto = prod;
        RutaFotoProducto = prod.RutaFoto;
        Cantidad = prod.StockActual > 0 ? 1 : 0;
        PagoRecibido = prod.StockActual > 0 ? prod.PrecioVenta : 0m;
        MensajeError = prod.StockActual <= 0
            ? "Sin existencias en inventario. Puedes reabastecer stock desde esta ventana."
            : string.Empty;
    }

    [RelayCommand]
    public async Task SeleccionarFotoProductoAsync()
    {
        var dlg = new OpenFileDialog
        {
            Title = $"Agregar o cambiar foto para {Producto.Nombre}",
            Filter = "Imágenes (*.jpg;*.jpeg;*.png;*.webp)|*.jpg;*.jpeg;*.png;*.webp"
        };

        if (dlg.ShowDialog() != true)
            return;

        string? rutaLocal = await _lookupService.CopiarImagenLocalAsync(dlg.FileName, Producto.CodigoBarras);
        if (string.IsNullOrWhiteSpace(rutaLocal))
            return;

        var prodDb = await _db.Productos.FindAsync(Producto.Id);
        if (prodDb is not null)
        {
            prodDb.RutaFoto = rutaLocal;
            await _db.SaveChangesAsync();
        }

        Producto.RutaFoto = rutaLocal;
        RutaFotoProducto = rutaLocal;
        FotoActualizada = true;
    }

    [RelayCommand]
    public void AumentarCantidad(object? deltaObj)
    {
        int delta = 1;
        if (deltaObj is int i) delta = i;
        else if (deltaObj is string s && int.TryParse(s, out int parsed)) delta = parsed;

        int nueva = Cantidad + delta;
        if (nueva > Producto.StockActual)
        {
            MensajeError = $"Stock insuficiente. Máximo disponible: {Producto.StockActual}.";
            return;
        }
        MensajeError = string.Empty;
        Cantidad = nueva;
        PagoRecibido = Subtotal;
    }

    [RelayCommand]
    public void DisminuirCantidad()
    {
        if (Cantidad <= 1) return;
        MensajeError = string.Empty;
        Cantidad -= 1;
        PagoRecibido = Subtotal;
    }

    [RelayCommand]
    public async Task CobrarVentaDirectaAsync()
    {
        if (Cantidad <= 0)
        {
            MensajeError = "La cantidad debe ser mayor a 0.";
            return;
        }

        var prodDb = await _db.Productos.FindAsync(Producto.Id);
        if (prodDb is null || Cantidad > prodDb.StockActual)
        {
            MensajeError = $"Stock insuficiente. Disponible real: {prodDb?.StockActual ?? 0}.";
            return;
        }

        prodDb.StockActual -= Cantidad;
        prodDb.VendidosTotales += Cantidad;

        decimal ganancia = (prodDb.PrecioVenta - prodDb.PrecioCosto) * Cantidad;
        _db.MovimientosVenta.Add(new MovimientoVenta
        {
            ProductoId = prodDb.Id,
            CantidadVendida = Cantidad,
            PrecioUnitario = prodDb.PrecioVenta,
            Ganancia = ganancia,
            FechaHora = DateTime.Now
        });

        await _db.SaveChangesAsync();
        BarcodeScannerService.ReproducirBeepConfirmacion();
        VentaDirectaRealizada = true;
        CerrarSolicitado?.Invoke(true);
    }

    [RelayCommand]
    public void EnviarACarritoPos()
    {
        if (Cantidad <= 0 || Cantidad > Producto.StockActual)
        {
            MensajeError = $"No puedes agregar más de {Producto.StockActual} unidades disponibles.";
            return;
        }
        AgregarAlCarritoSolicitado = true;
        CerrarSolicitado?.Invoke(true);
    }

    [RelayCommand]
    public async Task ReabastecerStockAsync()
    {
        int sumar = Cantidad > 0 ? Cantidad : 1;
        var prodDb = await _db.Productos.FindAsync(Producto.Id);
        if (prodDb is null) return;

        prodDb.StockActual += sumar;
        await _db.SaveChangesAsync();
        Reabastecido = true;
        CerrarSolicitado?.Invoke(true);
    }

    [RelayCommand]
    public void Cancelar() => CerrarSolicitado?.Invoke(false);
}
