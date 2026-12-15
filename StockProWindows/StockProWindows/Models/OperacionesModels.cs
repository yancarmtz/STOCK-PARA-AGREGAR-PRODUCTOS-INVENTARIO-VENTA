using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace StockProWindows.Models;

public class Proveedor
{
    [Key]
    public int Id { get; set; }

    [Required]
    [MaxLength(180)]
    public string NombreComercial { get; set; } = string.Empty;

    [MaxLength(200)]
    public string RazonSocial { get; set; } = string.Empty;

    [MaxLength(32)]
    public string Rfc { get; set; } = string.Empty;

    [MaxLength(40)]
    public string Telefono { get; set; } = string.Empty;

    [MaxLength(150)]
    public string Correo { get; set; } = string.Empty;

    [MaxLength(280)]
    public string Direccion { get; set; } = string.Empty;

    public bool Activo { get; set; } = true;
}

public class Compra
{
    [Key]
    public int Id { get; set; }

    [MaxLength(32)]
    public string Folio { get; set; } = string.Empty;

    public DateTime FechaHora { get; set; } = DateTime.Now;

    public int ProveedorId { get; set; }

    [MaxLength(180)]
    public string ProveedorNombre { get; set; } = "Proveedor General";

    [Column(TypeName = "decimal(18,2)")]
    public decimal Total { get; set; }

    [MaxLength(30)]
    public string Estado { get; set; } = "Recibida";

    public ICollection<CompraItem> Items { get; set; } = new List<CompraItem>();
}

public class CompraItem
{
    [Key]
    public int Id { get; set; }

    public int CompraId { get; set; }

    [ForeignKey(nameof(CompraId))]
    public Compra? Compra { get; set; }

    public int ProductoId { get; set; }

    [MaxLength(200)]
    public string ProductoNombre { get; set; } = string.Empty;

    public int Cantidad { get; set; }

    [Column(TypeName = "decimal(18,2)")]
    public decimal CostoUnitario { get; set; }

    [NotMapped]
    public decimal Subtotal => Cantidad * CostoUnitario;
}

public class MovimientoStock
{
    [Key]
    public int Id { get; set; }

    public int ProductoId { get; set; }

    [MaxLength(200)]
    public string ProductoNombre { get; set; } = string.Empty;

    public DateTime FechaHora { get; set; } = DateTime.Now;

    [MaxLength(30)]
    public string Tipo { get; set; } = "Ajuste";

    public int Cantidad { get; set; }

    [MaxLength(250)]
    public string Motivo { get; set; } = string.Empty;

    [MaxLength(100)]
    public string AlmacenOrigen { get; set; } = string.Empty;

    [MaxLength(100)]
    public string AlmacenDestino { get; set; } = string.Empty;

    [MaxLength(120)]
    public string Usuario { get; set; } = "Administrador";

    [NotMapped]
    public string CantidadFormateada =>
        Tipo is "Entrada" or "Devolucion" ? $"+{Cantidad}" :
        Tipo == "Ajuste" ? $"={Cantidad}" : $"-{Cantidad}";
}

public class InventarioFisicoSesion
{
    [Key]
    public int Id { get; set; }

    public DateTime FechaHora { get; set; } = DateTime.Now;

    [MaxLength(120)]
    public string Responsable { get; set; } = "Encargado de Inventarios";

    [MaxLength(30)]
    public string Estado { get; set; } = "Aplicada";

    public int TotalProductosAuditados { get; set; }

    public int TotalAjustesAplicados { get; set; }
}

public class CajaSesion
{
    [Key]
    public int Id { get; set; }

    public DateTime FechaApertura { get; set; } = DateTime.Now;

    public DateTime? FechaCierre { get; set; }

    [Column(TypeName = "decimal(18,2)")]
    public decimal FondoInicial { get; set; }

    [Column(TypeName = "decimal(18,2)")]
    public decimal VentasEfectivoTotal { get; set; }

    [Column(TypeName = "decimal(18,2)")]
    public decimal VentasTarjetaTotal { get; set; }

    [Column(TypeName = "decimal(18,2)")]
    public decimal VentasTransferenciaTotal { get; set; }

    [Column(TypeName = "decimal(18,2)")]
    public decimal VentasMixtoTotal { get; set; }

    [Column(TypeName = "decimal(18,2)")]
    public decimal GastosTotal { get; set; }

    [MaxLength(30)]
    public string Estado { get; set; } = "Abierta";

    [MaxLength(280)]
    public string ObservacionesCierre { get; set; } = string.Empty;
}

public class GastoCaja
{
    [Key]
    public int Id { get; set; }

    public int CajaSesionId { get; set; }

    public DateTime FechaHora { get; set; } = DateTime.Now;

    [MaxLength(220)]
    public string Descripcion { get; set; } = string.Empty;

    [Column(TypeName = "decimal(18,2)")]
    public decimal Monto { get; set; }
}

public class ConfiguracionNegocio
{
    [Key]
    public int Id { get; set; }

    [MaxLength(180)]
    public string NombreEmpresa { get; set; } = "StockPro Windows";

    [MaxLength(32)]
    public string Rfc { get; set; } = string.Empty;

    [MaxLength(260)]
    public string Direccion { get; set; } = string.Empty;

    [MaxLength(40)]
    public string Telefono { get; set; } = string.Empty;

    [MaxLength(260)]
    public string MensajeTicket { get; set; } = "¡Gracias por su compra! Visítenos nuevamente.";

    [Column(TypeName = "decimal(18,2)")]
    public decimal IvaPorcentaje { get; set; } = 16m;
}

public class Usuario
{
    [Key]
    public int Id { get; set; }

    [Required]
    [MaxLength(150)]
    public string Nombre { get; set; } = string.Empty;

    [Required]
    [MaxLength(80)]
    public string NombreUsuario { get; set; } = string.Empty;

    [MaxLength(40)]
    public string Rol { get; set; } = "Cajero";

    public bool Activo { get; set; } = true;
}
