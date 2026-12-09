using System.IO;
using Microsoft.EntityFrameworkCore;
using StockProWindows.Models;

namespace StockProWindows.Data;

public class AppDbContext : DbContext
{
    public DbSet<Producto> Productos => Set<Producto>();
    public DbSet<MovimientoVenta> MovimientosVenta => Set<MovimientoVenta>();

    public static string DatabasePath => AppStoragePaths.DatabasePath;
    public static string ImagesFolderPath => AppStoragePaths.ImagesFolderPath;

    public AppDbContext()
    {
    }

    public AppDbContext(DbContextOptions<AppDbContext> options) : base(options)
    {
    }

    protected override void OnConfiguring(DbContextOptionsBuilder optionsBuilder)
    {
        if (!optionsBuilder.IsConfigured)
        {
            AppStoragePaths.AsegurarEstructuraDirectorios();
            optionsBuilder.UseSqlite($"Data Source={DatabasePath};Pooling=True;");
        }
    }

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        base.OnModelCreating(modelBuilder);

        modelBuilder.Entity<Producto>(entity =>
        {
            entity.HasIndex(p => p.CodigoBarras).IsUnique();
            entity.Property(p => p.PrecioCosto).HasPrecision(18, 2);
            entity.Property(p => p.PrecioVenta).HasPrecision(18, 2);
        });

        modelBuilder.Entity<MovimientoVenta>(entity =>
        {
            entity.Property(m => m.PrecioUnitario).HasPrecision(18, 2);
            entity.Property(m => m.Ganancia).HasPrecision(18, 2);
            entity.Property(m => m.MontoRecibido).HasPrecision(18, 2);
            entity.Property(m => m.CambioEntregado).HasPrecision(18, 2);

            entity.HasOne(m => m.Producto)
                  .WithMany(p => p.Movimientos)
                  .HasForeignKey(m => m.ProductoId)
                  .OnDelete(DeleteBehavior.Cascade);
        });
    }
}
