using System.Collections.ObjectModel;
using System.Windows;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Microsoft.EntityFrameworkCore;
using Microsoft.Win32;
using StockProWindows.Data;
using StockProWindows.Models;
using StockProWindows.Services;
using Wpf.Ui.Controls;

namespace StockProWindows.ViewModels;

public partial class InventarioFisicoFilaViewModel : ObservableObject
{
    public int ProductoId { get; init; }
    public string CodigoBarras { get; init; } = string.Empty;
    public string Nombre { get; init; } = string.Empty;
    public string Categoria { get; init; } = string.Empty;
    public int StockSistema { get; init; }

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(Diferencia))]
    [NotifyPropertyChangedFor(nameof(DiferenciaTexto))]
    private int conteoFisico;

    public int Diferencia => ConteoFisico - StockSistema;

    public string DiferenciaTexto => Diferencia > 0
        ? $"+{Diferencia} (Sobrante)"
        : Diferencia < 0
            ? $"{Diferencia} (Faltante)"
            : "0 (Exacto)";
}

public partial class InventarioViewModel : ObservableObject
{
    private readonly AppDbContext _db;
    private readonly IBarcodeLookupService _lookupService;
    private readonly IBarcodeScannerService _scannerService;
    private readonly IBluetoothPhotoWatcherService _bluetoothPhotoWatcher;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(EsSubTabCatalogo))]
    [NotifyPropertyChangedFor(nameof(EsSubTabMovimientos))]
    [NotifyPropertyChangedFor(nameof(EsSubTabFisico))]
    [NotifyPropertyChangedFor(nameof(TabCatalogoAppearance))]
    [NotifyPropertyChangedFor(nameof(TabMovimientosAppearance))]
    [NotifyPropertyChangedFor(nameof(TabFisicoAppearance))]
    private string subTabActiva = "Catalogo";

    public bool EsSubTabCatalogo => SubTabActiva == "Catalogo";
    public bool EsSubTabMovimientos => SubTabActiva == "Movimientos";
    public bool EsSubTabFisico => SubTabActiva == "Fisico";
    public ControlAppearance TabCatalogoAppearance => EsSubTabCatalogo ? ControlAppearance.Primary : ControlAppearance.Secondary;
    public ControlAppearance TabMovimientosAppearance => EsSubTabMovimientos ? ControlAppearance.Primary : ControlAppearance.Secondary;
    public ControlAppearance TabFisicoAppearance => EsSubTabFisico ? ControlAppearance.Primary : ControlAppearance.Secondary;

    // Kardex / Movimientos de Stock
    public IReadOnlyList<string> TiposMovimiento { get; } = ["Entrada", "Salida", "Ajuste", "Devolucion", "Traspaso"];

    [ObservableProperty]
    private Producto? kardexProductoSeleccionado;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(EsKardexTraspaso))]
    private string kardexTipo = "Ajuste";

    public bool EsKardexTraspaso => KardexTipo == "Traspaso";

    [ObservableProperty]
    private int kardexCantidad = 1;

    [ObservableProperty]
    private string kardexMotivo = string.Empty;

    [ObservableProperty]
    private string kardexAlmacenOrigen = "Almacén Principal";

    [ObservableProperty]
    private string kardexAlmacenDestino = "Tienda Sucursal";

    [ObservableProperty]
    private string mensajeKardex = string.Empty;

    [ObservableProperty]
    private bool esErrorKardex;

    public ObservableCollection<MovimientoStock> MovimientosKardex { get; } = [];
    public ObservableCollection<Producto> ProductosSelector { get; } = [];

    // Inventario Físico
    private List<InventarioFisicoFilaViewModel> _todasFilasFisicas = [];

    [ObservableProperty]
    private string responsableConteo = "Encargado de Inventarios";

    [ObservableProperty]
    private string filtroFisico = string.Empty;

    partial void OnFiltroFisicoChanged(string value) => FiltrarInventarioFisico();

    [ObservableProperty]
    private string mensajeFisico = string.Empty;

    [ObservableProperty]
    private bool esErrorFisico;

    public ObservableCollection<InventarioFisicoFilaViewModel> FilasInventarioFisico { get; } = [];
    public ObservableCollection<InventarioFisicoSesion> SesionesInventarioFisico { get; } = [];

    [ObservableProperty]
    private int productoIdEditando;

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
    private int stockActual;

    [ObservableProperty]
    private int stockMinimo = 5;

    [ObservableProperty]
    private int stockMaximo = 50;

    [ObservableProperty]
    private string? rutaFoto;

    [ObservableProperty]
    private string mensajeEstado = string.Empty;

    [ObservableProperty]
    private bool esErrorEstado;

    [ObservableProperty]
    private string resumenEscaneres = "Modo HID Plug & Play listo";

    [ObservableProperty]
    private Producto? productoSeleccionado;

    [ObservableProperty]
    private int productoResaltadoId;

    [ObservableProperty]
    private bool mostrarBadgeDuplicado;

    public ObservableCollection<Producto> Productos { get; } = [];

    public event Action<Producto>? ProductoResaltadoSolicitado;
    public event Action? EdicionSolicitada;
    public event Func<Task>? InventarioActualizado;

    public InventarioViewModel(
        AppDbContext db,
        IBarcodeLookupService lookupService,
        IBarcodeScannerService scannerService,
        IBluetoothPhotoWatcherService bluetoothPhotoWatcher)
    {
        _db = db;
        _lookupService = lookupService;
        _scannerService = scannerService;
        _bluetoothPhotoWatcher = bluetoothPhotoWatcher;

        _scannerService.DispositivosActualizados += list =>
        {
            var dispatcher = Application.Current?.Dispatcher;
            if (dispatcher is null || dispatcher.HasShutdownStarted || dispatcher.HasShutdownFinished)
                return;

            void Apply() => ResumenEscaneres = $"{list.Count} dispositivo(s) / receptor(es) detectado(s) en Windows";
            if (dispatcher.CheckAccess())
                Apply();
            else
                dispatcher.BeginInvoke(Apply);
        };
    }

    [RelayCommand]
    public async Task CambiarSubTabAsync(string tab)
    {
        SubTabActiva = tab switch
        {
            "Movimientos" => "Movimientos",
            "Fisico" => "Fisico",
            _ => "Catalogo"
        };

        await CargarProductosAsync();
        if (SubTabActiva == "Movimientos")
            await CargarKardexAsync();
        else if (SubTabActiva == "Fisico")
            await CargarInventarioFisicoAsync();
    }

    public async Task CargarKardexAsync()
    {
        try
        {
            var list = await _db.MovimientosStock
                .OrderByDescending(m => m.FechaHora)
                .ThenByDescending(m => m.Id)
                .AsNoTracking()
                .Take(200)
                .ToListAsync();

            MovimientosKardex.Clear();
            foreach (var item in list)
                MovimientosKardex.Add(item);
        }
        catch
        {
            // Tabla pendiente de inicialización
        }
    }

    public async Task CargarInventarioFisicoAsync()
    {
        _todasFilasFisicas = _todosLosProductos.Select(p => new InventarioFisicoFilaViewModel
        {
            ProductoId = p.Id,
            CodigoBarras = p.CodigoBarras,
            Nombre = p.Nombre,
            Categoria = p.Categoria,
            StockSistema = p.StockActual,
            ConteoFisico = p.StockActual
        }).ToList();

        FiltrarInventarioFisico();

        try
        {
            var sesiones = await _db.InventariosFisicos
                .OrderByDescending(s => s.FechaHora)
                .ThenByDescending(s => s.Id)
                .AsNoTracking()
                .Take(30)
                .ToListAsync();

            SesionesInventarioFisico.Clear();
            foreach (var s in sesiones)
                SesionesInventarioFisico.Add(s);
        }
        catch
        {
            // Tabla pendiente de inicialización
        }
    }

    private void FiltrarInventarioFisico()
    {
        IEnumerable<InventarioFisicoFilaViewModel> q = _todasFilasFisicas;
        if (!string.IsNullOrWhiteSpace(FiltroFisico))
        {
            string term = FiltroFisico.Trim();
            q = q.Where(f =>
                f.Nombre.Contains(term, StringComparison.OrdinalIgnoreCase) ||
                f.CodigoBarras.Contains(term, StringComparison.OrdinalIgnoreCase));
        }

        FilasInventarioFisico.Clear();
        foreach (var f in q)
            FilasInventarioFisico.Add(f);
    }

    [RelayCommand]
    public async Task RegistrarMovimientoStockAsync()
    {
        if (KardexProductoSeleccionado is null)
        {
            MensajeKardex = "Selecciona un producto primero.";
            EsErrorKardex = true;
            return;
        }

        if (KardexCantidad <= 0)
        {
            MensajeKardex = "La cantidad debe ser mayor a cero.";
            EsErrorKardex = true;
            return;
        }

        if (string.IsNullOrWhiteSpace(KardexMotivo))
        {
            MensajeKardex = "El motivo del movimiento es obligatorio.";
            EsErrorKardex = true;
            return;
        }

        var prodDb = await _db.Productos.FirstOrDefaultAsync(p => p.Id == KardexProductoSeleccionado.Id);
        if (prodDb is null)
        {
            MensajeKardex = "El producto seleccionado no existe en la base de datos.";
            EsErrorKardex = true;
            return;
        }

        if (KardexTipo == "Salida" && prodDb.StockActual < KardexCantidad)
        {
            MensajeKardex = $"Stock insuficiente para '{prodDb.Nombre}' (Disponible: {prodDb.StockActual}).";
            EsErrorKardex = true;
            return;
        }

        int anterior = prodDb.StockActual;
        switch (KardexTipo)
        {
            case "Entrada":
            case "Devolucion":
                prodDb.StockActual += KardexCantidad;
                break;
            case "Salida":
                prodDb.StockActual = Math.Max(0, prodDb.StockActual - KardexCantidad);
                break;
            case "Ajuste":
                prodDb.StockActual = KardexCantidad;
                break;
            case "Traspaso":
                // Registro de traspaso entre almacenes manteniendo auditoría
                break;
        }

        _db.MovimientosStock.Add(new MovimientoStock
        {
            ProductoId = prodDb.Id,
            ProductoNombre = prodDb.Nombre,
            FechaHora = DateTime.Now,
            Tipo = KardexTipo,
            Cantidad = KardexCantidad,
            Motivo = KardexMotivo.Trim(),
            AlmacenOrigen = EsKardexTraspaso ? KardexAlmacenOrigen.Trim() : string.Empty,
            AlmacenDestino = EsKardexTraspaso ? KardexAlmacenDestino.Trim() : string.Empty,
            Usuario = "Administrador"
        });

        await _db.SaveChangesAsync();
        KardexMotivo = string.Empty;
        KardexCantidad = 1;
        MensajeKardex = $"Movimiento '{KardexTipo}' aplicado a '{prodDb.Nombre}' ({anterior} → {prodDb.StockActual} uds.).";
        EsErrorKardex = false;

        await CargarProductosAsync();
        await CargarKardexAsync();
        if (InventarioActualizado is not null)
            await InventarioActualizado.Invoke();
    }

    [RelayCommand]
    public async Task AplicarAjustesInventarioFisicoAsync()
    {
        if (_todasFilasFisicas.Count == 0)
        {
            MensajeFisico = "No hay productos en el catálogo para auditar.";
            EsErrorFisico = true;
            return;
        }

        int ajustes = 0;
        string resp = string.IsNullOrWhiteSpace(ResponsableConteo) ? "Encargado" : ResponsableConteo.Trim();

        foreach (var fila in _todasFilasFisicas)
        {
            int fisico = Math.Max(0, fila.ConteoFisico);
            if (fisico != fila.StockSistema)
            {
                var prodDb = await _db.Productos.FirstOrDefaultAsync(p => p.Id == fila.ProductoId);
                if (prodDb is null) continue;

                int diff = fisico - prodDb.StockActual;
                prodDb.StockActual = fisico;

                _db.MovimientosStock.Add(new MovimientoStock
                {
                    ProductoId = prodDb.Id,
                    ProductoNombre = prodDb.Nombre,
                    FechaHora = DateTime.Now,
                    Tipo = "Ajuste",
                    Cantidad = fisico,
                    Motivo = $"Inventario físico ({(diff >= 0 ? "+" : "")}{diff} uds.)",
                    Usuario = resp
                });
                ajustes++;
            }
        }

        _db.InventariosFisicos.Add(new InventarioFisicoSesion
        {
            FechaHora = DateTime.Now,
            Responsable = resp,
            Estado = "Aplicada",
            TotalProductosAuditados = _todasFilasFisicas.Count,
            TotalAjustesAplicados = ajustes
        });

        await _db.SaveChangesAsync();

        MensajeFisico = ajustes > 0
            ? $"Inventario físico aplicado: {ajustes} ajuste(s) guardados en SQLite y Kardex."
            : "Inventario físico guardado sin diferencias contra el sistema.";
        EsErrorFisico = false;

        await CargarProductosAsync();
        await CargarInventarioFisicoAsync();
        await CargarKardexAsync();
        if (InventarioActualizado is not null)
            await InventarioActualizado.Invoke();
    }

    public bool EsTerminadorValido(bool esEnter, bool esTab) =>
        _scannerService.EsTerminadorConfigurado(esEnter, esTab);

    [RelayCommand]
    public void DetectarEscaneres()
    {
        var list = _scannerService.DetectarEscaneresWindows();
        MensajeEstado = $"Detección Windows completada: {list[0].Nombre} ({list[0].TipoConexion}).";
        EsErrorEstado = false;
    }

    private List<Producto> _todosLosProductos = [];

    [ObservableProperty]
    private string textoBusqueda = string.Empty;

    [ObservableProperty]
    private string filtroEstado = "Todos";

    partial void OnTextoBusquedaChanged(string value) => FiltrarProductos();
    partial void OnFiltroEstadoChanged(string value) => FiltrarProductos();

    [RelayCommand]
    public void CambiarFiltro(string filtro)
    {
        FiltroEstado = filtro;
    }

    private void FiltrarProductos()
    {
        var filtrados = _todosLosProductos.AsEnumerable();
        if (!string.IsNullOrWhiteSpace(TextoBusqueda))
        {
            var q = TextoBusqueda.Trim().ToLowerInvariant();
            filtrados = filtrados.Where(p =>
                (p.Nombre != null && p.Nombre.ToLowerInvariant().Contains(q)) ||
                (p.CodigoBarras != null && p.CodigoBarras.ToLowerInvariant().Contains(q)) ||
                (p.Categoria != null && p.Categoria.ToLowerInvariant().Contains(q)));
        }

        if (FiltroEstado == "Existencia")
        {
            filtrados = filtrados.Where(p => p.StockActual > p.StockMinimo);
        }
        else if (FiltroEstado == "Bajo")
        {
            filtrados = filtrados.Where(p => p.StockActual > 0 && p.StockActual <= p.StockMinimo);
        }
        else if (FiltroEstado == "Agotados")
        {
            filtrados = filtrados.Where(p => p.StockActual <= 0);
        }

        Productos.Clear();
        foreach (var item in filtrados)
        {
            Productos.Add(item);
        }
    }

    [RelayCommand]
    public async Task CargarProductosAsync()
    {
        _todosLosProductos = (await _db.Productos.AsNoTracking().ToListAsync())
            .OrderBy(p => p.Nombre, StringComparer.CurrentCultureIgnoreCase)
            .ToList();

        int? prevKardexId = KardexProductoSeleccionado?.Id;
        ProductosSelector.Clear();
        foreach (var p in _todosLosProductos)
            ProductosSelector.Add(p);

        KardexProductoSeleccionado = prevKardexId.HasValue
            ? ProductosSelector.FirstOrDefault(p => p.Id == prevKardexId.Value) ?? ProductosSelector.FirstOrDefault()
            : ProductosSelector.FirstOrDefault();

        FiltrarProductos();
    }

    partial void OnCodigoBarrasChanged(string value)
    {
        if (ProductoResaltadoId != 0)
        {
            var resaltado = Productos.FirstOrDefault(p => p.Id == ProductoResaltadoId);
            if (resaltado is null || !string.Equals(resaltado.CodigoBarras, value.Trim(), StringComparison.Ordinal))
            {
                ProductoResaltadoId = 0;
                MostrarBadgeDuplicado = false;
                ProductoSeleccionado = null;
                if (!EsErrorEstado && MensajeEstado.Contains("ya está registrado", StringComparison.OrdinalIgnoreCase))
                {
                    MensajeEstado = string.Empty;
                }
            }
        }
    }

    public async Task MostrarProductoDesdeInicioAsync(Producto prod)
    {
        SubTabActiva = "Catalogo";
        await CargarProductosAsync();
        LimpiarCamposInterno();

        var match = Productos.FirstOrDefault(p => p.Id == prod.Id);
        if (match is not null)
        {
            MostrarBadgeDuplicado = false;
            ProductoResaltadoId = match.Id;
            ProductoSeleccionado = match;
            MensajeEstado = string.Empty;
            EsErrorEstado = false;
            ProductoResaltadoSolicitado?.Invoke(match);
        }
    }

    [RelayCommand]
    public void GenerarCodigoInterno()
    {
        ProductoResaltadoId = 0;
        MostrarBadgeDuplicado = false;
        ProductoSeleccionado = null;
        CodigoBarras = _lookupService.GenerarCodigoInterno();
        MensajeEstado = $"Código interno EAN-13 generado: {CodigoBarras}";
        EsErrorEstado = false;
    }

    public async Task ProcesarCodigoEscaneadoInventarioAsync(string? codigo = null)
    {
        string code = (codigo ?? CodigoBarras).Trim();
        if (string.IsNullOrWhiteSpace(code))
        {
            MensajeEstado = "Ingresa o escanea un código de barras primero.";
            EsErrorEstado = true;
            return;
        }

        CodigoBarras = code;

        var existente = await _db.Productos.AsNoTracking()
            .FirstOrDefaultAsync(p => p.CodigoBarras == code);
        if (existente is not null)
        {
            if (ProductoIdEditando == 0)
            {
                BarcodeScannerService.ReproducirBeepConfirmacion();

                var matchEnLista = Productos.FirstOrDefault(p => p.Id == existente.Id);
                if (matchEnLista is null)
                {
                    await CargarProductosAsync();
                    matchEnLista = Productos.FirstOrDefault(p => p.Id == existente.Id);
                }

                MostrarBadgeDuplicado = true;
                ProductoResaltadoId = existente.Id;
                ProductoSeleccionado = matchEnLista;
                MensajeEstado =
                    $"El producto '{existente.Nombre}' (código {existente.CodigoBarras}) ya está registrado. Se marcó con un recuadro en el Catálogo Local.";
                EsErrorEstado = false;

                if (matchEnLista is not null)
                    ProductoResaltadoSolicitado?.Invoke(matchEnLista);
                return;
            }

            if (existente.Id != ProductoIdEditando)
            {
                MostrarBadgeDuplicado = false;
                ProductoResaltadoId = 0;
                MensajeEstado = $"Otro producto ('{existente.Nombre}') ya utiliza el código {code}.";
                EsErrorEstado = true;
                return;
            }
        }

        MostrarBadgeDuplicado = false;
        ProductoResaltadoId = 0;
        EsErrorEstado = false;
        MensajeEstado = $"Código nuevo '{code}' listo. Completa nombre, precios en MXN y guarda.";
        EdicionSolicitada?.Invoke();
    }

    [RelayCommand]
    public async Task SeleccionarFotoArchivoAsync()
    {
        var dialog = new OpenFileDialog
        {
            Title = "Seleccionar foto del producto",
            Filter = "Imágenes (*.jpg;*.jpeg;*.png;*.webp)|*.jpg;*.jpeg;*.png;*.webp"
        };

        if (dialog.ShowDialog() == true)
        {
            string? rutaLocal = await _lookupService.CopiarImagenLocalAsync(dialog.FileName, CodigoBarras);
            if (!string.IsNullOrWhiteSpace(rutaLocal))
            {
                RutaFoto = rutaLocal;
                MensajeEstado = "Imagen cargada y ajustada en /ImagenesProductos/.";
                EsErrorEstado = false;
            }
        }
    }

    [RelayCommand]
    public void QuitarFoto() => RutaFoto = null;

    public async Task AplicarFotoDesdeMovilAsync(string rutaRelativa, string? codigoSugerido)
    {
        if (string.IsNullOrWhiteSpace(rutaRelativa))
            return;

        string? codeClean = string.IsNullOrWhiteSpace(codigoSugerido) ? null : codigoSugerido.Trim();
        if (!string.IsNullOrWhiteSpace(codeClean))
        {
            var prodExistente = await _db.Productos.FirstOrDefaultAsync(p => p.CodigoBarras == codeClean);
            if (prodExistente is not null)
            {
                prodExistente.RutaFoto = rutaRelativa;
                await _db.SaveChangesAsync();
                if (ProductoIdEditando == prodExistente.Id || string.Equals(CodigoBarras.Trim(), codeClean, StringComparison.Ordinal))
                {
                    RutaFoto = rutaRelativa;
                }
                MensajeEstado = $"Foto recibida desde el celular y asignada a '{prodExistente.Nombre}'.";
                EsErrorEstado = false;
                await CargarProductosAsync();
                return;
            }
            if (string.IsNullOrWhiteSpace(CodigoBarras))
            {
                CodigoBarras = codeClean;
            }
        }

        RutaFoto = rutaRelativa;
        MensajeEstado = "Foto tomada desde el celular agregada automáticamente al formulario.";
        EsErrorEstado = false;
    }

    public Task AplicarFotoDesdeBluetoothAsync(string rutaRelativa, string nombreArchivo)
    {
        if (string.IsNullOrWhiteSpace(rutaRelativa))
            return Task.CompletedTask;

        RutaFoto = rutaRelativa;
        MensajeEstado = ProductoIdEditando != 0
            ? $"Foto '{nombreArchivo}' recibida por Bluetooth y agregada al producto en edición. Presiona Guardar Producto para conservarla."
            : $"Foto '{nombreArchivo}' recibida por Bluetooth y agregada automáticamente al formulario.";
        EsErrorEstado = false;
        return Task.CompletedTask;
    }

    [RelayCommand]
    public void RecibirFotoBluetooth()
    {
        bool ok = _bluetoothPhotoWatcher.AbrirAsistenteRecibirBluetooth();
        if (ok)
        {
            MensajeEstado =
                $"Receptor Bluetooth abierto (vigilando '{_bluetoothPhotoWatcher.CarpetaVigilada}'). Envía la foto desde tu celular y guárdala en esa carpeta: se agregará sola aquí.";
            EsErrorEstado = false;
        }
        else
        {
            MensajeEstado =
                "No se pudo abrir el asistente Bluetooth de Windows. Verifica que el Bluetooth esté encendido o usa Red por Bluetooth en Administración → Dispositivos.";
            EsErrorEstado = true;
        }
    }

    [RelayCommand]
    public async Task CambiarFotoProductoAsync(Producto? producto)
    {
        if (producto is null) return;

        var dialog = new OpenFileDialog
        {
            Title = $"Agregar o cambiar foto para {producto.Nombre}",
            Filter = "Imágenes (*.jpg;*.jpeg;*.png;*.webp)|*.jpg;*.jpeg;*.png;*.webp"
        };

        if (dialog.ShowDialog() != true)
            return;

        string? rutaLocal = await _lookupService.CopiarImagenLocalAsync(dialog.FileName, producto.CodigoBarras);
        if (string.IsNullOrWhiteSpace(rutaLocal))
            return;

        var entity = await _db.Productos.FirstOrDefaultAsync(p => p.Id == producto.Id);
        if (entity is null)
            return;

        entity.RutaFoto = rutaLocal;
        await _db.SaveChangesAsync();

        if (ProductoIdEditando == producto.Id)
            RutaFoto = rutaLocal;

        MensajeEstado = $"Imagen actualizada para '{entity.Nombre}'.";
        EsErrorEstado = false;
        await CargarProductosAsync();
    }

    [RelayCommand]
    public async Task GuardarProductoAsync()
    {
        if (string.IsNullOrWhiteSpace(CodigoBarras) || string.IsNullOrWhiteSpace(Nombre))
        {
            MensajeEstado = "El código de barras y el nombre son obligatorios.";
            EsErrorEstado = true;
            return;
        }

        if (PrecioVenta < 0 || PrecioCosto < 0 || StockActual < 0 || StockMinimo < 0 || StockMaximo < 0)
        {
            MensajeEstado = "Los precios y cantidades no pueden ser negativos.";
            EsErrorEstado = true;
            return;
        }

        int minVal = Math.Max(0, StockMinimo);
        int maxVal = Math.Max(minVal, StockMaximo);
        string code = CodigoBarras.Trim();

        if (ProductoIdEditando == 0)
        {
            bool duplicado = await _db.Productos.AnyAsync(p => p.CodigoBarras == code);
            if (duplicado)
            {
                MensajeEstado = $"Ya existe un producto con el código {code}.";
                EsErrorEstado = true;
                return;
            }

            var nuevo = new Producto
            {
                CodigoBarras = code,
                Nombre = Nombre.Trim(),
                Categoria = string.IsNullOrWhiteSpace(Categoria) ? "General" : Categoria.Trim(),
                PrecioCosto = PrecioCosto,
                PrecioVenta = PrecioVenta,
                StockActual = StockActual,
                StockMinimo = minVal,
                StockMaximo = maxVal,
                VendidosTotales = 0,
                RutaFoto = RutaFoto
            };

            _db.Productos.Add(nuevo);
            await _db.SaveChangesAsync();
            MensajeEstado = $"Producto '{nuevo.Nombre}' registrado correctamente.";
        }
        else
        {
            var existente = await _db.Productos.FirstOrDefaultAsync(p => p.Id == ProductoIdEditando);
            if (existente is null)
                return;

            bool codigoEnUso = await _db.Productos.AnyAsync(p => p.CodigoBarras == code && p.Id != ProductoIdEditando);
            if (codigoEnUso)
            {
                MensajeEstado = $"Otro producto ya utiliza el código {code}.";
                EsErrorEstado = true;
                return;
            }

            existente.CodigoBarras = code;
            existente.Nombre = Nombre.Trim();
            existente.Categoria = string.IsNullOrWhiteSpace(Categoria) ? "General" : Categoria.Trim();
            existente.PrecioCosto = PrecioCosto;
            existente.PrecioVenta = PrecioVenta;
            existente.StockActual = StockActual;
            existente.StockMinimo = minVal;
            existente.StockMaximo = maxVal;
            existente.RutaFoto = RutaFoto;

            await _db.SaveChangesAsync();
            MensajeEstado = $"Producto '{existente.Nombre}' actualizado.";
        }

        EsErrorEstado = false;
        LimpiarCamposInterno();
        await CargarProductosAsync();
        if (InventarioActualizado is not null)
            await InventarioActualizado.Invoke();
    }

    [RelayCommand]
    public void CargarParaEditar(Producto? producto)
    {
        if (producto is null) return;

        SubTabActiva = "Catalogo";
        ProductoResaltadoId = 0;
        MostrarBadgeDuplicado = false;
        ProductoIdEditando = producto.Id;
        CodigoBarras = producto.CodigoBarras;
        Nombre = producto.Nombre;
        Categoria = producto.Categoria;
        PrecioCosto = producto.PrecioCosto;
        PrecioVenta = producto.PrecioVenta;
        StockActual = producto.StockActual;
        StockMinimo = producto.StockMinimo;
        StockMaximo = producto.StockMaximo;
        RutaFoto = producto.RutaFoto;
        MensajeEstado = $"Editando: {producto.Nombre}";
        EsErrorEstado = false;
        EdicionSolicitada?.Invoke();
    }

    [RelayCommand]
    public async Task EliminarProductoAsync(Producto? producto)
    {
        if (producto is null) return;

        var confirm = System.Windows.MessageBox.Show(
            $"¿Eliminar '{producto.Nombre}' y su historial de ventas?",
            "Confirmar eliminación",
            System.Windows.MessageBoxButton.YesNo,
            System.Windows.MessageBoxImage.Warning);

        if (confirm != System.Windows.MessageBoxResult.Yes)
            return;

        var entity = await _db.Productos.FirstOrDefaultAsync(p => p.Id == producto.Id);
        if (entity is not null)
        {
            _db.Productos.Remove(entity);
            await _db.SaveChangesAsync();
            LimpiarCamposInterno();
            ProductoSeleccionado = null;
            await CargarProductosAsync();
            MensajeEstado = "Producto eliminado.";
            EsErrorEstado = false;
            if (InventarioActualizado is not null)
                await InventarioActualizado.Invoke();
        }
    }

    [RelayCommand]
    public void LimpiarFormulario()
    {
        LimpiarCamposInterno();
        ProductoSeleccionado = null;
        MensajeEstado = string.Empty;
        EsErrorEstado = false;
    }

    private void LimpiarCamposInterno()
    {
        ProductoIdEditando = 0;
        ProductoResaltadoId = 0;
        MostrarBadgeDuplicado = false;
        CodigoBarras = string.Empty;
        Nombre = string.Empty;
        Categoria = CatalogoCategorias.Todas[0];
        PrecioCosto = 0;
        PrecioVenta = 0;
        StockActual = 0;
        StockMinimo = 5;
        StockMaximo = 50;
        RutaFoto = null;
    }
}
