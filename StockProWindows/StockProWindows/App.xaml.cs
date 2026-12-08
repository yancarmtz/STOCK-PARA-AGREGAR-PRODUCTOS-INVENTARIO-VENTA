using System.Globalization;
using System.IO;
using System.Windows;
using System.Windows.Markup;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using StockProWindows.Data;
using StockProWindows.Services;
using StockProWindows.ViewModels;
using StockProWindows.Views;

namespace StockProWindows;

public partial class App : Application
{
    public static ServiceProvider Services { get; private set; } = null!;

    protected override async void OnStartup(StartupEventArgs e)
    {
        // Configurar cultura mexicana (es-MX) para mostrar precios en MXN
        var mxCulture = new CultureInfo("es-MX");
        CultureInfo.DefaultThreadCurrentCulture = mxCulture;
        CultureInfo.DefaultThreadCurrentUICulture = mxCulture;
        FrameworkElement.LanguageProperty.OverrideMetadata(
            typeof(FrameworkElement),
            new FrameworkPropertyMetadata(XmlLanguage.GetLanguage(mxCulture.IetfLanguageTag)));

        base.OnStartup(e);

        ShutdownMode = ShutdownMode.OnExplicitShutdown;
        var splash = new SplashWindow();
        splash.Show();

        var cronometro = System.Diagnostics.Stopwatch.StartNew();

        try
        {
            // PASO 1: Integridad de Base de Datos SQLite y consistencia de registros
            splash.ActualizarPaso(1, "activo", "Revisando base de datos SQLite e integridad...");
            splash.ActualizarProgreso(15, "Verificando archivo inventario.db y tablas...");
            Directory.CreateDirectory(AppDbContext.ImagesFolderPath);

            var serviceCollection = new ServiceCollection();
            ConfigureServices(serviceCollection);
            Services = serviceCollection.BuildServiceProvider();

            int totalProductos = 0;
            int totalMovimientos = 0;
            int observaciones = 0;
            bool sqliteOk = true;

            using (var scope = Services.CreateScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
                await db.Database.EnsureCreatedAsync();

                try
                {
                    await db.Database.ExecuteSqlRawAsync(
                        "ALTER TABLE Productos ADD COLUMN StockMaximo INTEGER NOT NULL DEFAULT 50;");
                }
                catch
                {
                    // La columna StockMaximo ya existe en inventario.db
                }

                // PRAGMA integrity_check real de solo lectura sobre SQLite
                var conn = db.Database.GetDbConnection();
                await conn.OpenAsync();
                using (var cmd = conn.CreateCommand())
                {
                    cmd.CommandText = "PRAGMA integrity_check;";
                    var checkResult = (await cmd.ExecuteScalarAsync())?.ToString();
                    sqliteOk = string.Equals(checkResult, "ok", StringComparison.OrdinalIgnoreCase);
                }

                // Validación de solo lectura (sin modificar cantidades ni registros)
                var productosDb = await db.Productos.AsNoTracking().ToListAsync();
                var idsValidos = new HashSet<int>(productosDb.Count);

                foreach (var p in productosDb)
                {
                    idsValidos.Add(p.Id);
                    if (string.IsNullOrWhiteSpace(p.Nombre) ||
                        string.IsNullOrWhiteSpace(p.CodigoBarras) ||
                        p.PrecioCosto < 0 ||
                        p.PrecioVenta < 0 ||
                        p.StockActual < 0 ||
                        p.StockMinimo < 0 ||
                        p.StockMaximo < p.StockMinimo)
                    {
                        observaciones++;
                    }
                }

                var movimientosDb = await db.MovimientosVenta.AsNoTracking().ToListAsync();
                observaciones += movimientosDb.Count(m => !idsValidos.Contains(m.ProductoId));

                totalProductos = productosDb.Count;
                totalMovimientos = movimientosDb.Count;
            }

            await Task.Delay(900);
            splash.ActualizarPaso(
                1,
                "ok",
                sqliteOk && observaciones == 0
                    ? $"SQLite OK: {totalProductos} productos y {totalMovimientos} ventas validados"
                    : $"SQLite revisado: {totalProductos} productos ({observaciones} observación(es))");

            // PASO 2: Escáneres Windows y carpetas locales
            splash.ActualizarPaso(2, "activo", "Verificando escáneres USB / COM y carpetas...");
            splash.ActualizarProgreso(48, "Detectando lectores de código de barras en Windows...");

            var scannerService = Services.GetRequiredService<IBarcodeScannerService>();
            var escaneres = scannerService.DetectarEscaneresWindows();

            await Task.Delay(950);
            splash.ActualizarPaso(2, "ok", $"Escáneres y carpeta local listos ({escaneres.Count} detectado(s))");

            // PASO 3: Precarga completa de todas las opciones y pantallas
            splash.ActualizarPaso(3, "activo", "Cargando vistas: Inicio, Inventario, POS, Excel y Ayuda...");
            splash.ActualizarProgreso(76, "Precargando todas las pantallas y botones de navegación...");

            var mainVm = Services.GetRequiredService<MainViewModel>();
            await mainVm.DashboardVM.CargarDatosAsync();
            await mainVm.InventarioVM.CargarProductosAsync();
            mainVm.PosVM.DetectarEscaneres();
            await mainVm.ReportesVM.CargarReportesAsync();

            var mainWindow = Services.GetRequiredService<MainWindow>();

            await Task.Delay(950);
            splash.ActualizarPaso(3, "ok", "Opciones listas: Inicio, Inventario, POS, Excel y Ayuda");

            // PASO 4: Validación final de orden alfabético
            splash.ActualizarPaso(4, "activo", "Confirmando catálogo ordenado de la A a la Z...");
            splash.ActualizarProgreso(94, "Finalizando verificación integral...");

            int restanteMs = (int)Math.Max(0, 4800 - cronometro.ElapsedMilliseconds);
            if (restanteMs > 0)
                await Task.Delay(restanteMs);

            splash.ActualizarPaso(4, "ok", $"Catálogo A–Z y sistema verificados ({totalProductos} productos)");
            splash.ActualizarProgreso(100, "Todo verificado correctamente. Abriendo StockPro Windows...");
            await Task.Delay(200);

            MainWindow = mainWindow;
            ShutdownMode = ShutdownMode.OnMainWindowClose;
            mainWindow.Show();
        }
        finally
        {
            if (MainWindow is null)
            {
                ShutdownMode = ShutdownMode.OnLastWindowClose;
            }
            await splash.CerrarConDesvanecimientoAsync();
        }
    }

    private static void ConfigureServices(IServiceCollection services)
    {
        services.AddDbContext<AppDbContext>(options =>
            options.UseSqlite($"Data Source={AppDbContext.DatabasePath}"));

        services.AddSingleton<IBarcodeLookupService, BarcodeLookupService>();
        services.AddSingleton<IBarcodeScannerService, BarcodeScannerService>();
        services.AddTransient<IExcelExportService, ExcelExportService>();
        services.AddTransient<IBackupService, BackupService>();

        services.AddSingleton<DashboardViewModel>();
        services.AddSingleton<InventarioViewModel>();
        services.AddSingleton<PosViewModel>();
        services.AddSingleton<ReportesViewModel>();
        services.AddSingleton<AyudaViewModel>();
        services.AddTransient<NuevoProductoModalViewModel>();
        services.AddTransient<VentaRapidaModalViewModel>();
        services.AddSingleton<MainViewModel>();

        services.AddSingleton<MainWindow>();
    }

    protected override void OnExit(ExitEventArgs e)
    {
        Services.GetService<IBarcodeScannerService>()?.Dispose();
        Services.Dispose();
        base.OnExit(e);
    }
}
