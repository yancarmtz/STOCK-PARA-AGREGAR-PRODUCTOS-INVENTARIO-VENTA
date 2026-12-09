using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace StockProWindows.Models;

public class MovimientoVenta
{
    [Key]
    public int Id { get; set; }

    [Required]
    public int ProductoId { get; set; }

    [ForeignKey(nameof(ProductoId))]
    public Producto? Producto { get; set; }

    public int CantidadVendida { get; set; }

    [Column(TypeName = "decimal(18,2)")]
    public decimal PrecioUnitario { get; set; }

    [Column(TypeName = "decimal(18,2)")]
    public decimal Ganancia { get; set; }

    public DateTime FechaHora { get; set; } = DateTime.Now;

    [MaxLength(30)]
    public string MetodoPago { get; set; } = "Efectivo";

    [MaxLength(30)]
    public string FolioVenta { get; set; } = string.Empty;

    [Column(TypeName = "decimal(18,2)")]
    public decimal MontoRecibido { get; set; }

    [Column(TypeName = "decimal(18,2)")]
    public decimal CambioEntregado { get; set; }

    [NotMapped]
    public decimal Subtotal => CantidadVendida * PrecioUnitario;
}
