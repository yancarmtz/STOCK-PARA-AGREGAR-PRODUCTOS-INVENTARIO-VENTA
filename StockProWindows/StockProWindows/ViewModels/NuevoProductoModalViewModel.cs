using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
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
    private bool buscando;

    [ObservableProperty]
    private string mensajeNoExiste = string.Empty;

    [ObservableProperty]
    private string mensajeBusqueda =
        "Elige 'Agregar Manual' o presiona 'Buscar en Internet' para verificar datos.";

    [ObservableProperty]
    private bool hayResultadoInternetPendiente;

    [ObservableProperty]
    private string resultadoInternetFuente = string.Empty;

    [ObservableProperty]
    private string resultadoInternetNombre = string.Empty;

    [ObservableProperty]
    private string resultadoInternetCategoria = string.Empty;

    [ObservableProperty]
    private string? resultadoInternetFoto;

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
        MensajeBusqueda =
            "Elige 'Agregar de forma manual' o presiona 'Buscar en internet' para confirmar si coincide.";
        HayResultadoInternetPendiente = false;
        ResultadoInternetNombre = string.Empty;
        ResultadoInternetCategoria = string.Empty;
        ResultadoInternetFuente = string.Empty;
        ResultadoInternetFoto = null;
    }

    [RelayCommand]
    public void ElegirModoManual()
    {
        HayResultadoInternetPendiente = false;
        MensajeBusqueda = "Modo manual activo. Captura o modifica libremente todos los campos abajo.";
    }

    [RelayCommand]
    public async Task BuscarEnInternetAsync()
    {
        if (string.IsNullOrWhiteSpace(CodigoBarras))
        {
            MensajeBusqueda = "Ingresa un código de barras válido para buscar.";
            return;
        }

        Buscando = true;
        HayResultadoInternetPendiente = false;
        MensajeBusqueda = $"Buscando código '{CodigoBarras.Trim()}' en UPCitemdb y OpenFoodFacts...";
        try
        {
            var res = await _lookupService.BuscarProductoAsync(CodigoBarras.Trim());
            if (res.Encontrado)
            {
                ResultadoInternetFuente = res.Fuente;
                ResultadoInternetNombre = res.Nombre;
                ResultadoInternetCategoria = CatalogoCategorias.MapearDesdeInternet(res.Categoria);
                ResultadoInternetFoto = res.RutaImagenLocal;
                HayResultadoInternetPendiente = true;
                MensajeBusqueda =
                    $"Coincidencia encontrada en {res.Fuente}. Confirma si es el producto correcto para cargarlo (podrás editar todos los campos).";
            }
            else
            {
                MensajeBusqueda =
                    $"No se encontró '{CodigoBarras.Trim()}' en internet. Agrégalo de forma manual abajo.";
            }
        }
        finally
        {
            Buscando = false;
        }
    }

    [RelayCommand]
    public void ConfirmarDatosInternet()
    {
        if (!HayResultadoInternetPendiente)
            return;

        Nombre = ResultadoInternetNombre;
        Categoria = ResultadoInternetCategoria;
        if (!string.IsNullOrWhiteSpace(ResultadoInternetFoto))
            RutaFoto = ResultadoInternetFoto;

        HayResultadoInternetPendiente = false;
        MensajeBusqueda =
            "Datos cargados desde internet. Puedes editar nombre, categoría, precios, stock o foto antes de guardar.";
    }

    [RelayCommand]
    public void DescartarDatosInternet()
    {
        HayResultadoInternetPendiente = false;
        MensajeBusqueda = "Resultado descartado. Ingresa o modifica los datos manualmente.";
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
        if (string.IsNullOrWhiteSpace(CodigoBarras) || string.IsNullOrWhiteSpace(Nombre))
        {
            MensajeBusqueda = "El código de barras y el nombre son obligatorios.";
            return;
        }

        int minVal = Math.Max(0, StockMinimo);
        int maxVal = Math.Max(minVal, StockMaximo);

        var nuevo = new Producto
        {
            CodigoBarras = CodigoBarras.Trim(),
            Nombre = Nombre.Trim(),
            Categoria = string.IsNullOrWhiteSpace(Categoria) ? "Abarrotes y General" : Categoria.Trim(),
            PrecioCosto = Math.Max(0m, PrecioCosto),
            PrecioVenta = Math.Max(0m, PrecioVenta),
            StockActual = Math.Max(0, StockInicial),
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
