using System.Collections.ObjectModel;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Microsoft.EntityFrameworkCore;
using StockProWindows.Data;
using StockProWindows.Models;

namespace StockProWindows.ViewModels;

public partial class DashboardViewModel : ObservableObject
{
    private readonly AppDbContext _db;
    private List<Producto> _todosProductos = [];
    public IReadOnlyList<Producto> TodosProductos => _todosProductos;

    [ObservableProperty]
    private decimal valorTotalInventario;

    [ObservableProperty]
    private decimal ventasDelDia;

    [ObservableProperty]
    private decimal gananciaDelDia;

    [ObservableProperty]
    private int unidadesVendidasHoy;

    [ObservableProperty]
    private decimal ventasDelMes;

    [ObservableProperty]
    private decimal gananciaDelMes;

    [ObservableProperty]
    private int unidadesVendidasMes;

    [ObservableProperty]
    private decimal ventasTotales;

    [ObservableProperty]
    private decimal gananciaNeta;

    [ObservableProperty]
    private int productosStockBajo;

    [ObservableProperty]
    private bool catalogoVacio;

    [ObservableProperty]
    private string textoBusqueda = string.Empty;

    [ObservableProperty]
    private string categoriaSeleccionada = "Todas";

    [ObservableProperty]
    private bool soloStockBajo;

    [ObservableProperty]
    private int productoMarcadoId;

    public ObservableCollection<string> Categorias { get; } = ["Todas"];
    public ObservableCollection<Producto> ProductosFiltrados { get; } = [];
    public ObservableCollection<MovimientoVenta> MovimientosRecientes { get; } = [];

    public event Func<Producto, Task>? ProductoSeleccionadoParaInventario;
    public event Func<Task>? CatalogoEjemploCargado;

    public DashboardViewModel(AppDbContext db)
    {
        _db = db;
    }

    public async Task SeleccionarProductoParaInventarioAsync(Producto? prod)
    {
        if (prod is null) return;
        ProductoMarcadoId = prod.Id;
        await Task.Delay(220);
        ProductoMarcadoId = 0;
        if (ProductoSeleccionadoParaInventario is not null)
            await ProductoSeleccionadoParaInventario.Invoke(prod);
    }

    partial void OnTextoBusquedaChanged(string value) => AplicarFiltros();
    partial void OnCategoriaSeleccionadaChanged(string value) => AplicarFiltros();
    partial void OnSoloStockBajoChanged(bool value) => AplicarFiltros();

    [RelayCommand]
    public async Task CargarCatalogoEjemploAsync()
    {
        if (await _db.Productos.AnyAsync())
            return;

        var ejemplos = new List<Producto>
        {
            new() { CodigoBarras = "7501001100011", Nombre = "Vaso Térmico Unicel #8 (25 pzas)", Categoria = "Vasos Térmicos y Café", PrecioCosto = 16.50m, PrecioVenta = 28.00m, StockActual = 34, StockMinimo = 8, StockMaximo = 80, VendidosTotales = 0 },
            new() { CodigoBarras = "7501001100028", Nombre = "Plato Pastelero Plástico #7 (50 pzas)", Categoria = "Platos Desechables", PrecioCosto = 28.00m, PrecioVenta = 48.00m, StockActual = 20, StockMinimo = 6, StockMaximo = 60, VendidosTotales = 0 },
            new() { CodigoBarras = "7501001100035", Nombre = "Contenedor Bisagra 8x8 Unicel (100 pzas)", Categoria = "Contenedores Bisagra (Unicel / Plástico)", PrecioCosto = 68.00m, PrecioVenta = 105.00m, StockActual = 15, StockMinimo = 5, StockMaximo = 40, VendidosTotales = 0 },
            new() { CodigoBarras = "7501001100042", Nombre = "Salsero 2 oz Transparente c/Tapa (100 pzas)", Categoria = "Salseros y Aderezos", PrecioCosto = 32.00m, PrecioVenta = 56.00m, StockActual = 4, StockMinimo = 6, StockMaximo = 50, VendidosTotales = 0 },
            new() { CodigoBarras = "7501001100059", Nombre = "Papel Encerado Antigrasa 30x30 cm (100 hojas)", Categoria = "Papel Encerado y Antigrasa", PrecioCosto = 44.00m, PrecioVenta = 75.00m, StockActual = 18, StockMinimo = 5, StockMaximo = 45, VendidosTotales = 0 },
            new() { CodigoBarras = "7501001100066", Nombre = "Mantel Plástico Fiesta 1.37 x 2.74 m", Categoria = "Manteles y Cubremanteles", PrecioCosto = 21.00m, PrecioVenta = 39.00m, StockActual = 25, StockMinimo = 6, StockMaximo = 60, VendidosTotales = 0 },
            new() { CodigoBarras = "7501001100073", Nombre = "Bolsa Camiseta Mediana 25x50 cm (1 kg)", Categoria = "Bolsas Camiseta y en Rollo", PrecioCosto = 38.00m, PrecioVenta = 62.00m, StockActual = 3, StockMinimo = 5, StockMaximo = 40, VendidosTotales = 0 },
            new() { CodigoBarras = "7501001100080", Nombre = "Servilleta Taquera Económica (500 pzas)", Categoria = "Servilletas Taqueras y Económicas", PrecioCosto = 19.50m, PrecioVenta = 34.00m, StockActual = 28, StockMinimo = 8, StockMaximo = 70, VendidosTotales = 0 }
        };

        _db.Productos.AddRange(ejemplos);
        await _db.SaveChangesAsync();
        await CargarDatosAsync();
        if (CatalogoEjemploCargado is not null)
            await CatalogoEjemploCargado.Invoke();
    }

    [RelayCommand]
    public async Task CargarDatosAsync()
    {
        _todosProductos = (await _db.Productos
            .AsNoTracking()
            .ToListAsync())
            .OrderBy(p => p.Nombre, StringComparer.CurrentCultureIgnoreCase)
            .ToList();

        CatalogoVacio = _todosProductos.Count == 0;

        var movimientos = await _db.MovimientosVenta
            .Include(m => m.Producto)
            .OrderByDescending(m => m.FechaHora)
            .AsNoTracking()
            .ToListAsync();

        var hoy = DateTime.Today;
        var inicioMes = new DateTime(hoy.Year, hoy.Month, 1);

        var movsHoy = movimientos.Where(m => m.FechaHora.Date == hoy).ToList();
        var movsMes = movimientos.Where(m => m.FechaHora >= inicioMes).ToList();

        ValorTotalInventario = _todosProductos.Sum(p => p.StockActual * p.PrecioCosto);

        VentasDelDia = movsHoy.Sum(m => m.CantidadVendida * m.PrecioUnitario);
        GananciaDelDia = movsHoy.Sum(m => m.Ganancia);
        UnidadesVendidasHoy = movsHoy.Sum(m => m.CantidadVendida);

        VentasDelMes = movsMes.Sum(m => m.CantidadVendida * m.PrecioUnitario);
        GananciaDelMes = movsMes.Sum(m => m.Ganancia);
        UnidadesVendidasMes = movsMes.Sum(m => m.CantidadVendida);

        VentasTotales = movimientos.Sum(m => m.CantidadVendida * m.PrecioUnitario);
        GananciaNeta = movimientos.Sum(m => m.Ganancia);
        ProductosStockBajo = _todosProductos.Count(p => p.StockActual <= p.StockMinimo);

        MovimientosRecientes.Clear();
        foreach (var mov in movimientos.Take(40))
            MovimientosRecientes.Add(mov);

        var cats = CatalogoCategorias.Todas
            .Concat(_todosProductos.Select(p => p.Categoria))
            .Where(c => !string.IsNullOrWhiteSpace(c))
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .OrderBy(c => c)
            .ToList();

        string prevCat = CategoriaSeleccionada;
        Categorias.Clear();
        Categorias.Add("Todas");
        foreach (var cat in cats)
            Categorias.Add(cat);

        CategoriaSeleccionada = Categorias.Contains(prevCat) ? prevCat : "Todas";
        AplicarFiltros();
    }

    private void AplicarFiltros()
    {
        IEnumerable<Producto> query = _todosProductos;

        if (!string.IsNullOrWhiteSpace(TextoBusqueda))
        {
            string q = TextoBusqueda.Trim();
            query = query.Where(p =>
                p.Nombre.Contains(q, StringComparison.OrdinalIgnoreCase) ||
                p.CodigoBarras.Contains(q, StringComparison.OrdinalIgnoreCase));
        }

        if (!string.IsNullOrWhiteSpace(CategoriaSeleccionada) && CategoriaSeleccionada != "Todas")
        {
            query = query.Where(p => p.Categoria.Equals(CategoriaSeleccionada, StringComparison.OrdinalIgnoreCase));
        }

        if (SoloStockBajo)
        {
            query = query.Where(p => p.StockActual <= p.StockMinimo);
        }

        ProductosFiltrados.Clear();
        foreach (var prod in query)
            ProductosFiltrados.Add(prod);
    }
}
