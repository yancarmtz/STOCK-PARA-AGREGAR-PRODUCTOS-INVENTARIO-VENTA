using System.Collections.ObjectModel;
using System.Globalization;
using System.IO;
using System.Windows;
using System.Windows.Media.Imaging;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using StockProWindows.Data;
using StockProWindows.Models;
using StockProWindows.Services;
using StockProWindows.Views;
using Wpf.Ui.Controls;

namespace StockProWindows.ViewModels;

public class VentaRegistradaItem
{
    public string Folio { get; init; } = string.Empty;
    public DateTime FechaHora { get; init; }
    public string ProductosResumen { get; init; } = string.Empty;
    public string MetodoPago { get; init; } = "Efectivo";
    public decimal Total { get; init; }
    public decimal MontoRecibido { get; init; }
    public decimal CambioEntregado { get; init; }
    public decimal Ganancia { get; init; }
    public List<int> MovimientoIds { get; init; } = [];
    public string DetalleRecibidoCambio => MetodoPago switch
    {
        "Tarjeta" => "Tarjeta · Pago exacto",
        "Transferencia" => "Transferencia · Pago exacto",
        "Pago Mixto" => CambioEntregado > 0m || MontoRecibido > Total
            ? $"Pago Mixto · Pagó con: {MontoRecibido:C2} · Cambio regresado: {CambioEntregado:C2}"
            : "Pago Mixto · Total cubierto",
        _ => $"Pagó con: {MontoRecibido:C2} · Cambio regresado: {CambioEntregado:C2}"
    };
}

public class HistorialCajaItem
{
    public int Id { get; init; }
    public DateTime FechaApertura { get; init; }
    public DateTime? FechaCierre { get; init; }
    public decimal FondoInicial { get; init; }
    public decimal VentasEfectivo { get; init; }
    public decimal VentasTarjeta { get; init; }
    public decimal VentasTransferencia { get; init; }
    public decimal VentasMixto { get; init; }
    public decimal GastosTotal { get; init; }
    public decimal EfectivoEsperado { get; init; }
    public string Observaciones { get; init; } = string.Empty;
    public string FechaCierreTexto => FechaCierre.HasValue ? FechaCierre.Value.ToString("dd/MM/yy HH:mm") : "—";
    public string TurnoTexto => $"#{Id}";
}

public partial class CartItemViewModel : ObservableObject
{
    public Producto Producto { get; }

    [ObservableProperty]
    private string? rutaFoto;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(Subtotal))]
    [NotifyPropertyChangedFor(nameof(TieneMultiplesUnidades))]
    [NotifyPropertyChangedFor(nameof(EtiquetaMultiplesUnidades))]
    private int cantidad;

    public decimal Subtotal => Cantidad * Producto.PrecioVenta;
    public bool TieneMultiplesUnidades => Cantidad > 1;
    public string EtiquetaMultiplesUnidades => $"{Cantidad} iguales";

    public CartItemViewModel(Producto producto, int cantidad = 1)
    {
        Producto = producto;
        RutaFoto = producto.RutaFoto;
        Cantidad = cantidad;
    }
}

public partial class PosViewModel : ObservableObject
{
    private readonly AppDbContext _db;
    private readonly IBarcodeScannerService _scannerService;
    private readonly IMobileWifiScannerService _wifiService;
    private readonly IServiceProvider _serviceProvider;

    private List<VentaRegistradaItem> _todasVentasHistorial = [];
    private readonly HashSet<int> _productosRepetidosConfirmados = [];

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(EsSubTabPos))]
    [NotifyPropertyChangedFor(nameof(EsSubTabCaja))]
    [NotifyPropertyChangedFor(nameof(EsSubTabHistorial))]
    [NotifyPropertyChangedFor(nameof(EsSubTabResumen))]
    [NotifyPropertyChangedFor(nameof(EsSubTabCorte))]
    [NotifyPropertyChangedFor(nameof(TabPosAppearance))]
    [NotifyPropertyChangedFor(nameof(TabCajaAppearance))]
    [NotifyPropertyChangedFor(nameof(TabHistorialAppearance))]
    [NotifyPropertyChangedFor(nameof(TabResumenAppearance))]
    [NotifyPropertyChangedFor(nameof(TabCorteAppearance))]
    private string subTabActiva = "POS";

    public bool EsSubTabPos => SubTabActiva == "POS";
    public bool EsSubTabCaja => SubTabActiva == "Caja";
    public bool EsSubTabHistorial => SubTabActiva == "Historial";
    public bool EsSubTabResumen => SubTabActiva == "Resumen";
    public bool EsSubTabCorte => SubTabActiva == "Corte";
    public ControlAppearance TabPosAppearance => EsSubTabPos ? ControlAppearance.Primary : ControlAppearance.Secondary;
    public ControlAppearance TabCajaAppearance => EsSubTabCaja ? ControlAppearance.Primary : ControlAppearance.Secondary;
    public ControlAppearance TabHistorialAppearance => EsSubTabHistorial ? ControlAppearance.Primary : ControlAppearance.Secondary;
    public ControlAppearance TabResumenAppearance => EsSubTabResumen ? ControlAppearance.Primary : ControlAppearance.Secondary;
    public ControlAppearance TabCorteAppearance => EsSubTabCorte ? ControlAppearance.Primary : ControlAppearance.Secondary;

    // Resumen de Ventas (movido desde Inicio)
    [ObservableProperty]
    private decimal resumenVentasDelDia;

    [ObservableProperty]
    private int resumenUnidadesHoy;

    [ObservableProperty]
    private decimal resumenVentasDelMes;

    [ObservableProperty]
    private decimal resumenGananciaDelMes;

    [ObservableProperty]
    private decimal resumenValorInventario;

    [ObservableProperty]
    private int resumenProductosStockBajo;

    [ObservableProperty]
    private decimal resumenGananciaNeta;

    [ObservableProperty]
    private decimal resumenVentasTotales;

    // Corte de Ventas / Historial por periodo (movido desde Inicio)
    private List<MovimientoVenta> _todosMovimientosCorte = [];
    public ObservableCollection<MovimientoVenta> MovimientosCorteFiltrados { get; } = [];
    public IReadOnlyList<string> PeriodosFiltroCorte { get; } = ["Hoy", "Este Mes", "Todo"];

    [ObservableProperty]
    private string filtroPeriodoCorte = "Hoy";

    [ObservableProperty]
    private decimal corteIngresosPeriodo;

    [ObservableProperty]
    private decimal corteEfectivoPeriodo;

    [ObservableProperty]
    private decimal corteTarjetaPeriodo;

    [ObservableProperty]
    private int corteUnidadesPeriodo;

    [ObservableProperty]
    private decimal corteGananciaPeriodo;

    partial void OnFiltroPeriodoCorteChanged(string value) => FiltrarCorteVentas();

    [ObservableProperty]
    private string textoBusquedaHistorial = string.Empty;

    public IReadOnlyList<string> PeriodosFiltroHistorial { get; } = ["Todos", "Hoy", "Últimos 7 días", "Este Mes"];

    [ObservableProperty]
    private string filtroPeriodoHistorial = "Todos";

    partial void OnTextoBusquedaHistorialChanged(string value) => FiltrarHistorialVentas();
    partial void OnFiltroPeriodoHistorialChanged(string value) => FiltrarHistorialVentas();

    // Control de Caja
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(CajaCerrada))]
    private bool cajaAbierta = true;

    public bool CajaCerrada => !CajaAbierta;

    [ObservableProperty]
    private int cajaSesionActivaId;

    [ObservableProperty]
    private string fondoInicialInput = "500";

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(CajaEfectivoEsperado))]
    [NotifyPropertyChangedFor(nameof(DiferenciaArqueo))]
    [NotifyPropertyChangedFor(nameof(EtiquetaDiferenciaArqueo))]
    [NotifyPropertyChangedFor(nameof(MontoDiferenciaTexto))]
    [NotifyPropertyChangedFor(nameof(HayCuadreExactoCaja))]
    [NotifyPropertyChangedFor(nameof(HaySobranteCaja))]
    [NotifyPropertyChangedFor(nameof(HayFaltanteCaja))]
    private decimal cajaFondoInicial;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(CajaEfectivoEsperado))]
    [NotifyPropertyChangedFor(nameof(DiferenciaArqueo))]
    [NotifyPropertyChangedFor(nameof(EtiquetaDiferenciaArqueo))]
    [NotifyPropertyChangedFor(nameof(MontoDiferenciaTexto))]
    [NotifyPropertyChangedFor(nameof(HayCuadreExactoCaja))]
    [NotifyPropertyChangedFor(nameof(HaySobranteCaja))]
    [NotifyPropertyChangedFor(nameof(HayFaltanteCaja))]
    private decimal cajaVentasEfectivo;

    [ObservableProperty]
    private decimal cajaVentasTarjeta;

    [ObservableProperty]
    private decimal cajaVentasTransferencia;

    [ObservableProperty]
    private decimal cajaVentasMixto;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(CajaEfectivoEsperado))]
    [NotifyPropertyChangedFor(nameof(DiferenciaArqueo))]
    [NotifyPropertyChangedFor(nameof(EtiquetaDiferenciaArqueo))]
    [NotifyPropertyChangedFor(nameof(MontoDiferenciaTexto))]
    [NotifyPropertyChangedFor(nameof(HayCuadreExactoCaja))]
    [NotifyPropertyChangedFor(nameof(HaySobranteCaja))]
    [NotifyPropertyChangedFor(nameof(HayFaltanteCaja))]
    private decimal cajaGastosTotal;

    [ObservableProperty]
    private string cajaFechaAperturaTexto = string.Empty;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(HayUltimoCierreCaja))]
    private string cajaUltimoCierreTexto = string.Empty;

    public bool HayUltimoCierreCaja => !string.IsNullOrWhiteSpace(CajaUltimoCierreTexto);

    public decimal CajaEfectivoEsperado => Math.Max(0m, CajaFondoInicial + CajaVentasEfectivo - CajaGastosTotal);

    [ObservableProperty]
    private string efectivoContadoTexto = string.Empty;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(DiferenciaArqueo))]
    [NotifyPropertyChangedFor(nameof(EtiquetaDiferenciaArqueo))]
    [NotifyPropertyChangedFor(nameof(MontoDiferenciaTexto))]
    [NotifyPropertyChangedFor(nameof(HayCuadreExactoCaja))]
    [NotifyPropertyChangedFor(nameof(HaySobranteCaja))]
    [NotifyPropertyChangedFor(nameof(HayFaltanteCaja))]
    private decimal efectivoContadoMonto;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(DiferenciaArqueo))]
    [NotifyPropertyChangedFor(nameof(EtiquetaDiferenciaArqueo))]
    [NotifyPropertyChangedFor(nameof(MontoDiferenciaTexto))]
    [NotifyPropertyChangedFor(nameof(HayCuadreExactoCaja))]
    [NotifyPropertyChangedFor(nameof(HaySobranteCaja))]
    [NotifyPropertyChangedFor(nameof(HayFaltanteCaja))]
    private bool hayEfectivoContado;

    partial void OnEfectivoContadoTextoChanged(string value)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            HayEfectivoContado = false;
            EfectivoContadoMonto = 0m;
            return;
        }

        string clean = value.Replace("$", "").Replace(",", "").Trim();
        if (decimal.TryParse(clean, NumberStyles.Any, CultureInfo.InvariantCulture, out decimal parsed) && parsed >= 0m)
        {
            EfectivoContadoMonto = Math.Round(parsed, 2);
            HayEfectivoContado = true;
        }
        else
        {
            HayEfectivoContado = false;
            EfectivoContadoMonto = 0m;
        }
    }

    public decimal DiferenciaArqueo => Math.Round(EfectivoContadoMonto - CajaEfectivoEsperado, 2);
    public bool HayCuadreExactoCaja => HayEfectivoContado && DiferenciaArqueo == 0m;
    public bool HaySobranteCaja => HayEfectivoContado && DiferenciaArqueo > 0m;
    public bool HayFaltanteCaja => HayEfectivoContado && DiferenciaArqueo < 0m;

    public string EtiquetaDiferenciaArqueo => !HayEfectivoContado
        ? string.Empty
        : DiferenciaArqueo == 0m
            ? "Cuadre exacto"
            : DiferenciaArqueo > 0m
                ? "Sobrante en caja"
                : "Faltante en caja";

    public string MontoDiferenciaTexto => !HayEfectivoContado
        ? string.Empty
        : DiferenciaArqueo == 0m
            ? "$0.00 MXN"
            : DiferenciaArqueo > 0m
                ? $"+{DiferenciaArqueo:C2} MXN"
                : $"-{Math.Abs(DiferenciaArqueo):C2} MXN";

    [ObservableProperty]
    private string gastoDescripcion = string.Empty;

    [ObservableProperty]
    private string gastoMontoTexto = "50";

    [ObservableProperty]
    private string observacionesCierre = string.Empty;

    [ObservableProperty]
    private string mensajeCaja = string.Empty;

    [ObservableProperty]
    private bool esErrorCaja;

    [ObservableProperty]
    private string mensajeHistorial = string.Empty;

    [ObservableProperty]
    private bool esErrorHistorial;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(SinHistorialCierresCaja))]
    private bool hayHistorialCierresCaja;

    public bool SinHistorialCierresCaja => !HayHistorialCierresCaja;

    public ObservableCollection<GastoCaja> GastosCajaLista { get; } = [];
    public ObservableCollection<HistorialCajaItem> HistorialCierresCaja { get; } = [];
    public ObservableCollection<VentaRegistradaItem> HistorialVentasFiltradas { get; } = [];

    [ObservableProperty]
    private string codigoEscaneado = string.Empty;

    [ObservableProperty]
    private bool modoReabastecer;

    [ObservableProperty]
    private bool abrirPantallaAlEscanear = false;

    [ObservableProperty]
    private EscanerDetectado? escanerSeleccionado;

    [ObservableProperty]
    private string estadoEscaner = "Escáner listo en toda la aplicación";

    [ObservableProperty]
    private BitmapImage? qrMovilImagen;

    [ObservableProperty]
    private string urlMovilQr = string.Empty;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(CambioCarrito))]
    [NotifyPropertyChangedFor(nameof(FaltaPorCubrir))]
    [NotifyPropertyChangedFor(nameof(EfectivoInsuficiente))]
    [NotifyPropertyChangedFor(nameof(EfectivoRequeridoMixto))]
    [NotifyPropertyChangedFor(nameof(MixtoOtroExcedeTotal))]
    [NotifyPropertyChangedFor(nameof(MontoCambioMostrar))]
    [NotifyPropertyChangedFor(nameof(EtiquetaCambio))]
    [NotifyPropertyChangedFor(nameof(DetalleCambioTexto))]
    [NotifyPropertyChangedFor(nameof(DetalleRestanteMixto))]
    [NotifyPropertyChangedFor(nameof(EtiquetaMontoEfectivo))]
    [NotifyPropertyChangedFor(nameof(PagoRecibidoMostrarCarrito))]
    private decimal totalCarrito;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(CambioCarrito))]
    [NotifyPropertyChangedFor(nameof(FaltaPorCubrir))]
    [NotifyPropertyChangedFor(nameof(EfectivoInsuficiente))]
    [NotifyPropertyChangedFor(nameof(MontoCambioMostrar))]
    [NotifyPropertyChangedFor(nameof(EtiquetaCambio))]
    [NotifyPropertyChangedFor(nameof(DetalleCambioTexto))]
    [NotifyPropertyChangedFor(nameof(PagoRecibidoMostrarCarrito))]
    private decimal pagoRecibidoCarrito;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(CambioCarrito))]
    [NotifyPropertyChangedFor(nameof(FaltaPorCubrir))]
    [NotifyPropertyChangedFor(nameof(EfectivoInsuficiente))]
    [NotifyPropertyChangedFor(nameof(MontoCambioMostrar))]
    [NotifyPropertyChangedFor(nameof(EtiquetaCambio))]
    [NotifyPropertyChangedFor(nameof(DetalleCambioTexto))]
    [NotifyPropertyChangedFor(nameof(PagoRecibidoMostrarCarrito))]
    private string pagoRecibidoTexto = string.Empty;

    partial void OnPagoRecibidoTextoChanged(string value)
    {
        string limpio = value.Replace("$", "").Replace(",", "").Trim();
        if (string.IsNullOrWhiteSpace(limpio))
        {
            PagoRecibidoCarrito = 0m;
            return;
        }
        if (decimal.TryParse(limpio, NumberStyles.Any, CultureInfo.InvariantCulture, out decimal parsed) && parsed >= 0m)
        {
            PagoRecibidoCarrito = parsed;
        }
    }

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(EfectivoRequeridoMixto))]
    [NotifyPropertyChangedFor(nameof(MixtoOtroExcedeTotal))]
    [NotifyPropertyChangedFor(nameof(CambioCarrito))]
    [NotifyPropertyChangedFor(nameof(FaltaPorCubrir))]
    [NotifyPropertyChangedFor(nameof(EfectivoInsuficiente))]
    [NotifyPropertyChangedFor(nameof(MontoCambioMostrar))]
    [NotifyPropertyChangedFor(nameof(EtiquetaCambio))]
    [NotifyPropertyChangedFor(nameof(DetalleCambioTexto))]
    [NotifyPropertyChangedFor(nameof(DetalleRestanteMixto))]
    private decimal mixtoOtroMonto;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(EfectivoRequeridoMixto))]
    [NotifyPropertyChangedFor(nameof(MixtoOtroExcedeTotal))]
    [NotifyPropertyChangedFor(nameof(CambioCarrito))]
    [NotifyPropertyChangedFor(nameof(FaltaPorCubrir))]
    [NotifyPropertyChangedFor(nameof(EfectivoInsuficiente))]
    [NotifyPropertyChangedFor(nameof(MontoCambioMostrar))]
    [NotifyPropertyChangedFor(nameof(EtiquetaCambio))]
    [NotifyPropertyChangedFor(nameof(DetalleCambioTexto))]
    [NotifyPropertyChangedFor(nameof(DetalleRestanteMixto))]
    private string mixtoOtroTexto = string.Empty;

    partial void OnMixtoOtroTextoChanged(string value)
    {
        string limpio = value.Replace("$", "").Replace(",", "").Trim();
        if (string.IsNullOrWhiteSpace(limpio))
        {
            MixtoOtroMonto = 0m;
            return;
        }
        if (decimal.TryParse(limpio, NumberStyles.Any, CultureInfo.InvariantCulture, out decimal parsed) && parsed >= 0m)
        {
            MixtoOtroMonto = parsed;
        }
    }

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(EsPagoEfectivo))]
    [NotifyPropertyChangedFor(nameof(EsPagoTarjeta))]
    [NotifyPropertyChangedFor(nameof(EsPagoTransferencia))]
    [NotifyPropertyChangedFor(nameof(EsPagoMixto))]
    [NotifyPropertyChangedFor(nameof(EsPagoConEfectivo))]
    [NotifyPropertyChangedFor(nameof(EsPagoNoEfectivo))]
    [NotifyPropertyChangedFor(nameof(BotonEfectivoAppearance))]
    [NotifyPropertyChangedFor(nameof(BotonTarjetaAppearance))]
    [NotifyPropertyChangedFor(nameof(BotonTransferenciaAppearance))]
    [NotifyPropertyChangedFor(nameof(BotonMixtoAppearance))]
    [NotifyPropertyChangedFor(nameof(TextoBotonCobrar))]
    [NotifyPropertyChangedFor(nameof(MensajeMetodoNoEfectivo))]
    [NotifyPropertyChangedFor(nameof(EtiquetaMontoEfectivo))]
    [NotifyPropertyChangedFor(nameof(EfectivoRequeridoMixto))]
    [NotifyPropertyChangedFor(nameof(MixtoOtroExcedeTotal))]
    [NotifyPropertyChangedFor(nameof(DetalleRestanteMixto))]
    [NotifyPropertyChangedFor(nameof(CambioCarrito))]
    [NotifyPropertyChangedFor(nameof(FaltaPorCubrir))]
    [NotifyPropertyChangedFor(nameof(EfectivoInsuficiente))]
    [NotifyPropertyChangedFor(nameof(MontoCambioMostrar))]
    [NotifyPropertyChangedFor(nameof(EtiquetaCambio))]
    [NotifyPropertyChangedFor(nameof(DetalleCambioTexto))]
    [NotifyPropertyChangedFor(nameof(PagoRecibidoMostrarCarrito))]
    private string metodoPago = "Efectivo";

    public decimal PagoRecibidoMostrarCarrito =>
        EsPagoNoEfectivo || string.IsNullOrWhiteSpace(PagoRecibidoTexto)
            ? TotalCarrito
            : (EsPagoMixto ? MixtoOtroMonto + PagoRecibidoCarrito : PagoRecibidoCarrito);

    public bool EsPagoEfectivo => MetodoPago == "Efectivo";
    public bool EsPagoTarjeta => MetodoPago == "Tarjeta";
    public bool EsPagoTransferencia => MetodoPago == "Transferencia";
    public bool EsPagoMixto => MetodoPago == "Pago Mixto";
    public bool EsPagoConEfectivo => EsPagoEfectivo || EsPagoMixto;
    public bool EsPagoNoEfectivo => !EsPagoConEfectivo;

    public decimal EfectivoRequeridoMixto => Math.Max(0m, TotalCarrito - MixtoOtroMonto);
    public bool MixtoOtroExcedeTotal =>
        EsPagoMixto && !string.IsNullOrWhiteSpace(MixtoOtroTexto) && MixtoOtroMonto > TotalCarrito + 0.001m;

    public string EtiquetaMontoEfectivo =>
        EsPagoMixto ? "Efectivo recibido (MXN)" : "¿Con cuánto paga el cliente? (MXN)";

    public string DetalleRestanteMixto =>
        MixtoOtroExcedeTotal
            ? $"Excede el total de {TotalCarrito:C2} MXN"
            : $"Restante en efectivo: {EfectivoRequeridoMixto:C2} MXN";

    public ControlAppearance BotonEfectivoAppearance => EsPagoEfectivo ? ControlAppearance.Primary : ControlAppearance.Secondary;
    public ControlAppearance BotonTarjetaAppearance => EsPagoTarjeta ? ControlAppearance.Primary : ControlAppearance.Secondary;
    public ControlAppearance BotonTransferenciaAppearance => EsPagoTransferencia ? ControlAppearance.Primary : ControlAppearance.Secondary;
    public ControlAppearance BotonMixtoAppearance => EsPagoMixto ? ControlAppearance.Primary : ControlAppearance.Secondary;
    public string TextoBotonCobrar => $"Cobrar en {MetodoPago} y Registrar Venta";

    public string MensajeMetodoNoEfectivo => MetodoPago switch
    {
        "Tarjeta" => "Cobro con Tarjeta: se registrará el importe exacto del total sin cambio.",
        "Transferencia" => "Transferencia bancaria: se registrará el importe exacto del total recibido.",
        _ => string.Empty
    };

    public decimal CambioCarrito => EsPagoNoEfectivo
        ? 0m
        : EsPagoMixto
            ? (MixtoOtroExcedeTotal
                ? 0m
                : (!string.IsNullOrWhiteSpace(PagoRecibidoTexto) && PagoRecibidoCarrito > EfectivoRequeridoMixto
                    ? PagoRecibidoCarrito - EfectivoRequeridoMixto
                    : 0m))
            : (PagoRecibidoCarrito > TotalCarrito ? PagoRecibidoCarrito - TotalCarrito : 0m);

    public decimal FaltaPorCubrir => EsPagoEfectivo
        ? (!string.IsNullOrWhiteSpace(PagoRecibidoTexto) && PagoRecibidoCarrito < TotalCarrito
            ? TotalCarrito - PagoRecibidoCarrito
            : 0m)
        : (EsPagoMixto && !MixtoOtroExcedeTotal && !string.IsNullOrWhiteSpace(PagoRecibidoTexto) && PagoRecibidoCarrito < EfectivoRequeridoMixto
            ? EfectivoRequeridoMixto - PagoRecibidoCarrito
            : 0m);

    public bool EfectivoInsuficiente => MixtoOtroExcedeTotal || FaltaPorCubrir > 0.001m;

    public decimal MontoCambioMostrar => MixtoOtroExcedeTotal ? 0m : (FaltaPorCubrir > 0.001m ? FaltaPorCubrir : CambioCarrito);

    public string EtiquetaCambio => MixtoOtroExcedeTotal
        ? "Monto inválido:"
        : (FaltaPorCubrir > 0.001m ? "Falta por pagar:" : "Cambio a devolver:");

    public string DetalleCambioTexto
    {
        get
        {
            if (EsPagoNoEfectivo)
                return $"Cobro exacto en {MetodoPago} (sin cambio).";
            if (EsPagoMixto)
            {
                if (MixtoOtroExcedeTotal)
                    return $"Reduce la parte con Tarjeta/Transferencia a máximo {TotalCarrito:C2}.";
                if (string.IsNullOrWhiteSpace(PagoRecibidoTexto) && string.IsNullOrWhiteSpace(MixtoOtroTexto))
                    return "Ingresa la parte en Tarjeta/Transferencia y el efectivo recibido para calcular y registrar el cambio.";
                if (string.IsNullOrWhiteSpace(PagoRecibidoTexto))
                    return $"Restante en efectivo: {EfectivoRequeridoMixto:C2}. Ingresa con cuánto paga en efectivo.";
                if (FaltaPorCubrir > 0.001m)
                    return $"Efectivo recibido: {PagoRecibidoCarrito:C2} · Restante efectivo: {EfectivoRequeridoMixto:C2}";
                return $"{PagoRecibidoCarrito:C2} efectivo − {EfectivoRequeridoMixto:C2} restante = {CambioCarrito:C2} de cambio";
            }
            if (string.IsNullOrWhiteSpace(PagoRecibidoTexto))
                return TotalCarrito > 0m
                    ? $"Ingresa o elige el billete del cliente (Costo: {TotalCarrito:C2})."
                    : "Agrega productos al carrito para calcular el cambio.";
            if (EfectivoInsuficiente)
                return $"Recibido: {PagoRecibidoCarrito:C2} · Costo total: {TotalCarrito:C2}";
            return $"{PagoRecibidoCarrito:C2} recibido − {TotalCarrito:C2} costo = {CambioCarrito:C2} de cambio";
        }
    }

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(HayProductosEnCarrito))]
    private int totalUnidadesCarrito;

    public bool HayProductosEnCarrito => TotalUnidadesCarrito > 0;

    [ObservableProperty]
    private string mensajeAlerta = string.Empty;

    [ObservableProperty]
    private bool esAlertaError;

    public ObservableCollection<EscanerDetectado> EscaneresDetectados { get; } = [];
    public ObservableCollection<CartItemViewModel> Carrito { get; } = [];
    public ObservableCollection<VentaRegistradaItem> VentasRegistradas { get; } = [];

    public event Action? VentaCompletada;
    public event Action<string>? ProductoNoRegistradoDetectado;

    public PosViewModel(
        AppDbContext db,
        IBarcodeScannerService scannerService,
        IMobileWifiScannerService wifiService,
        IServiceProvider serviceProvider)
    {
        _db = db;
        _scannerService = scannerService;
        _wifiService = wifiService;
        _serviceProvider = serviceProvider;

        _scannerService.DispositivosActualizados += ActualizarListaEscaneres;
        _scannerService.DispositivosUniversalesActualizados += SincronizarEstadoDesdeDispositivosUniversales;
        _scannerService.EstadoCambiado += msg => EjecutarEnUi(() => EstadoEscaner = msg);
        _wifiService.RedActualizada += () => EjecutarEnUi(ActualizarQrMovil);

        ActualizarQrMovil();
        DetectarEscaneresSilencioso();
        _ = CargarVentasRegistradasAsync();
        _ = CargarCajaAsync();
    }

    private string _ultimoUrlQrPos = string.Empty;
    private int _escaneoSilenciosoEnCurso;

    public void ActualizarQrMovil()
    {
        try
        {
            string baseUrl = _wifiService.HttpsActivo
                ? _wifiService.UrlEmparejamientoHttps
                : _wifiService.UrlEmparejamientoHttp;
            if (string.IsNullOrWhiteSpace(baseUrl))
            {
                _ultimoUrlQrPos = string.Empty;
                UrlMovilQr = string.Empty;
                QrMovilImagen = null;
                return;
            }

            string urlPos = baseUrl.Contains("mode=pos", StringComparison.OrdinalIgnoreCase)
                ? baseUrl
                : $"{baseUrl}{(baseUrl.Contains('?') ? "&" : "?")}mode=pos";

            if (string.Equals(_ultimoUrlQrPos, urlPos, StringComparison.Ordinal) && QrMovilImagen is not null)
                return;

            UrlMovilQr = urlPos;
            _ultimoUrlQrPos = urlPos;

            byte[] png = _wifiService.GenerarQrEmparejamientoPng(urlPos);
            using var ms = new MemoryStream(png);
            var bmp = new BitmapImage();
            bmp.BeginInit();
            bmp.CacheOption = BitmapCacheOption.OnLoad;
            bmp.StreamSource = ms;
            bmp.EndInit();
            bmp.Freeze();
            QrMovilImagen = bmp;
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
            "Caja" => "Caja",
            "Historial" => "Historial",
            "Resumen" => "Resumen",
            "Corte" => "Corte",
            _ => "POS"
        };

        if (SubTabActiva == "Caja")
            await CargarCajaAsync();
        else if (SubTabActiva is "Historial" or "Resumen" or "Corte")
            await CargarVentasRegistradasAsync();
    }

    public async Task CargarCajaAsync()
    {
        try
        {
            var cerradas = await _db.CajaSesiones
                .Where(c => c.Estado == "Cerrada")
                .OrderByDescending(c => c.FechaCierre ?? c.FechaApertura)
                .ThenByDescending(c => c.Id)
                .Take(30)
                .AsNoTracking()
                .ToListAsync();

            HistorialCierresCaja.Clear();
            foreach (var c in cerradas)
            {
                HistorialCierresCaja.Add(new HistorialCajaItem
                {
                    Id = c.Id,
                    FechaApertura = c.FechaApertura,
                    FechaCierre = c.FechaCierre,
                    FondoInicial = c.FondoInicial,
                    VentasEfectivo = c.VentasEfectivoTotal,
                    VentasTarjeta = c.VentasTarjetaTotal,
                    VentasTransferencia = c.VentasTransferenciaTotal,
                    VentasMixto = c.VentasMixtoTotal,
                    GastosTotal = c.GastosTotal,
                    EfectivoEsperado = Math.Max(0m, c.FondoInicial + c.VentasEfectivoTotal - c.GastosTotal),
                    Observaciones = c.ObservacionesCierre
                });
            }
            HayHistorialCierresCaja = HistorialCierresCaja.Count > 0;

            var ultimoCierre = cerradas.FirstOrDefault()?.FechaCierre;
            CajaUltimoCierreTexto = ultimoCierre.HasValue
                ? $"Último cierre: {ultimoCierre.Value:dd/MM/yyyy HH:mm}"
                : string.Empty;

            var sesionAbierta = await _db.CajaSesiones
                .OrderByDescending(c => c.Id)
                .FirstOrDefaultAsync(c => c.Estado == "Abierta");

            if (sesionAbierta is null)
            {
                CajaAbierta = false;
                CajaSesionActivaId = 0;
                CajaFechaAperturaTexto = string.Empty;
                CajaFondoInicial = 0m;
                CajaVentasEfectivo = 0m;
                CajaVentasTarjeta = 0m;
                CajaVentasTransferencia = 0m;
                CajaVentasMixto = 0m;
                CajaGastosTotal = 0m;
                GastosCajaLista.Clear();
                return;
            }

            CajaAbierta = true;
            CajaSesionActivaId = sesionAbierta.Id;
            CajaFechaAperturaTexto = $"Turno #{sesionAbierta.Id} · Abierta el {sesionAbierta.FechaApertura:dd/MM/yyyy HH:mm}";
            CajaFondoInicial = sesionAbierta.FondoInicial;
            CajaVentasEfectivo = sesionAbierta.VentasEfectivoTotal;
            CajaVentasTarjeta = sesionAbierta.VentasTarjetaTotal;
            CajaVentasTransferencia = sesionAbierta.VentasTransferenciaTotal;
            CajaVentasMixto = sesionAbierta.VentasMixtoTotal;

            var gastos = await _db.GastosCaja
                .Where(g => g.CajaSesionId == sesionAbierta.Id)
                .OrderByDescending(g => g.FechaHora)
                .AsNoTracking()
                .ToListAsync();

            GastosCajaLista.Clear();
            foreach (var g in gastos)
                GastosCajaLista.Add(g);

            CajaGastosTotal = gastos.Sum(g => g.Monto);
        }
        catch
        {
            // Ignorar si las tablas aún no están creadas
        }
    }

    private async Task AcumularVentaEnCajaAsync(string metodo, decimal monto, decimal efectivoMixtoNeto = 0m)
    {
        if (monto <= 0m) return;
        var sesion = await _db.CajaSesiones
            .OrderByDescending(c => c.Id)
            .FirstOrDefaultAsync(c => c.Estado == "Abierta");
        if (sesion is null) return;

        switch (NormalizarMetodoPago(metodo))
        {
            case "Tarjeta":
                sesion.VentasTarjetaTotal += monto;
                break;
            case "Transferencia":
                sesion.VentasTransferenciaTotal += monto;
                break;
            case "Pago Mixto":
                decimal parteEfectivo = Math.Clamp(efectivoMixtoNeto, 0m, monto);
                sesion.VentasEfectivoTotal += parteEfectivo;
                sesion.VentasMixtoTotal += monto - parteEfectivo;
                break;
            default:
                sesion.VentasEfectivoTotal += monto;
                break;
        }
        await _db.SaveChangesAsync();
        await CargarCajaAsync();
    }

    [RelayCommand]
    public async Task AbrirCajaAsync()
    {
        string clean = FondoInicialInput.Replace("$", "").Replace(",", "").Trim();
        if (!decimal.TryParse(clean, NumberStyles.Any, CultureInfo.InvariantCulture, out decimal fondo) || fondo < 0m)
        {
            MensajeCaja = "Ingresa un fondo inicial válido en MXN.";
            EsErrorCaja = true;
            return;
        }

        var nueva = new CajaSesion
        {
            FechaApertura = DateTime.Now,
            FondoInicial = fondo,
            Estado = "Abierta"
        };
        _db.CajaSesiones.Add(nueva);
        await _db.SaveChangesAsync();

        MensajeCaja = $"Caja abierta correctamente con fondo inicial de {fondo:C2} MXN.";
        EsErrorCaja = false;
        await CargarCajaAsync();
    }

    [RelayCommand]
    public async Task RegistrarGastoCajaAsync()
    {
        if (!CajaAbierta || CajaSesionActivaId == 0)
        {
            MensajeCaja = "Abre la caja antes de registrar un gasto.";
            EsErrorCaja = true;
            return;
        }

        if (string.IsNullOrWhiteSpace(GastoDescripcion))
        {
            MensajeCaja = "La descripción del gasto es obligatoria.";
            EsErrorCaja = true;
            return;
        }

        string clean = GastoMontoTexto.Replace("$", "").Replace(",", "").Trim();
        if (!decimal.TryParse(clean, NumberStyles.Any, CultureInfo.InvariantCulture, out decimal monto) || monto <= 0m)
        {
            MensajeCaja = "Ingresa un monto de gasto mayor a 0.";
            EsErrorCaja = true;
            return;
        }

        var gasto = new GastoCaja
        {
            CajaSesionId = CajaSesionActivaId,
            FechaHora = DateTime.Now,
            Descripcion = GastoDescripcion.Trim(),
            Monto = monto
        };
        _db.GastosCaja.Add(gasto);

        var sesion = await _db.CajaSesiones.FirstOrDefaultAsync(c => c.Id == CajaSesionActivaId);
        if (sesion is not null)
        {
            sesion.GastosTotal += monto;
        }

        await _db.SaveChangesAsync();
        GastoDescripcion = string.Empty;
        GastoMontoTexto = "50";
        MensajeCaja = $"Gasto registrado por {monto:C2} MXN.";
        EsErrorCaja = false;
        await CargarCajaAsync();
    }

    [RelayCommand]
    public void IgualarEfectivoContado()
    {
        EfectivoContadoTexto = CajaEfectivoEsperado.ToString("0.00", CultureInfo.InvariantCulture);
    }

    [RelayCommand]
    public async Task CerrarCajaAsync()
    {
        if (!CajaAbierta || CajaSesionActivaId == 0)
            return;

        if (!string.IsNullOrWhiteSpace(EfectivoContadoTexto) && !HayEfectivoContado)
        {
            MensajeCaja = "Ingresa un monto válido para el efectivo contado físicamente.";
            EsErrorCaja = true;
            return;
        }

        var sesion = await _db.CajaSesiones.FirstOrDefaultAsync(c => c.Id == CajaSesionActivaId);
        if (sesion is null) return;

        decimal esperado = Math.Max(0m, sesion.FondoInicial + sesion.VentasEfectivoTotal - sesion.GastosTotal);
        string obsBase = string.IsNullOrWhiteSpace(ObservacionesCierre)
            ? "Cierre de caja estándar sin novedades."
            : ObservacionesCierre.Trim();

        if (HayEfectivoContado)
        {
            decimal diff = Math.Round(EfectivoContadoMonto - esperado, 2);
            string estadoDiff = diff == 0m
                ? "Cuadre exacto"
                : diff > 0m
                    ? $"Sobrante +{diff:C2}"
                    : $"Faltante -{Math.Abs(diff):C2}";
            sesion.ObservacionesCierre = $"[Contado: {EfectivoContadoMonto:C2} | Esperado: {esperado:C2} | {estadoDiff}] {obsBase}";
            MensajeCaja = $"Arqueo completado y caja cerrada ({estadoDiff}).";
        }
        else
        {
            sesion.ObservacionesCierre = obsBase;
            MensajeCaja = $"Arqueo completado y caja cerrada. Efectivo esperado final: {esperado:C2} MXN.";
        }

        sesion.Estado = "Cerrada";
        sesion.FechaCierre = DateTime.Now;

        await _db.SaveChangesAsync();
        ObservacionesCierre = string.Empty;
        EfectivoContadoTexto = string.Empty;
        EsErrorCaja = false;
        await CargarCajaAsync();
    }

    private static void EjecutarEnUi(Action accion)
    {
        var dispatcher = Application.Current?.Dispatcher;
        if (dispatcher is null || dispatcher.HasShutdownStarted || dispatcher.HasShutdownFinished)
            return;

        if (dispatcher.CheckAccess())
            accion();
        else
            dispatcher.BeginInvoke(accion);
    }

    private static bool PuedeMostrarModal(out Window? owner)
    {
        owner = null;
        var app = Application.Current;
        var dispatcher = app?.Dispatcher;
        if (app is null || dispatcher is null || dispatcher.HasShutdownStarted || dispatcher.HasShutdownFinished)
            return false;

        var mainWin = app.MainWindow;
        if (mainWin is not null && mainWin.IsLoaded && mainWin.IsVisible && mainWin.WindowState != WindowState.Minimized)
            owner = mainWin;

        return true;
    }

    public static string NormalizarMetodoPago(string? metodo)
    {
        if (string.IsNullOrWhiteSpace(metodo)) return "Efectivo";
        if (metodo.Contains("Tarjeta", StringComparison.OrdinalIgnoreCase)) return "Tarjeta";
        if (metodo.Contains("Transfer", StringComparison.OrdinalIgnoreCase)) return "Transferencia";
        if (metodo.Contains("Mixto", StringComparison.OrdinalIgnoreCase)) return "Pago Mixto";
        return "Efectivo";
    }

    [RelayCommand]
    public void SeleccionarMetodoPago(string metodo)
    {
        MetodoPago = NormalizarMetodoPago(metodo);
        if (EsPagoNoEfectivo)
        {
            PagoRecibidoCarrito = TotalCarrito;
            PagoRecibidoTexto = TotalCarrito > 0m ? TotalCarrito.ToString("0.00", CultureInfo.InvariantCulture) : string.Empty;
        }
        else if (PagoRecibidoTexto == TotalCarrito.ToString("0.00", CultureInfo.InvariantCulture))
        {
            PagoRecibidoTexto = string.Empty;
            PagoRecibidoCarrito = 0m;
        }
    }

    [RelayCommand]
    public void FijarEfectivo(string montoTexto)
    {
        if (!EsPagoMixto)
            MetodoPago = "Efectivo";

        decimal objetivoExacto = EsPagoMixto ? EfectivoRequeridoMixto : TotalCarrito;
        if (string.Equals(montoTexto, "Exacto", StringComparison.OrdinalIgnoreCase))
        {
            PagoRecibidoTexto = objetivoExacto > 0m ? objetivoExacto.ToString("0.00", CultureInfo.InvariantCulture) : string.Empty;
            return;
        }
        if (decimal.TryParse(montoTexto, NumberStyles.Any, CultureInfo.InvariantCulture, out decimal valor) && valor >= 0m)
        {
            PagoRecibidoTexto = valor.ToString("0.##", CultureInfo.InvariantCulture);
        }
    }

    public async Task CargarVentasRegistradasAsync()
    {
        var recientes = await _db.MovimientosVenta
            .Include(m => m.Producto)
            .OrderByDescending(m => m.FechaHora)
            .ThenByDescending(m => m.Id)
            .AsNoTracking()
            .Take(250)
            .ToListAsync();

        var grupos = recientes
            .GroupBy(m => string.IsNullOrWhiteSpace(m.FolioVenta) ? $"M-{m.Id}" : $"{m.FolioVenta}|{m.FechaHora:O}")
            .Select(g =>
            {
                var first = g.First();
                string folio = string.IsNullOrWhiteSpace(first.FolioVenta)
                    ? $"V-{first.Id:D3}"
                    : first.FolioVenta;
                decimal total = g.Sum(x => x.Subtotal);
                string metodo = NormalizarMetodoPago(first.MetodoPago);
                decimal recibido = first.MontoRecibido > 0m ? first.MontoRecibido : total;
                decimal cambio = metodo == "Efectivo" ? first.CambioEntregado : 0m;
                string resumen = string.Join(", ", g.Select(x =>
                    $"{x.CantidadVendida}× {x.Producto?.Nombre ?? $"Producto #{x.ProductoId}"}"));

                return new VentaRegistradaItem
                {
                    Folio = folio,
                    FechaHora = first.FechaHora,
                    ProductosResumen = resumen,
                    MetodoPago = metodo,
                    Total = total,
                    MontoRecibido = recibido,
                    CambioEntregado = cambio,
                    Ganancia = g.Sum(x => x.Ganancia),
                    MovimientoIds = g.Select(x => x.Id).ToList()
                };
            })
            .ToList();

        _todasVentasHistorial = grupos;

        VentasRegistradas.Clear();
        foreach (var item in grupos.Take(25))
            VentasRegistradas.Add(item);

        FiltrarHistorialVentas();
        await CargarResumenYCorteInternoAsync(recientes);
    }

    private async Task CargarResumenYCorteInternoAsync(List<MovimientoVenta> recientes)
    {
        _todosMovimientosCorte = recientes;

        var productos = await _db.Productos.AsNoTracking().ToListAsync();
        var todosMovs = await _db.MovimientosVenta.AsNoTracking().ToListAsync();

        var hoy = DateTime.Today;
        var inicioMes = new DateTime(hoy.Year, hoy.Month, 1);

        ResumenVentasDelDia = todosMovs.Where(m => m.FechaHora.Date == hoy).Sum(m => m.Subtotal);
        ResumenUnidadesHoy = todosMovs.Where(m => m.FechaHora.Date == hoy).Sum(m => m.CantidadVendida);
        ResumenVentasDelMes = todosMovs.Where(m => m.FechaHora >= inicioMes).Sum(m => m.Subtotal);
        ResumenGananciaDelMes = todosMovs.Where(m => m.FechaHora >= inicioMes).Sum(m => m.Ganancia);
        ResumenValorInventario = productos.Sum(p => p.StockActual * p.PrecioCosto);
        ResumenProductosStockBajo = productos.Count(p => p.StockActual <= p.StockMinimo);
        ResumenGananciaNeta = todosMovs.Sum(m => m.Ganancia);
        ResumenVentasTotales = todosMovs.Sum(m => m.Subtotal);

        FiltrarCorteVentas();
    }

    private void FiltrarCorteVentas()
    {
        var hoy = DateTime.Today;
        var inicioMes = new DateTime(hoy.Year, hoy.Month, 1);

        IEnumerable<MovimientoVenta> query = _todosMovimientosCorte;
        if (FiltroPeriodoCorte == "Hoy")
            query = query.Where(m => m.FechaHora.Date == hoy);
        else if (FiltroPeriodoCorte == "Este Mes")
            query = query.Where(m => m.FechaHora >= inicioMes);

        var lista = query.ToList();
        MovimientosCorteFiltrados.Clear();
        foreach (var mov in lista)
            MovimientosCorteFiltrados.Add(mov);

        CorteIngresosPeriodo = lista.Sum(m => m.Subtotal);
        CorteEfectivoPeriodo = lista.Where(m => NormalizarMetodoPago(m.MetodoPago) == "Efectivo").Sum(m => m.Subtotal);
        CorteTarjetaPeriodo = lista.Where(m => NormalizarMetodoPago(m.MetodoPago) == "Tarjeta").Sum(m => m.Subtotal);
        CorteUnidadesPeriodo = lista.Sum(m => m.CantidadVendida);
        CorteGananciaPeriodo = lista.Sum(m => m.Ganancia);
    }

    private void FiltrarHistorialVentas()
    {
        IEnumerable<VentaRegistradaItem> query = _todasVentasHistorial;
        var hoy = DateTime.Today;

        if (FiltroPeriodoHistorial == "Hoy")
        {
            query = query.Where(v => v.FechaHora.Date == hoy);
        }
        else if (FiltroPeriodoHistorial == "Últimos 7 días")
        {
            var limite = hoy.AddDays(-7);
            query = query.Where(v => v.FechaHora.Date >= limite);
        }
        else if (FiltroPeriodoHistorial == "Este Mes")
        {
            var inicioMes = new DateTime(hoy.Year, hoy.Month, 1);
            query = query.Where(v => v.FechaHora.Date >= inicioMes);
        }

        if (!string.IsNullOrWhiteSpace(TextoBusquedaHistorial))
        {
            string q = TextoBusquedaHistorial.Trim();
            query = query.Where(v =>
                v.Folio.Contains(q, StringComparison.OrdinalIgnoreCase) ||
                v.ProductosResumen.Contains(q, StringComparison.OrdinalIgnoreCase) ||
                v.MetodoPago.Contains(q, StringComparison.OrdinalIgnoreCase));
        }

        HistorialVentasFiltradas.Clear();
        foreach (var v in query)
            HistorialVentasFiltradas.Add(v);
    }

    private void ActualizarListaEscaneres(IReadOnlyList<EscanerDetectado> dispositivos)
    {
        EjecutarEnUi(() =>
        {
            EscaneresDetectados.Clear();
            foreach (var d in dispositivos)
                EscaneresDetectados.Add(d);

            EscanerSeleccionado ??= EscaneresDetectados.FirstOrDefault();
        });
    }

    private void SincronizarEstadoDesdeDispositivosUniversales()
    {
        EjecutarEnUi(() =>
        {
            // Mantener sincronizados los teléfonos QR activos en la lista visible de Ventas
            for (int i = EscaneresDetectados.Count - 1; i >= 0; i--)
            {
                if (EscaneresDetectados[i].TipoConexion.Contains("Celular QR", StringComparison.OrdinalIgnoreCase))
                {
                    EscaneresDetectados.RemoveAt(i);
                }
            }

            foreach (var movil in _scannerService.DispositivosUniversales
                .Where(d => d.TipoDispositivo == TipoDispositivoEscaneo.AndroidWifi &&
                            d.Estado == EstadoDispositivoEscaneo.Conectado &&
                            !_scannerService.EsDispositivoBloqueado(d.Id)))
            {
                EscaneresDetectados.Insert(0, new EscanerDetectado(
                    $"Celular QR ({movil.Nombre})",
                    "Celular QR (Wi-Fi / Bluetooth)",
                    movil.Id,
                    "Conectado",
                    movil.DetalleDriver));
            }

            var resumen = _scannerService.ObtenerResumenEscaneresConectados();
            if (resumen.TotalActivos > 0)
            {
                EstadoEscaner = FormatearResumenEscaneres(resumen);
            }
            else
            {
                EstadoEscaner = "Sin escáneres activos detectados (conecta USB/Bluetooth/COM o abre el QR en tu celular).";
            }
        });
    }

    private static string FormatearResumenEscaneres(ResumenEscaneresConectados resumen)
    {
        var partes = new List<string>();
        if (resumen.UsbCount > 0) partes.Add($"{resumen.UsbCount} USB");
        if (resumen.BluetoothCount > 0) partes.Add($"{resumen.BluetoothCount} Bluetooth");
        if (resumen.ComCount > 0) partes.Add($"{resumen.ComCount} COM/Serial");
        if (resumen.HidActivoCount > 0) partes.Add($"{resumen.HidActivoCount} HID activo");
        if (resumen.MovilQrCount > 0) partes.Add($"{resumen.MovilQrCount} Celular QR");
        return $"{resumen.TotalActivos} escáner(es) conectado(s): {string.Join(", ", partes)}.";
    }

    public void DetectarEscaneresSilencioso()
    {
        if (Interlocked.Exchange(ref _escaneoSilenciosoEnCurso, 1) == 1)
            return;

        _ = Task.Run(() =>
        {
            try
            {
                var lista = _scannerService.DetectarEscaneresWindows();
                var resumen = _scannerService.ObtenerResumenEscaneresConectados();
                EjecutarEnUi(() =>
                {
                    ActualizarListaEscaneres(lista);
                    EstadoEscaner = resumen.TotalActivos > 0
                        ? FormatearResumenEscaneres(resumen)
                        : "Sin escáneres activos reportados aún. Conecta USB/Bluetooth/COM o abre el QR en tu celular.";
                });
            }
            catch
            {
                // Ignorar errores silenciosos de hardware en segundo plano
            }
            finally
            {
                Interlocked.Exchange(ref _escaneoSilenciosoEnCurso, 0);
            }
        });
    }

    [RelayCommand]
    public void DetectarEscaneres()
    {
        var lista = _scannerService.DetectarEscaneresWindows();
        ActualizarListaEscaneres(lista);
        var resumen = _scannerService.ObtenerResumenEscaneresConectados();
        if (resumen.TotalActivos == 0)
        {
            EstadoEscaner = "NO SE ENCONTRÓ ESCÁNER CONECTADO";
            if (PuedeMostrarModal(out var owner))
            {
                if (owner is not null)
                {
                    global::System.Windows.MessageBox.Show(
                        owner,
                        "NO SE ENCONTRÓ ESCÁNER CONECTADO\n\nNo se detectó ningún escáner físico (USB, Bluetooth o puerto COM) ni celular QR conectado actualmente en el equipo.",
                        "Aviso de Escáner",
                        global::System.Windows.MessageBoxButton.OK,
                        global::System.Windows.MessageBoxImage.Warning);
                }
                else
                {
                    global::System.Windows.MessageBox.Show(
                        "NO SE ENCONTRÓ ESCÁNER CONECTADO\n\nNo se detectó ningún escáner físico (USB, Bluetooth o puerto COM) ni celular QR conectado actualmente en el equipo.",
                        "Aviso de Escáner",
                        global::System.Windows.MessageBoxButton.OK,
                        global::System.Windows.MessageBoxImage.Warning);
                }
            }
        }
        else
        {
            EstadoEscaner = FormatearResumenEscaneres(resumen);
        }
    }

    [RelayCommand]
    public void CalibrarEscaner() => _scannerService.IniciarCalibracionHid();

    [RelayCommand]
    public void ConectarEscanerSeleccionado()
    {
        if (EscanerSeleccionado is null)
        {
            EstadoEscaner = "Selecciona un escáner de la lista.";
            return;
        }

        if (EscanerSeleccionado.TipoConexion.Contains("COM", StringComparison.OrdinalIgnoreCase))
        {
            bool ok = _scannerService.ConectarPuertoCom(EscanerSeleccionado.PuertoOId);
            if (!ok) EsAlertaError = true;
        }
        else
        {
            EstadoEscaner = $"Escáner '{EscanerSeleccionado.Nombre}' listo ({EscanerSeleccionado.TipoConexion}).";
        }
    }

    public bool EsTerminadorValido(bool esEnter, bool esTab) =>
        _scannerService.EsTerminadorConfigurado(esEnter, esTab);

    public int TiempoPausaSinTerminadorMs =>
        Math.Clamp(_scannerService.Configuracion.TiempoPausaSinTerminadorMs, 60, 500);

    private NuevoProductoModalViewModel? _modalNuevoProductoActivo;
    private VentaRapidaModalViewModel? _modalVentaRapidaActivo;

    public bool TieneModalFotoActivo => _modalNuevoProductoActivo is not null || _modalVentaRapidaActivo is not null;
    public event Action? ModalFotoEstadoCambiado;

    public bool NotificarEscaneoEnModalSinGuardar(string? codigoEscaneado)
    {
        var modalVm = _modalNuevoProductoActivo;
        if (modalVm is null)
            return false;
        modalVm.NotificarEscaneoMientrasSinGuardar(codigoEscaneado ?? string.Empty);
        return true;
    }

    public async Task ProcesarLecturaUniversalAsync(LecturaEscaneo lectura)
    {
        if (NotificarEscaneoEnModalSinGuardar(lectura.Codigo))
            return;
        CodigoEscaneado = lectura.Codigo;
        await ProcesarCodigoInternoAsync(lectura.Codigo, reproducirBeep: false, origenTexto: $"{lectura.NombreDispositivo} ({lectura.MetodoConexion})");
    }

    [RelayCommand]
    public async Task ProcesarCodigoEscaneadoAsync()
    {
        string code = CodigoEscaneado.Trim();
        CodigoEscaneado = string.Empty;
        await ProcesarCodigoInternoAsync(code, reproducirBeep: true, origenTexto: null);
    }

    private async Task ProcesarCodigoInternoAsync(string code, bool reproducirBeep, string? origenTexto)
    {
        CodigoEscaneado = string.Empty;
        code = BarcodeScannerService.LimpiarCodigoConservandoCeros(code);

        if (string.IsNullOrWhiteSpace(code))
            return;

        if (reproducirBeep)
            BarcodeScannerService.ReproducirBeepConfirmacion();

        var producto = await BarcodeScannerService.BuscarProductoPorCodigoEquivalenteAsync(_db.Productos, code);

        if (producto is null)
        {
            _scannerService.SincronizarCodigoActivoConMovil(code, string.Empty, false, false);
            MensajeAlerta = origenTexto is null
                ? $"El producto con código '{code}' no está registrado. Se abrió Productos e Inventario para darlo de alta."
                : $"[{origenTexto}] El producto con código '{code}' no está registrado. Se abrió Productos e Inventario para darlo de alta.";
            EsAlertaError = true;

            if (ProductoNoRegistradoDetectado is not null)
            {
                ProductoNoRegistradoDetectado.Invoke(code);
                return;
            }

            if (!PuedeMostrarModal(out var owner))
                return;

            var modalVm = _serviceProvider.GetRequiredService<NuevoProductoModalViewModel>();
            modalVm.InicializarConCodigo(code);
            var modal = new NuevoProductoWindow(modalVm);
            if (owner is not null)
                modal.Owner = owner;
            else
                modal.WindowStartupLocation = WindowStartupLocation.CenterScreen;

            _modalNuevoProductoActivo = modalVm;
            ModalFotoEstadoCambiado?.Invoke();
            bool? modalRes;
            try
            {
                modalRes = modal.ShowDialog();
            }
            finally
            {
                _modalNuevoProductoActivo = null;
                ModalFotoEstadoCambiado?.Invoke();
            }

            if (modalRes == true && modalVm.ProductoGuardado is not null)
            {
                producto = modalVm.ProductoGuardado;
                _scannerService.SincronizarCodigoActivoConMovil(
                    producto.CodigoBarras,
                    producto.Nombre,
                    true,
                    !string.IsNullOrWhiteSpace(producto.RutaFoto),
                    solicitarFoto: false);
                MensajeAlerta = $"Producto '{producto.Nombre}' creado y listo.";
                EsAlertaError = false;
                VentaCompletada?.Invoke();
            }
            else
            {
                return;
            }
        }

        if (ModoReabastecer)
        {
            producto.StockActual += 1;
            await _db.SaveChangesAsync();
            MensajeAlerta = $"Reabastecido: +1 '{producto.Nombre}' (Stock actual: {producto.StockActual}).";
            EsAlertaError = false;
            VentaCompletada?.Invoke();
            return;
        }

        if (producto.StockActual <= 0)
        {
            AgregarCantidadACarrito(producto, 1);
            return;
        }

        var existenteEnCarrito = Carrito.FirstOrDefault(c => c.Producto.Id == producto.Id);
        if (existenteEnCarrito is not null && !_productosRepetidosConfirmados.Contains(producto.Id))
        {
            if (existenteEnCarrito.Cantidad + 1 > producto.StockActual && !AbrirPantallaAlEscanear)
            {
                AgregarCantidadACarrito(producto, 1);
                return;
            }

            if (PuedeMostrarModal(out _))
            {
                var respuestaRepetido = global::System.Windows.MessageBox.Show(
                    $"El código '{producto.CodigoBarras}' ya se encuentra registrado en esta venta:\n\n" +
                    $"• Producto: {producto.Nombre}\n" +
                    $"• Precio unitario: {producto.PrecioVenta:C2} MXN\n" +
                    $"• En carrito actualmente: {existenteEnCarrito.Cantidad} unidad(es)\n\n" +
                    $"¿Deseas escanear el mismo código para agregar otra unidad igual?\n\n" +
                    $"(Después de agregar 2 unidades iguales, no volverá a preguntar en esta venta. Si el producto se registró por error, puedes usar el botón 'Borrar' en Ventas o en Resumen de Cobro.)",
                    "Mismo código detectado en Ventas",
                    global::System.Windows.MessageBoxButton.YesNo,
                    global::System.Windows.MessageBoxImage.Question);

                if (respuestaRepetido != global::System.Windows.MessageBoxResult.Yes)
                {
                    MensajeAlerta = $"Lectura repetida omitida para '{producto.Nombre}' ({producto.CodigoBarras}). Si fue por error, usa 'Borrar' en el carrito o Resumen de Cobro.";
                    EsAlertaError = false;
                    return;
                }
            }

            _productosRepetidosConfirmados.Add(producto.Id);
        }

        // Abrir pantalla emergente dedicada de Venta Rápida al escanear
        if (AbrirPantallaAlEscanear)
        {
            if (!PuedeMostrarModal(out var ownerVenta))
                return;

            var ventaVm = _serviceProvider.GetRequiredService<VentaRapidaModalViewModel>();
            ventaVm.CargarProducto(producto);
            var win = new VentaRapidaWindow(ventaVm);
            if (ownerVenta is not null)
                win.Owner = ownerVenta;
            else
                win.WindowStartupLocation = WindowStartupLocation.CenterScreen;

            _modalVentaRapidaActivo = ventaVm;
            ModalFotoEstadoCambiado?.Invoke();
            bool? dialogResult;
            try
            {
                dialogResult = win.ShowDialog();
            }
            finally
            {
                _modalVentaRapidaActivo = null;
                ModalFotoEstadoCambiado?.Invoke();
            }
            if (ventaVm.FotoActualizada)
            {
                VentaCompletada?.Invoke();
            }

            if (dialogResult == true)
            {
                if (ventaVm.VentaDirectaRealizada)
                {
                    string avisoAgotadoDirecto = producto.StockActual - ventaVm.Cantidad <= 0
                        ? $" Ya no hay producto disponible en inventario (agotado): {producto.Nombre}."
                        : string.Empty;
                    MensajeAlerta = (ventaVm.EsPagoNoEfectivo
                        ? $"Venta directa ({ventaVm.MetodoPago}) registrada: {ventaVm.Cantidad}x '{producto.Nombre}' ({ventaVm.Subtotal:C2} MXN)."
                        : $"Venta directa (Efectivo) registrada: {ventaVm.Cantidad}x '{producto.Nombre}' · Costo: {ventaVm.Subtotal:C2} · Pagó con: {ventaVm.PagoRecibido:C2} · Cambio regresado: {ventaVm.Cambio:C2} MXN.") + avisoAgotadoDirecto;
                    EsAlertaError = false;
                    decimal efectivoMixtoVentaRapida = ventaVm.EsPagoMixto && (!string.IsNullOrWhiteSpace(ventaVm.PagoRecibidoTexto) || !string.IsNullOrWhiteSpace(ventaVm.MixtoOtroTexto))
                        ? Math.Max(0m, ventaVm.Subtotal - Math.Clamp(ventaVm.MixtoOtroMonto, 0m, ventaVm.Subtotal))
                        : 0m;
                    await AcumularVentaEnCajaAsync(ventaVm.MetodoPago, ventaVm.Subtotal, efectivoMixtoVentaRapida);
                    await CargarVentasRegistradasAsync();
                    VentaCompletada?.Invoke();
                    return;
                }
                if (ventaVm.Reabastecido)
                {
                    MensajeAlerta = $"Stock reabastecido para '{producto.Nombre}'.";
                    EsAlertaError = false;
                    VentaCompletada?.Invoke();
                    return;
                }
                if (ventaVm.AgregarAlCarritoSolicitado)
                {
                    AgregarCantidadACarrito(producto, ventaVm.Cantidad);
                    return;
                }
            }
            return;
        }

        AgregarCantidadACarrito(producto, 1);
    }

    private void EvaluarYNotificarAlertaStock(Producto producto, int enCarritoAntes, int cantidadSolicitada, bool agregado)
    {
        int stockActual = Math.Max(0, producto.StockActual);
        int stockMinimo = Math.Max(0, producto.StockMinimo);
        int antes = Math.Max(0, enCarritoAntes);
        int solicitada = Math.Max(1, cantidadSolicitada);
        string nombre = string.IsNullOrWhiteSpace(producto.Nombre) ? "Producto" : producto.Nombre.Trim();
        string codigo = (producto.CodigoBarras ?? string.Empty).Trim();

        string? kind = null;
        string severity = "warning";
        string title = string.Empty;
        string message = string.Empty;
        int enCarrito = antes;
        int stockRestante = Math.Max(0, stockActual - antes);

        if (stockActual <= 0)
        {
            kind = "out_of_stock";
            severity = "danger";
            title = "Sin producto en stock";
            enCarrito = antes;
            stockRestante = 0;
            message = $"El producto \"{nombre}\" (Código: {codigo}) ya no tiene existencias disponibles en inventario (Stock actual: 0 · Límite mínimo: {stockMinimo}). No es posible agregarlo a la venta hasta reabastecerlo.";
        }
        else if (!agregado || antes + solicitada > stockActual)
        {
            kind = "limit_exceeded";
            severity = "danger";
            title = "Ya son todos los disponibles";
            enCarrito = antes;
            stockRestante = Math.Max(0, stockActual - antes);
            message = $"Ya agregaste todas las unidades disponibles de \"{nombre}\" (Código: {codigo}). Tienes {antes} de {stockActual} unidad(es) en esta venta y ya no quedan más piezas en stock para agregar.";
        }
        else
        {
            int enCarritoDespues = Math.Min(stockActual, antes + solicitada);
            int restanteDespues = Math.Max(0, stockActual - enCarritoDespues);
            enCarrito = enCarritoDespues;
            stockRestante = restanteDespues;

            if (enCarritoDespues >= stockActual)
            {
                kind = "max_reached";
                severity = "warning";
                title = "Ya son todos los disponibles";
                message = $"Con esta lectura completaste todas las unidades disponibles de \"{nombre}\" (Código: {codigo}): {enCarritoDespues} de {stockActual} unidad(es) en esta venta. Ya no quedan más piezas en stock (límite mínimo: {stockMinimo}).";
            }
            else if (stockMinimo > 0 && restanteDespues <= stockMinimo)
            {
                kind = "low_stock";
                severity = "warning";
                title = "Ya se tiene poco producto en stock";
                message = $"Aviso para \"{nombre}\" (Código: {codigo}): ya se tiene poco producto en stock (límite mínimo configurado: {stockMinimo} unidad(es)). Inventario actual: {stockActual} · En esta venta: {enCarritoDespues} · Restantes en stock: {restanteDespues}. Recuerda reabastecer este producto.";
            }
        }

        if (kind is null)
            return;

        MensajeAlerta = message;
        EsAlertaError = severity == "danger";

        _wifiService.EnviarAlertaStockMovil(
            kind,
            severity,
            title,
            message,
            nombre,
            codigo,
            stockActual,
            stockMinimo,
            enCarrito,
            stockRestante);

        if (PuedeMostrarModal(out _))
        {
            global::System.Windows.MessageBox.Show(
                message,
                title,
                global::System.Windows.MessageBoxButton.OK,
                severity == "danger"
                    ? global::System.Windows.MessageBoxImage.Warning
                    : global::System.Windows.MessageBoxImage.Information);
        }
    }

    private void AgregarCantidadACarrito(Producto producto, int cantidad)
    {
        var itemExistente = Carrito.FirstOrDefault(c => c.Producto.Id == producto.Id);
        int enCarritoAntes = itemExistente?.Cantidad ?? 0;

        if (producto.StockActual <= 0)
        {
            EvaluarYNotificarAlertaStock(producto, enCarritoAntes, cantidad, agregado: false);
            return;
        }

        if (enCarritoAntes + cantidad > producto.StockActual)
        {
            EvaluarYNotificarAlertaStock(producto, enCarritoAntes, cantidad, agregado: false);
            return;
        }

        if (itemExistente is not null)
        {
            itemExistente.Cantidad += cantidad;
        }
        else
        {
            Carrito.Add(new CartItemViewModel(producto, cantidad));
        }

        MensajeAlerta = $"Agregado al carrito: {cantidad}x {producto.Nombre}";
        EsAlertaError = false;
        RecalcularTotales();
        EvaluarYNotificarAlertaStock(producto, enCarritoAntes, cantidad, agregado: true);
    }

    [RelayCommand]
    public void IncrementarCantidad(CartItemViewModel? item)
    {
        if (item is null) return;

        int enCarritoAntes = item.Cantidad;
        if (enCarritoAntes + 1 > item.Producto.StockActual)
        {
            EvaluarYNotificarAlertaStock(item.Producto, enCarritoAntes, 1, agregado: false);
            return;
        }

        item.Cantidad += 1;
        EsAlertaError = false;
        RecalcularTotales();
        EvaluarYNotificarAlertaStock(item.Producto, enCarritoAntes, 1, agregado: true);
    }

    [RelayCommand]
    public void DisminuirCantidad(CartItemViewModel? item)
    {
        if (item is null) return;

        if (item.Cantidad <= 1)
        {
            item.Cantidad = 1;
            int maxStock = Math.Max(0, item.Producto.StockActual);
            int minStock = Math.Max(0, item.Producto.StockMinimo);
            string nombre = string.IsNullOrWhiteSpace(item.Producto.Nombre) ? "Producto" : item.Producto.Nombre.Trim();
            string codigo = (item.Producto.CodigoBarras ?? string.Empty).Trim();

            string msg = $"La cantidad mínima permitida para \"{nombre}\" es de 1 unidad y la máxima es de {maxStock} unidad(es) según el stock disponible en inventario. Para eliminar el producto de esta venta, usa el botón 'Borrar'.";
            MensajeAlerta = msg;
            EsAlertaError = false;

            _wifiService.EnviarAlertaStockMovil(
                "min_reached",
                "warning",
                "Cantidad mínima alcanzada (1 unidad)",
                msg,
                nombre,
                codigo,
                maxStock,
                minStock,
                1,
                Math.Max(0, maxStock - 1));

            if (PuedeMostrarModal(out _))
            {
                global::System.Windows.MessageBox.Show(
                    msg,
                    "Cantidad mínima alcanzada",
                    global::System.Windows.MessageBoxButton.OK,
                    global::System.Windows.MessageBoxImage.Information);
            }
            return;
        }

        item.Cantidad -= 1;
        MensajeAlerta = $"Cantidad actualizada: {item.Cantidad}x {item.Producto.Nombre}.";
        EsAlertaError = false;
        RecalcularTotales();
    }

    [RelayCommand]
    public void QuitarDelCarrito(CartItemViewModel? item)
    {
        if (item is null) return;
        _productosRepetidosConfirmados.Remove(item.Producto.Id);
        Carrito.Remove(item);
        RecalcularTotales();
        MensajeAlerta = $"Producto '{item.Producto.Nombre}' eliminado del carrito.";
        EsAlertaError = false;
    }

    [RelayCommand]
    public async Task CobrarAsync()
    {
        if (Carrito.Count == 0)
        {
            MensajeAlerta = "El carrito está vacío.";
            EsAlertaError = true;
            return;
        }

        foreach (var item in Carrito)
        {
            var prodDb = await _db.Productos.FirstOrDefaultAsync(p => p.Id == item.Producto.Id);
            if (prodDb is null || item.Cantidad > prodDb.StockActual)
            {
                MensajeAlerta = $"Stock insuficiente para '{item.Producto.Nombre}'. Disponible: {prodDb?.StockActual ?? 0}.";
                EsAlertaError = true;
                return;
            }
        }

        if (EsPagoEfectivo && !string.IsNullOrWhiteSpace(PagoRecibidoTexto) && PagoRecibidoCarrito + 0.001m < TotalCarrito)
        {
            MensajeAlerta = $"El efectivo recibido ({PagoRecibidoCarrito:C2}) es menor al total a cobrar ({TotalCarrito:C2}).";
            EsAlertaError = true;
            return;
        }

        if (EsPagoMixto)
        {
            if (MixtoOtroExcedeTotal)
            {
                MensajeAlerta = $"La parte con Tarjeta/Transferencia ({MixtoOtroMonto:C2}) excede el total a cobrar ({TotalCarrito:C2}).";
                EsAlertaError = true;
                return;
            }
            if (!string.IsNullOrWhiteSpace(PagoRecibidoTexto) && PagoRecibidoCarrito + 0.001m < EfectivoRequeridoMixto)
            {
                MensajeAlerta = $"El efectivo recibido ({PagoRecibidoCarrito:C2}) no cubre el restante en efectivo ({EfectivoRequeridoMixto:C2}).";
                EsAlertaError = true;
                return;
            }
        }

        using var tx = await _db.Database.BeginTransactionAsync();
        try
        {
            var ahora = DateTime.Now;
            decimal totalVenta = Carrito.Sum(item => item.Subtotal);
            string folio = await GenerarSiguienteFolioAsync(_db);
            bool hayEfectivoCapturado = !string.IsNullOrWhiteSpace(PagoRecibidoTexto);
            bool hayOtroCapturado = !string.IsNullOrWhiteSpace(MixtoOtroTexto);
            decimal recibido;
            decimal cambio;
            string metodoActual = NormalizarMetodoPago(MetodoPago);

            if (EsPagoMixto && (hayEfectivoCapturado || hayOtroCapturado))
            {
                decimal parteOtro = Math.Max(0m, MixtoOtroMonto);
                decimal efecReq = Math.Max(0m, totalVenta - parteOtro);
                decimal efecRec = hayEfectivoCapturado ? Math.Max(0m, PagoRecibidoCarrito) : efecReq;
                recibido = parteOtro + efecRec;
                cambio = Math.Max(0m, efecRec - efecReq);
            }
            else if (EsPagoNoEfectivo)
            {
                recibido = totalVenta;
                cambio = 0m;
            }
            else
            {
                recibido = hayEfectivoCapturado ? PagoRecibidoCarrito : totalVenta;
                cambio = Math.Max(0m, recibido - totalVenta);
            }

            var productosAgotados = new List<string>();
            foreach (var item in Carrito)
            {
                var prodDb = await _db.Productos.FirstAsync(p => p.Id == item.Producto.Id);
                prodDb.StockActual -= item.Cantidad;
                prodDb.VendidosTotales += item.Cantidad;
                if (prodDb.StockActual <= 0)
                    productosAgotados.Add(prodDb.Nombre);

                decimal ganancia = (prodDb.PrecioVenta - prodDb.PrecioCosto) * item.Cantidad;

                _db.MovimientosVenta.Add(new MovimientoVenta
                {
                    ProductoId = prodDb.Id,
                    CantidadVendida = item.Cantidad,
                    PrecioUnitario = prodDb.PrecioVenta,
                    Ganancia = ganancia,
                    FechaHora = ahora,
                    MetodoPago = metodoActual,
                    FolioVenta = folio,
                    MontoRecibido = recibido,
                    CambioEntregado = cambio
                });
            }

            await _db.SaveChangesAsync();
            await tx.CommitAsync();

            decimal efectivoMixtoCarrito = EsPagoMixto && (hayEfectivoCapturado || hayOtroCapturado)
                ? Math.Max(0m, totalVenta - Math.Clamp(MixtoOtroMonto, 0m, totalVenta))
                : 0m;
            await AcumularVentaEnCajaAsync(metodoActual, totalVenta, efectivoMixtoCarrito);

            Carrito.Clear();
            _productosRepetidosConfirmados.Clear();
            PagoRecibidoTexto = string.Empty;
            PagoRecibidoCarrito = 0;
            MixtoOtroTexto = string.Empty;
            MixtoOtroMonto = 0;
            RecalcularTotales();
            await CargarVentasRegistradasAsync();
            string avisoAgotado = productosAgotados.Count > 0
                ? $" Ya no hay producto disponible en inventario (agotado): {string.Join(", ", productosAgotados)}."
                : string.Empty;
            MensajeAlerta = (metodoActual == "Efectivo"
                ? $"Venta {folio} cobrada en Efectivo por {totalVenta:C2} MXN (Pagó con: {recibido:C2} · Cambio regresado: {cambio:C2} MXN)."
                : metodoActual == "Pago Mixto" && (cambio > 0m || recibido > totalVenta)
                    ? $"Venta {folio} cobrada en Pago Mixto por {totalVenta:C2} MXN (Recibido: {recibido:C2} · Cambio regresado: {cambio:C2} MXN)."
                    : $"Venta {folio} cobrada con {metodoActual} por {totalVenta:C2} MXN. Inventario actualizado.") + avisoAgotado;
            EsAlertaError = false;
            VentaCompletada?.Invoke();
        }
        catch (Exception ex)
        {
            await tx.RollbackAsync();
            MensajeAlerta = $"Error al procesar venta: {ex.Message}";
            EsAlertaError = true;
        }
    }

    [RelayCommand]
    public void CancelarVentaActual()
    {
        Carrito.Clear();
        _productosRepetidosConfirmados.Clear();
        PagoRecibidoTexto = string.Empty;
        PagoRecibidoCarrito = 0;
        MixtoOtroTexto = string.Empty;
        MixtoOtroMonto = 0;
        RecalcularTotales();
        MensajeAlerta = "Venta cancelada. No se generó ningún folio.";
        EsAlertaError = false;
    }

    [RelayCommand]
    public void VaciarCarrito()
    {
        Carrito.Clear();
        _productosRepetidosConfirmados.Clear();
        PagoRecibidoTexto = string.Empty;
        PagoRecibidoCarrito = 0;
        MixtoOtroTexto = string.Empty;
        MixtoOtroMonto = 0;
        RecalcularTotales();
    }

    [RelayCommand]
    public async Task CancelarVentaRegistradaAsync(VentaRegistradaItem? venta)
    {
        if (venta is null || venta.MovimientoIds.Count == 0)
            return;

        var confirmar = System.Windows.MessageBox.Show(
            $"¿Cancelar la venta {venta.Folio} por {venta.Total:C2} MXN?\n\nSe restaurará el stock al inventario, se ajustará la caja del turno si aplica y el folio {venta.Folio} quedará disponible para la siguiente venta efectiva.",
            "Confirmar cancelación de venta",
            MessageBoxButton.YesNo,
            MessageBoxImage.Question);

        if (confirmar != MessageBoxResult.Yes)
            return;

        using var tx = await _db.Database.BeginTransactionAsync();
        try
        {
            var movs = await _db.MovimientosVenta
                .Where(m => venta.MovimientoIds.Contains(m.Id))
                .ToListAsync();

            if (movs.Count == 0)
            {
                await tx.RollbackAsync();
                MensajeHistorial = $"No se encontraron registros activos para la venta {venta.Folio}.";
                EsErrorHistorial = true;
                return;
            }

            foreach (var mov in movs)
            {
                var prodDb = await _db.Productos.FirstOrDefaultAsync(p => p.Id == mov.ProductoId);
                if (prodDb is not null)
                {
                    prodDb.StockActual += mov.CantidadVendida;
                    prodDb.VendidosTotales = Math.Max(0, prodDb.VendidosTotales - mov.CantidadVendida);
                }
            }

            var sesionAbierta = await _db.CajaSesiones
                .OrderByDescending(c => c.Id)
                .FirstOrDefaultAsync(c => c.Estado == "Abierta");

            if (sesionAbierta is not null && venta.FechaHora >= sesionAbierta.FechaApertura)
            {
                decimal totalVenta = movs.Sum(m => m.PrecioUnitario * m.CantidadVendida);
                switch (NormalizarMetodoPago(venta.MetodoPago))
                {
                    case "Tarjeta":
                        sesionAbierta.VentasTarjetaTotal = Math.Max(0m, sesionAbierta.VentasTarjetaTotal - totalVenta);
                        break;
                    case "Transferencia":
                        sesionAbierta.VentasTransferenciaTotal = Math.Max(0m, sesionAbierta.VentasTransferenciaTotal - totalVenta);
                        break;
                    case "Pago Mixto":
                        decimal descontarMixto = Math.Min(sesionAbierta.VentasMixtoTotal, totalVenta);
                        sesionAbierta.VentasMixtoTotal = Math.Max(0m, sesionAbierta.VentasMixtoTotal - descontarMixto);
                        decimal restanteEfectivo = totalVenta - descontarMixto;
                        if (restanteEfectivo > 0m)
                            sesionAbierta.VentasEfectivoTotal = Math.Max(0m, sesionAbierta.VentasEfectivoTotal - restanteEfectivo);
                        break;
                    default:
                        sesionAbierta.VentasEfectivoTotal = Math.Max(0m, sesionAbierta.VentasEfectivoTotal - totalVenta);
                        break;
                }
            }

            _db.MovimientosVenta.RemoveRange(movs);
            await _db.SaveChangesAsync();
            await tx.CommitAsync();

            MensajeHistorial = $"Venta {venta.Folio} cancelada. Stock restaurado y el folio {venta.Folio} quedó disponible para la siguiente venta efectiva.";
            EsErrorHistorial = false;
            MensajeAlerta = MensajeHistorial;
            EsAlertaError = false;

            await CargarCajaAsync();
            await CargarVentasRegistradasAsync();
            VentaCompletada?.Invoke();
        }
        catch (Exception ex)
        {
            await tx.RollbackAsync();
            MensajeHistorial = $"Error al cancelar la venta {venta.Folio}: {ex.Message}";
            EsErrorHistorial = true;
        }
    }

    public static async Task<string> GenerarSiguienteFolioAsync(AppDbContext db)
    {
        var folios = await db.MovimientosVenta
            .AsNoTracking()
            .Select(m => m.FolioVenta)
            .Distinct()
            .ToListAsync();

        var usados = new HashSet<int>();
        foreach (var f in folios)
        {
            if (string.IsNullOrWhiteSpace(f)) continue;
            string limpio = f.Trim();
            if (limpio.StartsWith("V-", StringComparison.OrdinalIgnoreCase) &&
                int.TryParse(limpio[2..], NumberStyles.Integer, CultureInfo.InvariantCulture, out int num) &&
                num > 0)
            {
                usados.Add(num);
            }
        }

        int candidato = 1;
        while (usados.Contains(candidato))
            candidato++;

        return $"V-{candidato:D3}";
    }

    public void ActualizarFotoProducto(string? codigoBarras, string rutaRelativa)
    {
        if (string.IsNullOrWhiteSpace(codigoBarras) || string.IsNullOrWhiteSpace(rutaRelativa))
            return;

        string clean = codigoBarras.Trim();
        foreach (var item in Carrito)
        {
            if (string.Equals(item.Producto.CodigoBarras?.Trim(), clean, StringComparison.OrdinalIgnoreCase))
            {
                item.Producto.RutaFoto = rutaRelativa;
                item.RutaFoto = rutaRelativa;
            }
        }
    }

    private void RecalcularTotales()
    {
        TotalCarrito = Carrito.Sum(c => c.Subtotal);
        TotalUnidadesCarrito = Carrito.Sum(c => c.Cantidad);
        if (EsPagoNoEfectivo)
        {
            PagoRecibidoCarrito = TotalCarrito;
            PagoRecibidoTexto = TotalCarrito > 0m ? TotalCarrito.ToString("0.00", CultureInfo.InvariantCulture) : string.Empty;
        }
    }
}
