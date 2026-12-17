using System.Collections.ObjectModel;
using System.Globalization;
using System.Windows;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Microsoft.EntityFrameworkCore;
using StockProWindows.Data;
using StockProWindows.Models;
using Wpf.Ui.Controls;

namespace StockProWindows.ViewModels;

public partial class CompraDraftItem : ObservableObject
{
    public int ProductoId { get; init; }
    public string CodigoBarras { get; init; } = string.Empty;
    public string ProductoNombre { get; init; } = string.Empty;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(Subtotal))]
    private int cantidad;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(Subtotal))]
    private decimal costoUnitario;

    public decimal Subtotal => Cantidad * CostoUnitario;
}

public partial class ComprasViewModel : ObservableObject
{
    private readonly AppDbContext _db;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(EsTabProveedores))]
    [NotifyPropertyChangedFor(nameof(EsTabHistorial))]
    [NotifyPropertyChangedFor(nameof(EsTabNueva))]
    [NotifyPropertyChangedFor(nameof(TabProveedoresAppearance))]
    [NotifyPropertyChangedFor(nameof(TabHistorialAppearance))]
    [NotifyPropertyChangedFor(nameof(TabNuevaAppearance))]
    private string tabActiva = "Proveedores";

    public bool EsTabProveedores => TabActiva == "Proveedores";
    public bool EsTabHistorial => TabActiva == "Historial";
    public bool EsTabNueva => TabActiva == "Nueva";
    public ControlAppearance TabProveedoresAppearance => EsTabProveedores ? ControlAppearance.Primary : ControlAppearance.Secondary;
    public ControlAppearance TabHistorialAppearance => EsTabHistorial ? ControlAppearance.Primary : ControlAppearance.Secondary;
    public ControlAppearance TabNuevaAppearance => EsTabNueva ? ControlAppearance.Primary : ControlAppearance.Secondary;

    // Proveedores CRUD
    [ObservableProperty]
    private int proveedorEditandoId;

    [ObservableProperty]
    private string nombreComercial = string.Empty;

    [ObservableProperty]
    private string razonSocial = string.Empty;

    [ObservableProperty]
    private string rfc = string.Empty;

    [ObservableProperty]
    private string telefono = string.Empty;

    [ObservableProperty]
    private string correo = string.Empty;

    [ObservableProperty]
    private string direccion = string.Empty;

    // Nueva Compra
    [ObservableProperty]
    private Proveedor? proveedorSeleccionadoCompra;

    [ObservableProperty]
    private Producto? productoSeleccionadoCompra;

    partial void OnProductoSeleccionadoCompraChanged(Producto? value)
    {
        if (value is not null)
        {
            CostoCompraTexto = value.PrecioCosto.ToString("0.##", CultureInfo.InvariantCulture);
        }
    }

    [ObservableProperty]
    private int cantidadCompra = 10;

    [ObservableProperty]
    private string costoCompraTexto = "0";

    [ObservableProperty]
    private decimal totalOrdenCompra;

    [ObservableProperty]
    private string mensajeEstado = string.Empty;

    [ObservableProperty]
    private bool esErrorEstado;

    public ObservableCollection<Proveedor> Proveedores { get; } = [];
    public ObservableCollection<Compra> Compras { get; } = [];
    public ObservableCollection<Producto> ProductosDisponibles { get; } = [];
    public ObservableCollection<CompraDraftItem> ItemsOrdenCompra { get; } = [];

    public event Func<Task>? CompraRegistrada;

    public ComprasViewModel(AppDbContext db)
    {
        _db = db;
    }

    [RelayCommand]
    public async Task CambiarTabAsync(string tab)
    {
        TabActiva = tab switch
        {
            "Historial" => "Historial",
            "Nueva" => "Nueva",
            _ => "Proveedores"
        };
        await CargarDatosAsync();
    }

    public async Task CargarDatosAsync()
    {
        try
        {
            var provs = await _db.Proveedores
                .OrderBy(p => p.NombreComercial)
                .AsNoTracking()
                .ToListAsync();

            int? prevProvId = ProveedorSeleccionadoCompra?.Id;
            Proveedores.Clear();
            foreach (var p in provs)
                Proveedores.Add(p);

            ProveedorSeleccionadoCompra = prevProvId.HasValue
                ? Proveedores.FirstOrDefault(p => p.Id == prevProvId.Value) ?? Proveedores.FirstOrDefault()
                : Proveedores.FirstOrDefault();

            var comprasDb = await _db.Compras
                .OrderByDescending(c => c.FechaHora)
                .ThenByDescending(c => c.Id)
                .AsNoTracking()
                .Take(100)
                .ToListAsync();

            Compras.Clear();
            foreach (var c in comprasDb)
                Compras.Add(c);

            var prods = (await _db.Productos.AsNoTracking().ToListAsync())
                .OrderBy(p => p.Nombre, StringComparer.CurrentCultureIgnoreCase)
                .ToList();

            int? prevProdId = ProductoSeleccionadoCompra?.Id;
            ProductosDisponibles.Clear();
            foreach (var p in prods)
                ProductosDisponibles.Add(p);

            ProductoSeleccionadoCompra = prevProdId.HasValue
                ? ProductosDisponibles.FirstOrDefault(p => p.Id == prevProdId.Value) ?? ProductosDisponibles.FirstOrDefault()
                : ProductosDisponibles.FirstOrDefault();
        }
        catch
        {
            // Tabla pendiente de inicialización
        }
    }

    [RelayCommand]
    public async Task GuardarProveedorAsync()
    {
        if (string.IsNullOrWhiteSpace(NombreComercial))
        {
            MensajeEstado = "El nombre comercial del proveedor es obligatorio.";
            EsErrorEstado = true;
            return;
        }

        if (ProveedorEditandoId == 0)
        {
            _db.Proveedores.Add(new Proveedor
            {
                NombreComercial = NombreComercial.Trim(),
                RazonSocial = RazonSocial.Trim(),
                Rfc = Rfc.Trim().ToUpperInvariant(),
                Telefono = Telefono.Trim(),
                Correo = Correo.Trim(),
                Direccion = Direccion.Trim(),
                Activo = true
            });
            MensajeEstado = $"Proveedor '{NombreComercial.Trim()}' registrado.";
        }
        else
        {
            var existing = await _db.Proveedores.FirstOrDefaultAsync(p => p.Id == ProveedorEditandoId);
            if (existing is not null)
            {
                existing.NombreComercial = NombreComercial.Trim();
                existing.RazonSocial = RazonSocial.Trim();
                existing.Rfc = Rfc.Trim().ToUpperInvariant();
                existing.Telefono = Telefono.Trim();
                existing.Correo = Correo.Trim();
                existing.Direccion = Direccion.Trim();
                MensajeEstado = $"Proveedor '{existing.NombreComercial}' actualizado.";
            }
        }

        await _db.SaveChangesAsync();
        EsErrorEstado = false;
        LimpiarFormularioProveedor();
        await CargarDatosAsync();
    }

    [RelayCommand]
    public void EditarProveedor(Proveedor? prov)
    {
        if (prov is null) return;
        TabActiva = "Proveedores";
        ProveedorEditandoId = prov.Id;
        NombreComercial = prov.NombreComercial;
        RazonSocial = prov.RazonSocial;
        Rfc = prov.Rfc;
        Telefono = prov.Telefono;
        Correo = prov.Correo;
        Direccion = prov.Direccion;
        MensajeEstado = $"Editando proveedor: {prov.NombreComercial}";
        EsErrorEstado = false;
    }

    [RelayCommand]
    public async Task EliminarProveedorAsync(Proveedor? prov)
    {
        if (prov is null) return;
        var res = global::System.Windows.MessageBox.Show(
            $"¿Eliminar al proveedor '{prov.NombreComercial}'?",
            "Confirmar eliminación",
            global::System.Windows.MessageBoxButton.YesNo,
            global::System.Windows.MessageBoxImage.Warning);
        if (res != global::System.Windows.MessageBoxResult.Yes) return;

        var entity = await _db.Proveedores.FirstOrDefaultAsync(p => p.Id == prov.Id);
        if (entity is not null)
        {
            _db.Proveedores.Remove(entity);
            await _db.SaveChangesAsync();
            if (ProveedorEditandoId == prov.Id) LimpiarFormularioProveedor();
            MensajeEstado = "Proveedor eliminado.";
            EsErrorEstado = false;
            await CargarDatosAsync();
        }
    }

    [RelayCommand]
    public void LimpiarFormularioProveedor()
    {
        ProveedorEditandoId = 0;
        NombreComercial = string.Empty;
        RazonSocial = string.Empty;
        Rfc = string.Empty;
        Telefono = string.Empty;
        Correo = string.Empty;
        Direccion = string.Empty;
    }

    [RelayCommand]
    public void AgregarItemCompra()
    {
        if (ProductoSeleccionadoCompra is null)
        {
            MensajeEstado = "Selecciona un producto del catálogo (o regístralo primero en Productos e inventario).";
            EsErrorEstado = true;
            return;
        }

        if (CantidadCompra <= 0)
        {
            MensajeEstado = "La cantidad de compra debe ser mayor a 0.";
            EsErrorEstado = true;
            return;
        }

        string clean = CostoCompraTexto.Replace("$", "").Replace(",", "").Trim();
        if (!decimal.TryParse(clean, NumberStyles.Any, CultureInfo.InvariantCulture, out decimal costo) || costo < 0m)
        {
            costo = ProductoSeleccionadoCompra.PrecioCosto;
        }

        var existing = ItemsOrdenCompra.FirstOrDefault(i => i.ProductoId == ProductoSeleccionadoCompra.Id);
        if (existing is not null)
        {
            existing.Cantidad += CantidadCompra;
            existing.CostoUnitario = costo;
        }
        else
        {
            ItemsOrdenCompra.Add(new CompraDraftItem
            {
                ProductoId = ProductoSeleccionadoCompra.Id,
                CodigoBarras = ProductoSeleccionadoCompra.CodigoBarras,
                ProductoNombre = ProductoSeleccionadoCompra.Nombre,
                Cantidad = CantidadCompra,
                CostoUnitario = costo
            });
        }

        TotalOrdenCompra = ItemsOrdenCompra.Sum(i => i.Subtotal);
        EsErrorEstado = false;
        MensajeEstado = $"Agregado a la orden: {CantidadCompra}× {ProductoSeleccionadoCompra.Nombre}.";
    }

    [RelayCommand]
    public void QuitarItemCompra(CompraDraftItem? item)
    {
        if (item is null) return;
        ItemsOrdenCompra.Remove(item);
        TotalOrdenCompra = ItemsOrdenCompra.Sum(i => i.Subtotal);
    }

    [RelayCommand]
    public async Task ConfirmarCompraAsync()
    {
        if (ItemsOrdenCompra.Count == 0)
        {
            MensajeEstado = "Agrega al menos un producto a la orden de compra.";
            EsErrorEstado = true;
            return;
        }

        using var tx = await _db.Database.BeginTransactionAsync();
        try
        {
            int maxId = await _db.Compras.Select(c => (int?)c.Id).MaxAsync() ?? 0;
            string folio = $"OC-{1000 + maxId + 1}";
            decimal total = ItemsOrdenCompra.Sum(i => i.Subtotal);
            string provNombre = ProveedorSeleccionadoCompra?.NombreComercial ?? "Proveedor General";
            int provId = ProveedorSeleccionadoCompra?.Id ?? 0;

            var compra = new Compra
            {
                Folio = folio,
                FechaHora = DateTime.Now,
                ProveedorId = provId,
                ProveedorNombre = provNombre,
                Total = total,
                Estado = "Recibida"
            };

            foreach (var item in ItemsOrdenCompra)
            {
                compra.Items.Add(new CompraItem
                {
                    ProductoId = item.ProductoId,
                    ProductoNombre = item.ProductoNombre,
                    Cantidad = item.Cantidad,
                    CostoUnitario = item.CostoUnitario
                });

                var prodDb = await _db.Productos.FirstOrDefaultAsync(p => p.Id == item.ProductoId);
                if (prodDb is not null)
                {
                    prodDb.StockActual += item.Cantidad;
                    if (item.CostoUnitario > 0m)
                        prodDb.PrecioCosto = item.CostoUnitario;

                    _db.MovimientosStock.Add(new MovimientoStock
                    {
                        ProductoId = prodDb.Id,
                        ProductoNombre = prodDb.Nombre,
                        FechaHora = DateTime.Now,
                        Tipo = "Entrada",
                        Cantidad = item.Cantidad,
                        Motivo = $"Compra {folio} ({provNombre})",
                        Usuario = "Administrador"
                    });
                }
            }

            _db.Compras.Add(compra);
            await _db.SaveChangesAsync();
            await tx.CommitAsync();

            ItemsOrdenCompra.Clear();
            TotalOrdenCompra = 0m;
            TabActiva = "Historial";
            MensajeEstado = $"Compra {folio} recibida por {total:C2} MXN. Existencias actualizadas en inventario y Kardex.";
            EsErrorEstado = false;

            await CargarDatosAsync();
            if (CompraRegistrada is not null)
                await CompraRegistrada.Invoke();
        }
        catch (Exception ex)
        {
            await tx.RollbackAsync();
            MensajeEstado = $"Error al guardar la compra: {ex.Message}";
            EsErrorEstado = true;
        }
    }
}
