using System.IO;
using System.Windows.Media.Imaging;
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
    private readonly IBarcodeScannerService _scannerService;
    private readonly IMobileWifiScannerService _wifiService;

    [ObservableProperty]
    private BitmapImage? qrMovilImagen;

    [ObservableProperty]
    private string urlMovilQr = string.Empty;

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

    partial void OnCodigoBarrasChanged(string value) => NotificarContextoFoto();
    partial void OnNombreChanged(string value) => NotificarContextoFoto();
    partial void OnRutaFotoChanged(string? value) => NotificarContextoFoto();

    private void NotificarContextoFoto()
    {
        _wifiService.ActualizarContextoFotoDesktop(
            canAcceptPhoto: true,
            targetType: "nuevo-modal",
            targetLabel: "Producto No Registrado",
            barcode: CodigoBarras ?? string.Empty,
            productName: Nombre ?? string.Empty,
            hasPhoto: !string.IsNullOrWhiteSpace(RutaFoto));
    }

    [ObservableProperty]
    private string mensajeNoExiste = string.Empty;

    [ObservableProperty]
    private string mensajeBusqueda = string.Empty;

    [ObservableProperty]
    private string mensajeSinGuardarAviso = string.Empty;

    public Producto? ProductoGuardado { get; private set; }
    public event Action<bool>? CerrarSolicitado;

    public NuevoProductoModalViewModel(
        AppDbContext db,
        IBarcodeLookupService lookupService,
        IBarcodeScannerService scannerService,
        IMobileWifiScannerService wifiService)
    {
        _db = db;
        _lookupService = lookupService;
        _scannerService = scannerService;
        _wifiService = wifiService;
        _scannerService.FotoMovilRecibida += OnFotoMovilRecibida;
        CargarQrMovil();
    }

    private void CargarQrMovil()
    {
        try
        {
            string url = _wifiService.HttpsActivo
                ? _wifiService.UrlEmparejamientoHttps
                : _wifiService.UrlEmparejamientoHttp;
            UrlMovilQr = url;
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
        }
        catch
        {
            QrMovilImagen = null;
        }
    }

    public void DesuscribirEventos()
    {
        _scannerService.FotoMovilRecibida -= OnFotoMovilRecibida;
    }

    public void NotificarEscaneoMientrasSinGuardar(string codigoEscaneado)
    {
        string cleanScanned = (codigoEscaneado ?? string.Empty).Trim();
        string actual = (CodigoBarras ?? string.Empty).Trim();
        bool mismo = string.Equals(actual, cleanScanned, StringComparison.OrdinalIgnoreCase);

        MensajeSinGuardarAviso = mismo
            ? $"Este producto con código '{actual}' aún no se ha guardado. Completa el nombre obligatorio y presiona 'Guardar y Continuar'."
            : $"El producto actual ('{actual}') aún no se ha guardado. Se detectó el escaneo '{cleanScanned}'. Guarda o cancela este producto antes de continuar.";
    }

    [RelayCommand]
    public void OcultarAvisoSinGuardar() => MensajeSinGuardarAviso = string.Empty;

    private void OnFotoMovilRecibida(string rutaRelativa, string? codigoSugerido)
    {
        if (string.IsNullOrWhiteSpace(rutaRelativa))
            return;

        RutaFoto = rutaRelativa;
        MensajeBusqueda = "Fotografía agregada desde el celular.";
    }

    public void InicializarConCodigo(string codigo)
    {
        string clean = (codigo ?? string.Empty).Trim();
        CodigoBarras = clean;
        MensajeNoExiste = $"El producto con código '{clean}' no existe en la base de datos.";
        MensajeBusqueda = string.Empty;
        MensajeSinGuardarAviso = string.Empty;
        NotificarContextoFoto();
    }

    [RelayCommand]
    public void SacarFotoConCelular()
    {
        string cleanCode = (CodigoBarras ?? string.Empty).Trim();
        _scannerService.SincronizarCodigoActivoConMovil(
            cleanCode,
            Nombre.Trim(),
            false,
            !string.IsNullOrWhiteSpace(RutaFoto),
            solicitarFoto: true);
        MensajeBusqueda = "Solicitud enviada al celular. Toma la foto en tu teléfono para verla aquí automáticamente.";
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
            if (!string.IsNullOrWhiteSpace(RutaFoto) && !string.IsNullOrWhiteSpace(CodigoBarras))
            {
                _scannerService.SincronizarCodigoActivoConMovil(
                    CodigoBarras.Trim(),
                    Nombre.Trim(),
                    false,
                    true,
                    solicitarFoto: false);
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
            existe: false,
            tieneFoto: false,
            solicitarFoto: false,
            fotoEliminada: true);
        MensajeBusqueda = "Foto quitada. Puedes tomar una nueva desde tu celular o cargarla desde la PC.";
    }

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
