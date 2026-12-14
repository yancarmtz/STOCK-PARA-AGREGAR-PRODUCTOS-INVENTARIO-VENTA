using CommunityToolkit.Mvvm.ComponentModel;

namespace StockProWindows.Models;

public enum TipoDispositivoEscaneo
{
    UsbHid,
    UsbCom,
    BluetoothHid,
    BluetoothSpp,
    AndroidWifi
}

public enum EstadoDispositivoEscaneo
{
    Conectado,
    Desconectado,
    EsperandoConexion
}

public enum TerminadorEscaneo
{
    EnterOTab,
    Enter,
    Tab,
    SinTerminadorPausa
}

public class ConfiguracionEscaneo
{
    public TerminadorEscaneo Terminador { get; set; } = TerminadorEscaneo.EnterOTab;
    public int TiempoEsperaDuplicadosMs { get; set; } = 350;
    public int TiempoPausaSinTerminadorMs { get; set; } = 135;
    public int TiempoMaxEntreTeclasHidMs { get; set; } = 120;
    public bool ServidorWifiHabilitado { get; set; } = true;
    public int PuertoHttpWifi { get; set; } = 5842;
    public int PuertoHttpsWifi { get; set; } = 5843;
    public bool AutoImportarFotosBluetooth { get; set; } = true;
    public string CarpetaFotosBluetooth { get; set; } = string.Empty;
}

public sealed record LecturaEscaneo(
    string Codigo,
    string DispositivoId,
    string NombreDispositivo,
    TipoDispositivoEscaneo TipoDispositivo,
    string MetodoConexion,
    DateTime FechaHora,
    string Formato = "BARCODE");

public sealed record RegistroErrorEscaneo(
    DateTime FechaHora,
    string Dispositivo,
    string Origen,
    string Mensaje,
    string Nivel = "Error")
{
    public string FechaHoraTexto => FechaHora.ToString("dd/MM/yyyy HH:mm:ss");
}

public partial class DispositivoEscaneoInfo : ObservableObject
{
    public string Id { get; init; } = string.Empty;
    public TipoDispositivoEscaneo TipoDispositivo { get; init; }
    public string PuertoOId { get; init; } = string.Empty;
    public bool PuedeConectarDesconectar { get; init; }

    public string TipoDispositivoTexto => TipoDispositivo switch
    {
        TipoDispositivoEscaneo.UsbHid => "USB HID",
        TipoDispositivoEscaneo.UsbCom => "USB-COM / Serial",
        TipoDispositivoEscaneo.BluetoothHid => "Bluetooth HID",
        TipoDispositivoEscaneo.BluetoothSpp => "Bluetooth SPP",
        TipoDispositivoEscaneo.AndroidWifi => "Teléfono Android",
        _ => "Escáner"
    };

    [ObservableProperty]
    private string nombre = string.Empty;

    [ObservableProperty]
    private string metodoConexion = string.Empty;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(EstadoTexto))]
    [NotifyPropertyChangedFor(nameof(TextoAccionConexion))]
    private EstadoDispositivoEscaneo estado = EstadoDispositivoEscaneo.EsperandoConexion;

    public string EstadoTexto => Estado switch
    {
        EstadoDispositivoEscaneo.Conectado => "Conectado",
        EstadoDispositivoEscaneo.EsperandoConexion => "Esperando conexión",
        _ => "Desconectado"
    };

    public string TextoAccionConexion =>
        Estado == EstadoDispositivoEscaneo.Conectado ? "Desconectar" : "Conectar";

    [ObservableProperty]
    private string ultimoCodigo = "—";

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(UltimaLecturaTexto))]
    private DateTime? ultimaLecturaFechaHora;

    public string UltimaLecturaTexto =>
        UltimaLecturaFechaHora?.ToString("dd/MM/yyyy HH:mm:ss") ?? "Sin lecturas";

    [ObservableProperty]
    private string detalleDriver = string.Empty;

    [ObservableProperty]
    private int lecturasTotales;
}
