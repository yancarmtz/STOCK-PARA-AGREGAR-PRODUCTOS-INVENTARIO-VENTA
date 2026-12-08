using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;
using System.IO;
using Microsoft.EntityFrameworkCore;

namespace StockProWindows.Models;

[Index(nameof(CodigoBarras), IsUnique = true)]
public class Producto
{
    [Key]
    public int Id { get; set; }

    [Required]
    [MaxLength(64)]
    public string CodigoBarras { get; set; } = string.Empty;

    [Required]
    [MaxLength(200)]
    public string Nombre { get; set; } = string.Empty;

    [Required]
    [MaxLength(100)]
    public string Categoria { get; set; } = "General";

    [Column(TypeName = "decimal(18,2)")]
    public decimal PrecioCosto { get; set; }

    [Column(TypeName = "decimal(18,2)")]
    public decimal PrecioVenta { get; set; }

    public int StockActual { get; set; }

    public int StockMinimo { get; set; } = 5;

    public int StockMaximo { get; set; } = 50;

    public int VendidosTotales { get; set; }

    [MaxLength(500)]
    public string? RutaFoto { get; set; }

    public ICollection<MovimientoVenta> Movimientos { get; set; } = new List<MovimientoVenta>();

    [NotMapped]
    public bool StockBajo => StockActual <= StockMinimo;

    [NotMapped]
    public bool SobreStockMaximo => StockMaximo > 0 && StockActual > StockMaximo;

    [NotMapped]
    public string LimitesTexto => $"Mín: {StockMinimo} · Máx: {StockMaximo}";

    [NotMapped]
    public decimal ValorInventario => StockActual * PrecioCosto;

    [NotMapped]
    public decimal GananciaUnitaria => PrecioVenta - PrecioCosto;

    [NotMapped]
    public string? ImagenAbsoluta
    {
        get
        {
            if (string.IsNullOrWhiteSpace(RutaFoto))
                return null;

            if (Path.IsPathRooted(RutaFoto))
                return File.Exists(RutaFoto) ? RutaFoto : null;

            var fullPath = Path.Combine(AppContext.BaseDirectory, RutaFoto);
            return File.Exists(fullPath) ? fullPath : null;
        }
    }
}
