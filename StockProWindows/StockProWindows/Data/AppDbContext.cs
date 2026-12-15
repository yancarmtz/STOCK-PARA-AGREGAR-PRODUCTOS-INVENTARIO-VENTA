using System.IO;
using Microsoft.EntityFrameworkCore;
using StockProWindows.Models;

namespace StockProWindows.Data;

public class AppDbContext : DbContext
{
    public DbSet<Producto> Productos => Set<Producto>();
    public DbSet<MovimientoVenta> MovimientosVenta => Set<MovimientoVenta>();
    public DbSet<Proveedor> Proveedores => Set<Proveedor>();
    public DbSet<Compra> Compras => Set<Compra>();
    public DbSet<CompraItem> CompraItems => Set<CompraItem>();
    public DbSet<MovimientoStock> MovimientosStock => Set<MovimientoStock>();
    public DbSet<InventarioFisicoSesion> InventariosFisicos => Set<InventarioFisicoSesion>();
    public DbSet<CajaSesion> CajaSesiones => Set<CajaSesion>();
    public DbSet<GastoCaja> GastosCaja => Set<GastoCaja>();
    public DbSet<ConfiguracionNegocio> ConfiguracionNegocio => Set<ConfiguracionNegocio>();
    public DbSet<Usuario> Usuarios => Set<Usuario>();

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

        modelBuilder.Entity<Compra>(entity =>
        {
            entity.Property(c => c.Total).HasPrecision(18, 2);
            entity.HasMany(c => c.Items)
                  .WithOne(i => i.Compra)
                  .HasForeignKey(i => i.CompraId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<CompraItem>(entity =>
        {
            entity.Property(i => i.CostoUnitario).HasPrecision(18, 2);
        });

        modelBuilder.Entity<CajaSesion>(entity =>
        {
            entity.Property(c => c.FondoInicial).HasPrecision(18, 2);
            entity.Property(c => c.VentasEfectivoTotal).HasPrecision(18, 2);
            entity.Property(c => c.VentasTarjetaTotal).HasPrecision(18, 2);
            entity.Property(c => c.VentasTransferenciaTotal).HasPrecision(18, 2);
            entity.Property(c => c.VentasMixtoTotal).HasPrecision(18, 2);
            entity.Property(c => c.GastosTotal).HasPrecision(18, 2);
        });

        modelBuilder.Entity<GastoCaja>(entity =>
        {
            entity.Property(g => g.Monto).HasPrecision(18, 2);
        });

        modelBuilder.Entity<ConfiguracionNegocio>(entity =>
        {
            entity.Property(c => c.IvaPorcentaje).HasPrecision(18, 2);
        });
    }
}
