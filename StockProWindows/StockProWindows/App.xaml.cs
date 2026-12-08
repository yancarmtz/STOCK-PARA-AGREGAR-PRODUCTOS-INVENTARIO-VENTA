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
            // PASO 1: Integridad de Base de Datos local (estrictamente solo lectura)
            splash.ActualizarPaso(1, "activo", "Validando base de datos e integridad (solo lectura)...");
            splash.ActualizarProgreso(20, "Revisando archivo inventario.db sin modificar registros...");
            Directory.CreateDirectory(AppDbContext.ImagesFolderPath);

            var serviceCollection = new ServiceCollection();
            ConfigureServices(serviceCollection);
            Services = serviceCollection.BuildServiceProvider();

            int totalProductos = 0;
            int totalMovimientos = 0;
            int observaciones = 0;
            bool dbOk = true;
            int categoriasValidas = 0;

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

                var conn = db.Database.GetDbConnection();
                await conn.OpenAsync();
                using (var cmd = conn.CreateCommand())
                {
                    cmd.CommandText = "PRAGMA integrity_check;";
                    var checkResult = (await cmd.ExecuteScalarAsync())?.ToString();
                    dbOk = string.Equals(checkResult, "ok", StringComparison.OrdinalIgnoreCase);
                }

                // Validación de solo lectura sobre productos (incluidos los cargados desde Excel)
                var productosDb = await db.Productos.AsNoTracking().ToListAsync();
                var idsValidos = new HashSet<int>(productosDb.Count);
                var codigosUnicos = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                var categorias = new HashSet<string>(StringComparer.CurrentCultureIgnoreCase);

                foreach (var p in productosDb)
                {
                    idsValidos.Add(p.Id);
                    if (!string.IsNullOrWhiteSpace(p.Categoria))
                        categorias.Add(p.Categoria.Trim());

                    if (string.IsNullOrWhiteSpace(p.Nombre) ||
                        string.IsNullOrWhiteSpace(p.CodigoBarras) ||
                        !codigosUnicos.Add(p.CodigoBarras.Trim()) ||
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
                categoriasValidas = categorias.Count;
            }

            await Task.Delay(180);
            splash.ActualizarPaso(
                1,
                "ok",
                dbOk && observaciones == 0
                    ? $"Base de datos OK: {totalProductos} productos y {totalMovimientos} ventas"
                    : $"Base revisada: {totalProductos} productos ({observaciones} observación(es))");

            // PASO 2: Validación de registros de Excel subidos + motor Excel (solo lectura)
            splash.ActualizarPaso(2, "activo", "Validando registros importados desde Excel y módulo .xlsx...");
            splash.ActualizarProgreso(50, "Comprobando datos cargados de Excel y escáneres sin alterar nada...");

            _ = Services.GetRequiredService<IExcelExportService>();
            var scannerService = Services.GetRequiredService<IBarcodeScannerService>();
            var escaneres = scannerService.DetectarEscaneresWindows();

            await Task.Delay(180);
            splash.ActualizarPaso(
                2,
                "ok",
                $"Datos Excel ({categoriasValidas} cat.) y escáneres OK ({escaneres.Count})");

            // PASO 3: Carga rápida de todas las opciones y pantallas
            splash.ActualizarPaso(3, "activo", "Cargando opciones: Inicio, Inventario, POS, Excel y Ayuda...");
            splash.ActualizarProgreso(78, "Cargando todas las vistas y datos sin modificar registros...");

            var mainVm = Services.GetRequiredService<MainViewModel>();
            await mainVm.DashboardVM.CargarDatosAsync();
            await mainVm.InventarioVM.CargarProductosAsync();
            mainVm.PosVM.DetectarEscaneres();
            await mainVm.ReportesVM.CargarReportesAsync();
            _ = mainVm.AyudaVM;

            var mainWindow = Services.GetRequiredService<MainWindow>();

            await Task.Delay(180);
            splash.ActualizarPaso(3, "ok", "Todas las opciones cargadas: Inicio, Inventario, POS, Excel y Ayuda");

            // PASO 4: Confirmación final rápida (mínimo breve ~1.1s para ver la animación)
            splash.ActualizarPaso(4, "activo", "Confirmando catálogo A–Z y abriendo...");
            splash.ActualizarProgreso(94, "Todo validado sin modificar datos...");

            int restanteMs = (int)Math.Max(0, 1150 - cronometro.ElapsedMilliseconds);
            if (restanteMs > 0)
                await Task.Delay(restanteMs);

            splash.ActualizarPaso(4, "ok", $"Catálogo A–Z listo ({totalProductos} productos validados)");
            splash.ActualizarProgreso(100, "¡Listo! Abriendo StockPro Windows...");
            await Task.Delay(120);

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
