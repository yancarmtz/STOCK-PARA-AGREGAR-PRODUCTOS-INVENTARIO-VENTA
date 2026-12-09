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
    public async Task CargarDatosAsync()
    {
        _todosProductos = (await _db.Productos
            .AsNoTracking()
            .ToListAsync())
            .OrderBy(p => p.Nombre, StringComparer.CurrentCultureIgnoreCase)
            .ToList();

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
