using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Microsoft.EntityFrameworkCore;
using Microsoft.Win32;
using StockProWindows.Data;
using StockProWindows.Models;
using StockProWindows.Services;

namespace StockProWindows.ViewModels;

public partial class NuevoProductoModalViewModel : ObservableObject
{
    private readonly AppDbContext _db;
    private readonly IBarcodeLookupService _lookupService;

    [ObservableProperty]
    private string codigoBarras = string.Empty;

    [ObservableProperty]
    private string nombre = string.Empty;

    [ObservableProperty]
    private string categoria = CatalogoCategorias.Todas[0];

    public IReadOnlyList<string> CategoriasDisponibles => CatalogoCategorias.Todas;

    [ObservableProperty]
    private decimal precioCosto;

    [ObservableProperty]
    private decimal precioVenta;

    [ObservableProperty]
    private int stockInicial = 10;

    [ObservableProperty]
    private int stockMinimo = 5;

    [ObservableProperty]
    private int stockMaximo = 50;

    [ObservableProperty]
    private string? rutaFoto;

    [ObservableProperty]
    private string mensajeNoExiste = string.Empty;

    [ObservableProperty]
    private string mensajeBusqueda = string.Empty;

    public Producto? ProductoGuardado { get; private set; }
    public event Action<bool>? CerrarSolicitado;

    public NuevoProductoModalViewModel(AppDbContext db, IBarcodeLookupService lookupService)
    {
        _db = db;
        _lookupService = lookupService;
    }

    public void InicializarConCodigo(string codigo)
    {
        string clean = (codigo ?? string.Empty).Trim();
        CodigoBarras = clean;
        MensajeNoExiste = $"El producto con código '{clean}' no existe en la base de datos.";
        MensajeBusqueda = string.Empty;
    }

    [RelayCommand]
    public async Task SeleccionarFotoAsync()
    {
        var dlg = new OpenFileDialog
        {
            Filter = "Imágenes (*.jpg;*.jpeg;*.png;*.webp)|*.jpg;*.jpeg;*.png;*.webp"
        };
        if (dlg.ShowDialog() == true)
        {
            RutaFoto = await _lookupService.CopiarImagenLocalAsync(dlg.FileName, CodigoBarras);
        }
    }

    [RelayCommand]
    public void QuitarFoto() => RutaFoto = null;

    [RelayCommand]
    public async Task GuardarAsync()
    {
        string cleanCode = (CodigoBarras ?? string.Empty).Trim();
        if (string.IsNullOrWhiteSpace(cleanCode) || string.IsNullOrWhiteSpace(Nombre))
        {
            MensajeBusqueda = "El código de barras y el nombre son obligatorios.";
            return;
        }

        if (PrecioCosto < 0m || PrecioVenta < 0m || StockInicial < 0 || StockMinimo < 0 || StockMaximo < 0)
        {
            MensajeBusqueda = "Los precios y existencias no pueden ser negativos.";
            return;
        }

        bool existe = await _db.Productos.AsNoTracking()
            .AnyAsync(p => p.CodigoBarras == cleanCode);
        if (existe)
        {
            MensajeBusqueda = $"Ya existe un producto registrado con el código '{cleanCode}'.";
            return;
        }

        int minVal = Math.Max(0, StockMinimo);
        int maxVal = Math.Max(minVal, StockMaximo);

        var nuevo = new Producto
        {
            CodigoBarras = cleanCode,
            Nombre = Nombre.Trim(),
            Categoria = string.IsNullOrWhiteSpace(Categoria) ? "Abarrotes y General" : Categoria.Trim(),
            PrecioCosto = PrecioCosto,
            PrecioVenta = PrecioVenta,
            StockActual = StockInicial,
            StockMinimo = minVal,
            StockMaximo = maxVal,
            VendidosTotales = 0,
            RutaFoto = RutaFoto
        };

        _db.Productos.Add(nuevo);
        await _db.SaveChangesAsync();

        ProductoGuardado = nuevo;
        CerrarSolicitado?.Invoke(true);
    }

    [RelayCommand]
    public void Cancelar() => CerrarSolicitado?.Invoke(false);
}
