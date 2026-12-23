using System.Collections.ObjectModel;
using System.IO;
using System.Windows;
using System.Windows.Media.Imaging;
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
    private readonly IMobileWifiScannerService _wifiService;

    [ObservableProperty]
    private BitmapImage? qrMovilImagen;

    [ObservableProperty]
    private string urlMovilQr = string.Empty;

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
    [NotifyPropertyChangedFor(nameof(NombreVistaPrevia))]
    private string codigoBarras = string.Empty;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(NombreVistaPrevia))]
    private string nombre = string.Empty;

    public string NombreVistaPrevia =>
        !string.IsNullOrWhiteSpace(Nombre)
            ? Nombre.Trim()
            : (!string.IsNullOrWhiteSpace(CodigoBarras) ? $"Producto nuevo ({CodigoBarras.Trim()})" : "Producto nuevo");

    [ObservableProperty]
    private string categoria = string.Empty;

    public IReadOnlyList<string> CategoriasDisponibles => CatalogoCategorias.Todas;

    [ObservableProperty]
    private decimal precioCosto;

    [ObservableProperty]
    private decimal precioVenta;

    [ObservableProperty]
    private int stockActual;

    [ObservableProperty]
    private int stockMinimo;

    [ObservableProperty]
    private int stockMaximo;

    [ObservableProperty]
    private string errorCodigoBarras = string.Empty;

    [ObservableProperty]
    private string errorNombre = string.Empty;

    [ObservableProperty]
    private string errorCategoria = string.Empty;

    [ObservableProperty]
    private string errorPrecioCosto = string.Empty;

    [ObservableProperty]
    private string errorPrecioVenta = string.Empty;

    [ObservableProperty]
    private string errorStockActual = string.Empty;

    [ObservableProperty]
    private string errorStockMinimo = string.Empty;

    [ObservableProperty]
    private string errorStockMaximo = string.Empty;

    public void LimpiarErroresFormulario()
    {
        ErrorCodigoBarras = string.Empty;
        ErrorNombre = string.Empty;
        ErrorCategoria = string.Empty;
        ErrorPrecioCosto = string.Empty;
        ErrorPrecioVenta = string.Empty;
        ErrorStockActual = string.Empty;
        ErrorStockMinimo = string.Empty;
        ErrorStockMaximo = string.Empty;
    }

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

    [ObservableProperty]
    private bool modalFotoProductoVisible;

    [ObservableProperty]
    private int modalFotoProductoId;

    [ObservableProperty]
    private string modalFotoProductoNombre = string.Empty;

    [ObservableProperty]
    private string modalFotoProductoCodigo = string.Empty;

    [ObservableProperty]
    private string? modalFotoRutaActual;

    [ObservableProperty]
    private string modalFotoMensaje = string.Empty;

    [ObservableProperty]
    private bool modalFotoRecibida;

    public ObservableCollection<Producto> Productos { get; } = [];

    public event Action<Producto>? ProductoResaltadoSolicitado;
    public event Action? EdicionSolicitada;
    public event Action<string>? CampoErrorSolicitado;
    public event Func<Task>? InventarioActualizado;
    public event Action? ContextoFotoCambiado;

    partial void OnSubTabActivaChanged(string value) => ContextoFotoCambiado?.Invoke();
    partial void OnProductoIdEditandoChanged(int value) => ContextoFotoCambiado?.Invoke();
    partial void OnNombreChanged(string value)
    {
        ErrorNombre = string.Empty;
        ContextoFotoCambiado?.Invoke();
    }
    partial void OnCategoriaChanged(string value) => ErrorCategoria = string.Empty;
    partial void OnPrecioCostoChanged(decimal value) => ErrorPrecioCosto = string.Empty;
    partial void OnPrecioVentaChanged(decimal value) => ErrorPrecioVenta = string.Empty;
    partial void OnStockActualChanged(int value) => ErrorStockActual = string.Empty;
    partial void OnStockMinimoChanged(int value) => ErrorStockMinimo = string.Empty;
    partial void OnStockMaximoChanged(int value) => ErrorStockMaximo = string.Empty;
    partial void OnRutaFotoChanged(string? value) => ContextoFotoCambiado?.Invoke();
    partial void OnModalFotoProductoVisibleChanged(bool value) => ContextoFotoCambiado?.Invoke();
    partial void OnModalFotoRutaActualChanged(string? value) => ContextoFotoCambiado?.Invoke();

    public InventarioViewModel(
        AppDbContext db,
        IBarcodeLookupService lookupService,
        IBarcodeScannerService scannerService,
        IBluetoothPhotoWatcherService bluetoothPhotoWatcher,
        IMobileWifiScannerService wifiService)
    {
        _db = db;
        _lookupService = lookupService;
        _scannerService = scannerService;
        _bluetoothPhotoWatcher = bluetoothPhotoWatcher;
        _wifiService = wifiService;

        ActualizarQrMovil();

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

        _wifiService.RedActualizada += () =>
        {
            var dispatcher = Application.Current?.Dispatcher;
            if (dispatcher is null || dispatcher.HasShutdownStarted || dispatcher.HasShutdownFinished)
                return;

            if (dispatcher.CheckAccess())
                ActualizarQrMovil();
            else
                dispatcher.BeginInvoke(ActualizarQrMovil);
        };
    }

    private string _ultimoUrlQrInventario = string.Empty;

    public void ActualizarQrMovil()
    {
        try
        {
            string baseUrl = _wifiService.HttpsActivo
                ? _wifiService.UrlEmparejamientoHttps
                : _wifiService.UrlEmparejamientoHttp;
            string url = string.IsNullOrWhiteSpace(baseUrl)
                ? string.Empty
                : (baseUrl.Contains('?') ? $"{baseUrl}&mode=photo" : $"{baseUrl}?mode=photo");

            if (string.Equals(_ultimoUrlQrInventario, url, StringComparison.Ordinal) &&
                (QrMovilImagen is not null || string.IsNullOrWhiteSpace(url)))
            {
                return;
            }

            UrlMovilQr = url;
            _ultimoUrlQrInventario = url;
            if (!string.IsNullOrWhiteSpace(url))
            {
                byte[] png = _wifiService.GenerarQrEmparejamientoPng(url);
                using var ms = new MemoryStream(png);
                var bmp = new BitmapImage();
                bmp.BeginInit();
                bmp.CacheOption = BitmapCacheOption.OnLoad;
                bmp.StreamSource = ms;
                bmp.EndInit();
                bmp.Freeze();
                QrMovilImagen = bmp;
            }
            else
            {
                QrMovilImagen = null;
            }
        }
        catch
        {
            QrMovilImagen = null;
        }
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
        ErrorCodigoBarras = string.Empty;
        ContextoFotoCambiado?.Invoke();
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

    public async Task<Producto?> BuscarProductoPorCodigoAsync(string codigo)
    {
        string clean = BarcodeScannerService.LimpiarCodigoConservandoCeros(codigo);
        if (string.IsNullOrEmpty(clean)) return null;
        return await BarcodeScannerService.BuscarProductoPorCodigoEquivalenteAsync(_db.Productos.AsNoTracking(), clean);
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
        _scannerService.SincronizarCodigoActivoConMovil(CodigoBarras, string.Empty, false, false);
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

        var existente = await BarcodeScannerService.BuscarProductoPorCodigoEquivalenteAsync(
            _db.Productos.AsNoTracking(),
            code);
        if (existente is not null)
        {
            _scannerService.SincronizarCodigoActivoConMovil(
                existente.CodigoBarras,
                existente.Nombre,
                true,
                !string.IsNullOrWhiteSpace(existente.RutaFoto));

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

                var respuesta = global::System.Windows.MessageBox.Show(
                    $"El producto '{existente.Nombre}' (código {existente.CodigoBarras}) ya está registrado.\n\n¿Deseas actualizar la información o fotografía de este producto?\n(El código ya se envió al escáner del celular por si deseas tomar o cambiar su foto).",
                    "Producto ya registrado",
                    global::System.Windows.MessageBoxButton.YesNo,
                    global::System.Windows.MessageBoxImage.Question);

                if (respuesta == global::System.Windows.MessageBoxResult.Yes)
                {
                    CargarParaEditar(matchEnLista ?? existente);
                }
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
        _scannerService.SincronizarCodigoActivoConMovil(code, string.Empty, false, false);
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
    public void QuitarFoto()
    {
        RutaFoto = null;
        _scannerService.SincronizarCodigoActivoConMovil(
            (CodigoBarras ?? string.Empty).Trim(),
            Nombre.Trim(),
            ProductoIdEditando != 0,
            tieneFoto: false,
            solicitarFoto: false,
            fotoEliminada: true);
        MensajeEstado = "Foto quitada. Puedes tomar una nueva desde tu celular o cargarla desde la PC.";
        EsErrorEstado = false;
    }

    public async Task AplicarFotoDesdeMovilAsync(string rutaRelativa, string? codigoSugerido)
    {
        if (string.IsNullOrWhiteSpace(rutaRelativa))
            return;

        string? codeClean = string.IsNullOrWhiteSpace(codigoSugerido) ? null : codigoSugerido.Trim();
        Producto? prodExistente = null;

        if (ModalFotoProductoVisible && ModalFotoProductoId != 0)
        {
            prodExistente = await _db.Productos.FirstOrDefaultAsync(p => p.Id == ModalFotoProductoId);
        }

        if (prodExistente is null && !string.IsNullOrWhiteSpace(codeClean))
        {
            prodExistente = await BarcodeScannerService.BuscarProductoPorCodigoEquivalenteAsync(_db.Productos, codeClean);
        }

        if (prodExistente is null && ProductoIdEditando != 0)
        {
            prodExistente = await _db.Productos.FirstOrDefaultAsync(p => p.Id == ProductoIdEditando);
        }

        if (prodExistente is null && ProductoSeleccionado is not null && string.IsNullOrWhiteSpace(codeClean))
        {
            prodExistente = await _db.Productos.FirstOrDefaultAsync(p => p.Id == ProductoSeleccionado.Id);
        }

        if (prodExistente is not null)
        {
            prodExistente.RutaFoto = rutaRelativa;
            await _db.SaveChangesAsync();

            if (ProductoIdEditando == prodExistente.Id ||
                string.Equals(CodigoBarras.Trim(), prodExistente.CodigoBarras, StringComparison.OrdinalIgnoreCase) ||
                ProductoResaltadoId == prodExistente.Id ||
                ProductoSeleccionado?.Id == prodExistente.Id)
            {
                RutaFoto = rutaRelativa;
            }

            if (ModalFotoProductoVisible &&
                (ModalFotoProductoId == prodExistente.Id ||
                 string.Equals(ModalFotoProductoCodigo.Trim(), prodExistente.CodigoBarras, StringComparison.OrdinalIgnoreCase)))
            {
                ModalFotoRutaActual = rutaRelativa;
                ModalFotoRecibida = true;
                ModalFotoMensaje = "¡Foto recibida desde el celular y actualizada directamente en el producto!";
            }

            _scannerService.SincronizarCodigoActivoConMovil(
                prodExistente.CodigoBarras,
                prodExistente.Nombre,
                true,
                true,
                solicitarFoto: false);

            MensajeEstado = $"Foto actualizada desde el celular para '{prodExistente.Nombre}'.";
            EsErrorEstado = false;
            int? prevSelectedId = ProductoSeleccionado?.Id;
            await CargarProductosAsync();
            if (prevSelectedId.HasValue)
            {
                ProductoSeleccionado = Productos.FirstOrDefault(p => p.Id == prevSelectedId.Value);
            }
            if (InventarioActualizado is not null)
                await InventarioActualizado.Invoke();
            return;
        }

        if (!string.IsNullOrWhiteSpace(codeClean) && string.IsNullOrWhiteSpace(CodigoBarras))
        {
            CodigoBarras = codeClean;
        }

        RutaFoto = rutaRelativa;
        if (ModalFotoProductoVisible)
        {
            ModalFotoRutaActual = rutaRelativa;
            ModalFotoRecibida = true;
            ModalFotoMensaje = "¡Foto recibida desde el celular y agregada al formulario! Guarda el producto para conservarla.";
        }
        _scannerService.SincronizarCodigoActivoConMovil(
            CodigoBarras.Trim(),
            Nombre.Trim(),
            false,
            true,
            solicitarFoto: false);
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
    public void SacarFotoConCelular()
    {
        ActualizarQrMovil();
        string cleanCode = CodigoBarras.Trim();
        string cleanName = string.IsNullOrWhiteSpace(Nombre) ? "Producto en registro" : Nombre.Trim();
        ModalFotoProductoId = ProductoIdEditando;
        ModalFotoProductoCodigo = cleanCode;
        ModalFotoProductoNombre = cleanName;
        ModalFotoRutaActual = RutaFoto;
        ModalFotoRecibida = false;
        ModalFotoMensaje = "El aviso se envió automáticamente a tu celular: si la app ya está abierta se refrescará sola en modo Cámara y Galería; si aún no está abierta, escanea el QR para abrirla o carga una imagen desde la PC.";
        ModalFotoProductoVisible = true;

        _scannerService.SincronizarCodigoActivoConMovil(
            cleanCode,
            cleanName,
            ProductoIdEditando != 0,
            !string.IsNullOrWhiteSpace(RutaFoto),
            solicitarFoto: true);

        EsErrorEstado = false;
        MensajeEstado = string.IsNullOrWhiteSpace(cleanCode)
            ? "Solicitud enviada al celular. Toma la foto desde tu teléfono o cárgala desde la PC."
            : $"Producto '{cleanName}' ({cleanCode}) listo para actualizar fotografía desde PC o celular.";
    }

    [RelayCommand]
    public void SacarFotoProductoConCelular(Producto? producto)
    {
        if (producto is null)
            return;

        ActualizarQrMovil();
        CargarParaEditarInterno(producto, notificarMovil: false);
        ModalFotoProductoId = producto.Id;
        ModalFotoProductoCodigo = producto.CodigoBarras;
        ModalFotoProductoNombre = producto.Nombre;
        ModalFotoRutaActual = producto.RutaFoto;
        ModalFotoRecibida = false;
        ModalFotoMensaje = "El aviso se envió automáticamente a tu celular: si la app ya está abierta se refrescará sola en modo Cámara y Galería; si aún no está abierta, escanea el QR para abrirla o carga una imagen desde la PC.";
        ModalFotoProductoVisible = true;

        _scannerService.SincronizarCodigoActivoConMovil(
            producto.CodigoBarras,
            producto.Nombre,
            true,
            !string.IsNullOrWhiteSpace(producto.RutaFoto),
            solicitarFoto: true);

        EsErrorEstado = false;
        MensajeEstado =
            $"Producto '{producto.Nombre}' ({producto.CodigoBarras}) listo para cargar imagen desde PC o tomar foto con el celular.";
    }

    [RelayCommand]
    public async Task CargarFotoDesdePcModalAsync()
    {
        var dialog = new OpenFileDialog
        {
            Title = $"Cargar imagen desde PC para {ModalFotoProductoNombre}",
            Filter = "Imágenes (*.jpg;*.jpeg;*.png;*.webp)|*.jpg;*.jpeg;*.png;*.webp"
        };

        if (dialog.ShowDialog() != true)
            return;

        string baseCode = string.IsNullOrWhiteSpace(ModalFotoProductoCodigo)
            ? $"PROD-{DateTime.Now:yyyyMMddHHmmss}"
            : ModalFotoProductoCodigo;
        string? rutaLocal = await _lookupService.CopiarImagenLocalAsync(dialog.FileName, baseCode);
        if (string.IsNullOrWhiteSpace(rutaLocal))
            return;

        if (ModalFotoProductoId > 0)
        {
            var entity = await _db.Productos.FirstOrDefaultAsync(p => p.Id == ModalFotoProductoId);
            if (entity is not null)
            {
                entity.RutaFoto = rutaLocal;
                await _db.SaveChangesAsync();
                if (ProductoIdEditando == entity.Id)
                    RutaFoto = rutaLocal;

                ModalFotoRutaActual = rutaLocal;
                ModalFotoRecibida = true;
                ModalFotoMensaje = "¡Imagen cargada desde la PC y actualizada directamente en el producto!";
                MensajeEstado = $"Imagen cargada desde la PC para '{entity.Nombre}'.";
                EsErrorEstado = false;
                _scannerService.SincronizarCodigoActivoConMovil(
                    entity.CodigoBarras,
                    entity.Nombre,
                    true,
                    true,
                    solicitarFoto: false);
                await CargarProductosAsync();
                if (InventarioActualizado is not null)
                    await InventarioActualizado.Invoke();
                return;
            }
        }

        RutaFoto = rutaLocal;
        ModalFotoRutaActual = rutaLocal;
        ModalFotoRecibida = true;
        ModalFotoMensaje = "¡Imagen cargada desde la PC y agregada al formulario! Guarda el producto para conservarla.";
        MensajeEstado = "Imagen cargada desde la PC correctamente.";
        EsErrorEstado = false;
        _scannerService.SincronizarCodigoActivoConMovil(
            ModalFotoProductoCodigo,
            ModalFotoProductoNombre,
            false,
            true,
            solicitarFoto: false);
    }

    [RelayCommand]
    public async Task QuitarFotoDesdeModalAsync()
    {
        if (ModalFotoProductoId > 0)
        {
            var entity = await _db.Productos.FirstOrDefaultAsync(p => p.Id == ModalFotoProductoId);
            if (entity is not null)
            {
                entity.RutaFoto = null;
                await _db.SaveChangesAsync();
                if (ProductoIdEditando == entity.Id)
                    RutaFoto = null;
                await CargarProductosAsync();
                if (InventarioActualizado is not null)
                    await InventarioActualizado.Invoke();
            }
        }
        else
        {
            RutaFoto = null;
        }

        ModalFotoRutaActual = null;
        ModalFotoRecibida = false;
        ModalFotoMensaje = "Foto quitada. Puedes cargar una imagen desde la PC o tomar una nueva con tu celular.";
        MensajeEstado = $"Imagen quitada de '{ModalFotoProductoNombre}'.";
        EsErrorEstado = false;
        _scannerService.SincronizarCodigoActivoConMovil(
            ModalFotoProductoCodigo,
            ModalFotoProductoNombre,
            ModalFotoProductoId > 0,
            false,
            solicitarFoto: false,
            fotoEliminada: true);
    }

    [RelayCommand]
    public void CerrarModalFotoProducto()
    {
        ModalFotoProductoVisible = false;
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
        LimpiarErroresFormulario();
        MensajeEstado = string.Empty;
        EsErrorEstado = false;

        string code = (CodigoBarras ?? string.Empty).Trim();
        if (string.IsNullOrWhiteSpace(code))
        {
            ErrorCodigoBarras = "El código de barras es obligatorio. Escanéalo o genera uno interno.";
            CampoErrorSolicitado?.Invoke(nameof(CodigoBarras));
            return;
        }

        string nombreClean = (Nombre ?? string.Empty).Trim();
        if (string.IsNullOrWhiteSpace(nombreClean))
        {
            ErrorNombre = "El nombre del producto es obligatorio. Escribe el nombre o descripción.";
            CampoErrorSolicitado?.Invoke(nameof(Nombre));
            return;
        }

        string categoriaClean = (Categoria ?? string.Empty).Trim();
        if (string.IsNullOrWhiteSpace(categoriaClean))
        {
            ErrorCategoria = "Debes seleccionar o escribir una categoría para clasificar el producto.";
            CampoErrorSolicitado?.Invoke(nameof(Categoria));
            return;
        }

        if (PrecioCosto <= 0)
        {
            ErrorPrecioCosto = "El costo de compra no puede ser 0 MXN ni estar vacío (debe ser mayor a $0.00).";
            CampoErrorSolicitado?.Invoke(nameof(PrecioCosto));
            return;
        }

        if (PrecioVenta <= 0)
        {
            ErrorPrecioVenta = "El precio de venta no puede ser 0 MXN ni estar vacío (debe ser mayor a $0.00).";
            CampoErrorSolicitado?.Invoke(nameof(PrecioVenta));
            return;
        }

        if (StockActual <= 0)
        {
            ErrorStockActual = "El stock inicial no puede estar en 0 ni vacío (debe ser mayor a 0 unidades).";
            CampoErrorSolicitado?.Invoke(nameof(StockActual));
            return;
        }

        if (StockMinimo < 0)
        {
            ErrorStockMinimo = "El stock mínimo no puede ser negativo (usa 0 o más unidades).";
            CampoErrorSolicitado?.Invoke(nameof(StockMinimo));
            return;
        }

        if (StockMaximo <= 0)
        {
            ErrorStockMaximo = "El stock máximo no puede estar en 0 ni vacío (debe ser mayor a 0 unidades).";
            CampoErrorSolicitado?.Invoke(nameof(StockMaximo));
            return;
        }
        if (StockMaximo < StockMinimo)
        {
            ErrorStockMaximo = $"El stock máximo ({StockMaximo}) no puede ser menor al mínimo ({StockMinimo}).";
            CampoErrorSolicitado?.Invoke(nameof(StockMaximo));
            return;
        }

        int minVal = Math.Max(0, StockMinimo);
        int maxVal = Math.Max(minVal, StockMaximo);

        if (ProductoIdEditando == 0)
        {
            bool duplicado = await _db.Productos.AnyAsync(p => p.CodigoBarras == code);
            if (duplicado)
            {
                ErrorCodigoBarras = $"Ya existe un producto con el código {code}.";
                return;
            }

            var nuevo = new Producto
            {
                CodigoBarras = code,
                Nombre = nombreClean,
                Categoria = categoriaClean,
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
                ErrorCodigoBarras = $"Otro producto ya utiliza el código {code}.";
                return;
            }

            existente.CodigoBarras = code;
            existente.Nombre = nombreClean;
            existente.Categoria = categoriaClean;
            existente.PrecioCosto = PrecioCosto;
            existente.PrecioVenta = PrecioVenta;
            existente.StockActual = StockActual;
            existente.StockMinimo = minVal;
            existente.StockMaximo = maxVal;
            existente.RutaFoto = RutaFoto;

            await _db.SaveChangesAsync();
            MensajeEstado = $"Producto '{existente.Nombre}' actualizado.";
        }

        string savedNombre = (Nombre ?? string.Empty).Trim();
        string? savedRutaFoto = RutaFoto;

        EsErrorEstado = false;
        LimpiarCamposInterno();
        _scannerService.SincronizarCodigoActivoConMovil(
            code,
            savedNombre,
            true,
            !string.IsNullOrWhiteSpace(savedRutaFoto),
            solicitarFoto: false);
        await CargarProductosAsync();
        if (InventarioActualizado is not null)
            await InventarioActualizado.Invoke();
    }

    [RelayCommand]
    public void CargarParaEditar(Producto? producto) => CargarParaEditarInterno(producto, notificarMovil: true);

    private void CargarParaEditarInterno(Producto? producto, bool notificarMovil)
    {
        if (producto is null) return;

        LimpiarErroresFormulario();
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
        if (notificarMovil)
        {
            _scannerService.SincronizarCodigoActivoConMovil(
                producto.CodigoBarras,
                producto.Nombre,
                true,
                !string.IsNullOrWhiteSpace(producto.RutaFoto));
        }
        EdicionSolicitada?.Invoke();
    }

    [RelayCommand]
    public async Task EliminarProductoAsync(Producto? producto)
    {
        if (producto is null) return;

        var confirm = global::System.Windows.MessageBox.Show(
            $"¿Eliminar '{producto.Nombre}' y su historial de ventas?",
            "Confirmar eliminación",
            global::System.Windows.MessageBoxButton.YesNo,
            global::System.Windows.MessageBoxImage.Warning);

        if (confirm != global::System.Windows.MessageBoxResult.Yes)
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
        LimpiarErroresFormulario();
        ProductoIdEditando = 0;
        ProductoResaltadoId = 0;
        MostrarBadgeDuplicado = false;
        CodigoBarras = string.Empty;
        Nombre = string.Empty;
        Categoria = string.Empty;
        PrecioCosto = 0;
        PrecioVenta = 0;
        StockActual = 0;
        StockMinimo = 0;
        StockMaximo = 0;
        RutaFoto = null;
    }
}
