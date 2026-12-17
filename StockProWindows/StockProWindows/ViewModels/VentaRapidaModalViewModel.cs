using System.Globalization;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Microsoft.EntityFrameworkCore;
using Microsoft.Win32;
using StockProWindows.Data;
using StockProWindows.Models;
using StockProWindows.Services;
using Wpf.Ui.Controls;

namespace StockProWindows.ViewModels;

public partial class VentaRapidaModalViewModel : ObservableObject
{
    private readonly AppDbContext _db;
    private readonly IBarcodeLookupService _lookupService;
    private readonly IBarcodeScannerService _scannerService;
    private readonly IMobileWifiScannerService _wifiService;

    [ObservableProperty]
    private Producto producto = new();

    [ObservableProperty]
    private string? rutaFotoProducto;

    partial void OnRutaFotoProductoChanged(string? value) => NotificarContextoFoto();

    private void NotificarContextoFoto()
    {
        _wifiService.ActualizarContextoFotoDesktop(
            canAcceptPhoto: true,
            targetType: "venta-rapida",
            targetLabel: "Venta Rápida",
            barcode: Producto.CodigoBarras ?? string.Empty,
            productName: Producto.Nombre ?? string.Empty,
            hasPhoto: !string.IsNullOrWhiteSpace(RutaFotoProducto));
    }

    [ObservableProperty]
    private string mensajeFoto = string.Empty;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(Subtotal))]
    [NotifyPropertyChangedFor(nameof(GananciaEstimada))]
    [NotifyPropertyChangedFor(nameof(StockRestante))]
    [NotifyPropertyChangedFor(nameof(StockRestanteBajo))]
    [NotifyPropertyChangedFor(nameof(Cambio))]
    [NotifyPropertyChangedFor(nameof(FaltaPorCubrir))]
    [NotifyPropertyChangedFor(nameof(EfectivoInsuficiente))]
    [NotifyPropertyChangedFor(nameof(MontoCambioMostrar))]
    [NotifyPropertyChangedFor(nameof(EtiquetaCambio))]
    [NotifyPropertyChangedFor(nameof(DetalleCambioTexto))]
    private int cantidad = 1;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(Cambio))]
    [NotifyPropertyChangedFor(nameof(FaltaPorCubrir))]
    [NotifyPropertyChangedFor(nameof(EfectivoInsuficiente))]
    [NotifyPropertyChangedFor(nameof(MontoCambioMostrar))]
    [NotifyPropertyChangedFor(nameof(EtiquetaCambio))]
    [NotifyPropertyChangedFor(nameof(DetalleCambioTexto))]
    private decimal pagoRecibido;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(Cambio))]
    [NotifyPropertyChangedFor(nameof(FaltaPorCubrir))]
    [NotifyPropertyChangedFor(nameof(EfectivoInsuficiente))]
    [NotifyPropertyChangedFor(nameof(MontoCambioMostrar))]
    [NotifyPropertyChangedFor(nameof(EtiquetaCambio))]
    [NotifyPropertyChangedFor(nameof(DetalleCambioTexto))]
    private string pagoRecibidoTexto = string.Empty;

    partial void OnPagoRecibidoTextoChanged(string value)
    {
        string limpio = value.Replace("$", "").Replace(",", "").Trim();
        if (string.IsNullOrWhiteSpace(limpio))
        {
            PagoRecibido = 0m;
            return;
        }
        if (decimal.TryParse(limpio, NumberStyles.Any, CultureInfo.InvariantCulture, out decimal parsed) && parsed >= 0m)
        {
            PagoRecibido = parsed;
        }
    }

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(EsPagoEfectivo))]
    [NotifyPropertyChangedFor(nameof(EsPagoTarjeta))]
    [NotifyPropertyChangedFor(nameof(EsPagoNoEfectivo))]
    [NotifyPropertyChangedFor(nameof(BotonEfectivoAppearance))]
    [NotifyPropertyChangedFor(nameof(BotonTarjetaAppearance))]
    [NotifyPropertyChangedFor(nameof(BotonTransferenciaAppearance))]
    [NotifyPropertyChangedFor(nameof(BotonMixtoAppearance))]
    [NotifyPropertyChangedFor(nameof(TextoBotonCobrar))]
    [NotifyPropertyChangedFor(nameof(Cambio))]
    [NotifyPropertyChangedFor(nameof(FaltaPorCubrir))]
    [NotifyPropertyChangedFor(nameof(EfectivoInsuficiente))]
    [NotifyPropertyChangedFor(nameof(MontoCambioMostrar))]
    [NotifyPropertyChangedFor(nameof(EtiquetaCambio))]
    [NotifyPropertyChangedFor(nameof(DetalleCambioTexto))]
    private string metodoPago = "Efectivo";

    public bool EsPagoEfectivo => MetodoPago == "Efectivo";
    public bool EsPagoTarjeta => MetodoPago == "Tarjeta";
    public bool EsPagoNoEfectivo => !EsPagoEfectivo;

    public ControlAppearance BotonEfectivoAppearance => MetodoPago == "Efectivo" ? ControlAppearance.Primary : ControlAppearance.Secondary;
    public ControlAppearance BotonTarjetaAppearance => MetodoPago == "Tarjeta" ? ControlAppearance.Primary : ControlAppearance.Secondary;
    public ControlAppearance BotonTransferenciaAppearance => MetodoPago == "Transferencia" ? ControlAppearance.Primary : ControlAppearance.Secondary;
    public ControlAppearance BotonMixtoAppearance => MetodoPago == "Pago Mixto" ? ControlAppearance.Primary : ControlAppearance.Secondary;
    public string TextoBotonCobrar => $"Cobrar en {MetodoPago}";

    [ObservableProperty]
    private string mensajeError = string.Empty;

    public decimal Subtotal => Cantidad * Producto.PrecioVenta;
    public decimal GananciaEstimada => Cantidad * (Producto.PrecioVenta - Producto.PrecioCosto);
    public int StockRestante => Math.Max(0, Producto.StockActual - Cantidad);
    public bool StockRestanteBajo => StockRestante <= Producto.StockMinimo;
    public decimal Cambio => EsPagoNoEfectivo ? 0m : (PagoRecibido > Subtotal ? PagoRecibido - Subtotal : 0m);
    public decimal FaltaPorCubrir =>
        EsPagoEfectivo && !string.IsNullOrWhiteSpace(PagoRecibidoTexto) && PagoRecibido < Subtotal
            ? Subtotal - PagoRecibido
            : 0m;
    public bool EfectivoInsuficiente => FaltaPorCubrir > 0.001m;
    public decimal MontoCambioMostrar => EfectivoInsuficiente ? FaltaPorCubrir : Cambio;
    public string EtiquetaCambio => EfectivoInsuficiente ? "Falta por cubrir (MXN)" : "Cambio a devolver (MXN)";
    public string DetalleCambioTexto
    {
        get
        {
            if (EsPagoNoEfectivo) return $"Importe exacto ({MetodoPago})";
            if (string.IsNullOrWhiteSpace(PagoRecibidoTexto))
                return "Ingresa con cuánto paga el cliente";
            if (EfectivoInsuficiente)
                return $"Recibido: {PagoRecibido:C2} · Costo: {Subtotal:C2}";
            return $"{PagoRecibido:C2} − {Subtotal:C2} = {Cambio:C2}";
        }
    }

    public bool VentaDirectaRealizada { get; private set; }
    public bool AgregarAlCarritoSolicitado { get; private set; }
    public bool Reabastecido { get; private set; }
    public bool FotoActualizada { get; private set; }

    public event Action<bool>? CerrarSolicitado;

    public VentaRapidaModalViewModel(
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
    }

    public void DesuscribirEventos()
    {
        _scannerService.FotoMovilRecibida -= OnFotoMovilRecibida;
    }

    private void OnFotoMovilRecibida(string rutaRelativa, string? codigoSugerido)
    {
        if (string.IsNullOrWhiteSpace(rutaRelativa))
            return;

        Producto.RutaFoto = rutaRelativa;
        RutaFotoProducto = rutaRelativa;
        FotoActualizada = true;
        MensajeFoto = "Foto agregada desde el celular.";
        _ = GuardarFotoConfirmadaEnDbAsync(rutaRelativa);
    }

    private async Task GuardarFotoConfirmadaEnDbAsync(string rutaRelativa)
    {
        try
        {
            var prodDb = await _db.Productos.FindAsync(Producto.Id);
            if (prodDb is not null)
            {
                prodDb.RutaFoto = rutaRelativa;
                await _db.SaveChangesAsync();
            }
        }
        catch
        {
            // Ignorar si falla persistencia puntual
        }
    }

    public void CargarProducto(Producto prod)
    {
        Producto = prod;
        RutaFotoProducto = prod.RutaFoto;
        MensajeFoto = string.Empty;
        Cantidad = prod.StockActual > 0 ? 1 : 0;
        MetodoPago = "Efectivo";
        PagoRecibido = 0m;
        PagoRecibidoTexto = string.Empty;
        MensajeError = prod.StockActual <= 0
            ? "Sin existencias en inventario. Puedes reabastecer stock desde esta ventana."
            : string.Empty;
        NotificarContextoFoto();
    }

    [RelayCommand]
    public void SacarFotoConCelular()
    {
        _scannerService.SincronizarCodigoActivoConMovil(
            Producto.CodigoBarras,
            Producto.Nombre,
            true,
            !string.IsNullOrWhiteSpace(RutaFotoProducto),
            solicitarFoto: true);
        MensajeFoto = $"Solicitud enviada al celular para '{Producto.Nombre}'. Toma la foto en tu teléfono para actualizarla aquí.";
    }

    [RelayCommand]
    public void SeleccionarMetodoPago(string metodo)
    {
        MetodoPago = PosViewModel.NormalizarMetodoPago(metodo);
        if (EsPagoNoEfectivo)
        {
            PagoRecibido = Subtotal;
            PagoRecibidoTexto = Subtotal.ToString("0.00", CultureInfo.InvariantCulture);
        }
        else if (PagoRecibidoTexto == Subtotal.ToString("0.00", CultureInfo.InvariantCulture))
        {
            PagoRecibido = 0m;
            PagoRecibidoTexto = string.Empty;
        }
        MensajeError = string.Empty;
    }

    [RelayCommand]
    public void FijarEfectivo(string montoTexto)
    {
        MetodoPago = "Efectivo";
        if (string.Equals(montoTexto, "Exacto", StringComparison.OrdinalIgnoreCase))
        {
            PagoRecibidoTexto = Subtotal.ToString("0.00", CultureInfo.InvariantCulture);
            MensajeError = string.Empty;
            return;
        }
        if (decimal.TryParse(montoTexto, NumberStyles.Any, CultureInfo.InvariantCulture, out decimal valor) && valor >= 0m)
        {
            PagoRecibidoTexto = valor.ToString("0.##", CultureInfo.InvariantCulture);
            MensajeError = string.Empty;
        }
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
        MensajeFoto = "Foto actualizada correctamente.";
        _scannerService.SincronizarCodigoActivoConMovil(
            Producto.CodigoBarras,
            Producto.Nombre,
            true,
            true,
            solicitarFoto: false);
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
        if (EsPagoNoEfectivo)
            PagoRecibidoTexto = Subtotal.ToString("0.00", CultureInfo.InvariantCulture);
    }

    [RelayCommand]
    public void DisminuirCantidad()
    {
        if (Cantidad <= 1) return;
        MensajeError = string.Empty;
        Cantidad -= 1;
        if (EsPagoNoEfectivo)
            PagoRecibidoTexto = Subtotal.ToString("0.00", CultureInfo.InvariantCulture);
    }

    [RelayCommand]
    public async Task CobrarVentaDirectaAsync()
    {
        if (Cantidad <= 0)
        {
            MensajeError = "La cantidad debe ser mayor a 0.";
            return;
        }

        if (EsPagoEfectivo && !string.IsNullOrWhiteSpace(PagoRecibidoTexto) && PagoRecibido + 0.001m < Subtotal)
        {
            MensajeError = $"El efectivo recibido ({PagoRecibido:C2}) es menor al total ({Subtotal:C2}).";
            return;
        }

        var prodDb = await _db.Productos.FindAsync(Producto.Id);
        if (prodDb is null || Cantidad > prodDb.StockActual)
        {
            MensajeError = $"Stock insuficiente. Disponible real: {prodDb?.StockActual ?? 0}.";
            return;
        }

        int maxId = await _db.MovimientosVenta.Select(m => (int?)m.Id).MaxAsync() ?? 0;
        string folio = $"V-{maxId + 1:D5}";
        bool hayEfectivoCapturado = !string.IsNullOrWhiteSpace(PagoRecibidoTexto);
        decimal recibido = EsPagoNoEfectivo ? Subtotal : (hayEfectivoCapturado ? PagoRecibido : Subtotal);
        decimal cambio = EsPagoNoEfectivo ? 0m : Math.Max(0m, recibido - Subtotal);
        PagoRecibido = recibido;

        prodDb.StockActual -= Cantidad;
        prodDb.VendidosTotales += Cantidad;

        decimal ganancia = (prodDb.PrecioVenta - prodDb.PrecioCosto) * Cantidad;
        _db.MovimientosVenta.Add(new MovimientoVenta
        {
            ProductoId = prodDb.Id,
            CantidadVendida = Cantidad,
            PrecioUnitario = prodDb.PrecioVenta,
            Ganancia = ganancia,
            FechaHora = DateTime.Now,
            MetodoPago = MetodoPago,
            FolioVenta = folio,
            MontoRecibido = recibido,
            CambioEntregado = cambio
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
