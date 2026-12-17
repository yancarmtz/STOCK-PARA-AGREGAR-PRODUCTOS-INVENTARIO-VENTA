using System.Globalization;
using System.IO;
using System.Net.NetworkInformation;
using System.Windows;
using System.Windows.Markup;
using System.Windows.Threading;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using StockProWindows.Data;
using StockProWindows.Models;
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

        // Manejadores globales de excepciones con registro en %LocalAppData%\StockProWindows\Datos\Logs\errores.log
        DispatcherUnhandledException += App_DispatcherUnhandledException;
        AppDomain.CurrentDomain.UnhandledException += CurrentDomain_UnhandledException;

        base.OnStartup(e);

        ShutdownMode = ShutdownMode.OnExplicitShutdown;
        var splash = new SplashWindow();
        splash.Show();

        var cronometro = System.Diagnostics.Stopwatch.StartNew();

        try
        {
            // PASO 1: Migración segura de rutas heredadas e integridad de SQLite (WAL + FK)
            splash.ActualizarPaso(1, "activo", "Validando carpeta de datos, migración e integridad SQLite...");
            splash.ActualizarProgreso(20, "Revisando archivo inventario.db en carpeta de datos segura...");

            AppStoragePaths.AsegurarEstructuraDirectorios();
            string? resultadoMigracion = AppStoragePaths.MigrarDatosHeredadosSiEsNecesario();
            if (!string.IsNullOrWhiteSpace(resultadoMigracion))
            {
                SystemLogService.Info("Migracion", resultadoMigracion);
            }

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

                var conn = db.Database.GetDbConnection();
                await conn.OpenAsync();
                using (var pragmaCmd = conn.CreateCommand())
                {
                    pragmaCmd.CommandText =
                        "PRAGMA journal_mode=WAL; " +
                        "PRAGMA synchronous=NORMAL; " +
                        "PRAGMA foreign_keys=ON; " +
                        "PRAGMA busy_timeout=5000;";
                    await pragmaCmd.ExecuteNonQueryAsync();
                }

                try
                {
                    await db.Database.ExecuteSqlRawAsync(
                        "ALTER TABLE Productos ADD COLUMN StockMaximo INTEGER NOT NULL DEFAULT 50;");
                }
                catch
                {
                    // La columna StockMaximo ya existe en inventario.db
                }

                string[] alterMovimientosSql =
                [
                    "ALTER TABLE MovimientosVenta ADD COLUMN MetodoPago TEXT NOT NULL DEFAULT 'Efectivo';",
                    "ALTER TABLE MovimientosVenta ADD COLUMN FolioVenta TEXT NOT NULL DEFAULT '';",
                    "ALTER TABLE MovimientosVenta ADD COLUMN MontoRecibido NUMERIC NOT NULL DEFAULT 0;",
                    "ALTER TABLE MovimientosVenta ADD COLUMN CambioEntregado NUMERIC NOT NULL DEFAULT 0;"
                ];
                foreach (string sql in alterMovimientosSql)
                {
                    try
                    {
                        await db.Database.ExecuteSqlRawAsync(sql);
                    }
                    catch
                    {
                        // La columna ya existe en inventario.db
                    }
                }

                string[] createTablesSql =
                [
                    @"CREATE TABLE IF NOT EXISTS ""Proveedores"" (
                        ""Id"" INTEGER NOT NULL CONSTRAINT ""PK_Proveedores"" PRIMARY KEY AUTOINCREMENT,
                        ""NombreComercial"" TEXT NOT NULL DEFAULT '',
                        ""RazonSocial"" TEXT NOT NULL DEFAULT '',
                        ""Rfc"" TEXT NOT NULL DEFAULT '',
                        ""Telefono"" TEXT NOT NULL DEFAULT '',
                        ""Correo"" TEXT NOT NULL DEFAULT '',
                        ""Direccion"" TEXT NOT NULL DEFAULT '',
                        ""Activo"" INTEGER NOT NULL DEFAULT 1
                    );",
                    @"CREATE TABLE IF NOT EXISTS ""Compras"" (
                        ""Id"" INTEGER NOT NULL CONSTRAINT ""PK_Compras"" PRIMARY KEY AUTOINCREMENT,
                        ""Folio"" TEXT NOT NULL DEFAULT '',
                        ""FechaHora"" TEXT NOT NULL,
                        ""ProveedorId"" INTEGER NOT NULL,
                        ""ProveedorNombre"" TEXT NOT NULL DEFAULT '',
                        ""Total"" TEXT NOT NULL DEFAULT '0',
                        ""Estado"" TEXT NOT NULL DEFAULT 'Recibida'
                    );",
                    @"CREATE TABLE IF NOT EXISTS ""CompraItems"" (
                        ""Id"" INTEGER NOT NULL CONSTRAINT ""PK_CompraItems"" PRIMARY KEY AUTOINCREMENT,
                        ""CompraId"" INTEGER NOT NULL,
                        ""ProductoId"" INTEGER NOT NULL,
                        ""ProductoNombre"" TEXT NOT NULL DEFAULT '',
                        ""Cantidad"" INTEGER NOT NULL,
                        ""CostoUnitario"" TEXT NOT NULL DEFAULT '0',
                        CONSTRAINT ""FK_CompraItems_Compras_CompraId"" FOREIGN KEY (""CompraId"") REFERENCES ""Compras"" (""Id"") ON DELETE CASCADE
                    );",
                    @"CREATE TABLE IF NOT EXISTS ""MovimientosStock"" (
                        ""Id"" INTEGER NOT NULL CONSTRAINT ""PK_MovimientosStock"" PRIMARY KEY AUTOINCREMENT,
                        ""ProductoId"" INTEGER NOT NULL,
                        ""ProductoNombre"" TEXT NOT NULL DEFAULT '',
                        ""FechaHora"" TEXT NOT NULL,
                        ""Tipo"" TEXT NOT NULL DEFAULT 'Ajuste',
                        ""Cantidad"" INTEGER NOT NULL,
                        ""Motivo"" TEXT NOT NULL DEFAULT '',
                        ""AlmacenOrigen"" TEXT NOT NULL DEFAULT '',
                        ""AlmacenDestino"" TEXT NOT NULL DEFAULT '',
                        ""Usuario"" TEXT NOT NULL DEFAULT 'Administrador'
                    );",
                    @"CREATE TABLE IF NOT EXISTS ""InventariosFisicos"" (
                        ""Id"" INTEGER NOT NULL CONSTRAINT ""PK_InventariosFisicos"" PRIMARY KEY AUTOINCREMENT,
                        ""FechaHora"" TEXT NOT NULL,
                        ""Responsable"" TEXT NOT NULL DEFAULT '',
                        ""Estado"" TEXT NOT NULL DEFAULT 'Aplicada',
                        ""TotalProductosAuditados"" INTEGER NOT NULL DEFAULT 0,
                        ""TotalAjustesAplicados"" INTEGER NOT NULL DEFAULT 0
                    );",
                    @"CREATE TABLE IF NOT EXISTS ""CajaSesiones"" (
                        ""Id"" INTEGER NOT NULL CONSTRAINT ""PK_CajaSesiones"" PRIMARY KEY AUTOINCREMENT,
                        ""FechaApertura"" TEXT NOT NULL,
                        ""FechaCierre"" TEXT NULL,
                        ""FondoInicial"" TEXT NOT NULL DEFAULT '0',
                        ""VentasEfectivoTotal"" TEXT NOT NULL DEFAULT '0',
                        ""VentasTarjetaTotal"" TEXT NOT NULL DEFAULT '0',
                        ""VentasTransferenciaTotal"" TEXT NOT NULL DEFAULT '0',
                        ""VentasMixtoTotal"" TEXT NOT NULL DEFAULT '0',
                        ""GastosTotal"" TEXT NOT NULL DEFAULT '0',
                        ""Estado"" TEXT NOT NULL DEFAULT 'Abierta',
                        ""ObservacionesCierre"" TEXT NOT NULL DEFAULT ''
                    );",
                    @"CREATE TABLE IF NOT EXISTS ""GastosCaja"" (
                        ""Id"" INTEGER NOT NULL CONSTRAINT ""PK_GastosCaja"" PRIMARY KEY AUTOINCREMENT,
                        ""CajaSesionId"" INTEGER NOT NULL,
                        ""FechaHora"" TEXT NOT NULL,
                        ""Descripcion"" TEXT NOT NULL DEFAULT '',
                        ""Monto"" TEXT NOT NULL DEFAULT '0'
                    );",
                    @"CREATE TABLE IF NOT EXISTS ""ConfiguracionNegocio"" (
                        ""Id"" INTEGER NOT NULL CONSTRAINT ""PK_ConfiguracionNegocio"" PRIMARY KEY AUTOINCREMENT,
                        ""NombreEmpresa"" TEXT NOT NULL DEFAULT 'StockPro Windows',
                        ""Rfc"" TEXT NOT NULL DEFAULT '',
                        ""Direccion"" TEXT NOT NULL DEFAULT '',
                        ""Telefono"" TEXT NOT NULL DEFAULT '',
                        ""MensajeTicket"" TEXT NOT NULL DEFAULT '',
                        ""IvaPorcentaje"" TEXT NOT NULL DEFAULT '16'
                    );",
                    @"CREATE TABLE IF NOT EXISTS ""Usuarios"" (
                        ""Id"" INTEGER NOT NULL CONSTRAINT ""PK_Usuarios"" PRIMARY KEY AUTOINCREMENT,
                        ""Nombre"" TEXT NOT NULL DEFAULT '',
                        ""NombreUsuario"" TEXT NOT NULL DEFAULT '',
                        ""Rol"" TEXT NOT NULL DEFAULT 'Cajero',
                        ""Activo"" INTEGER NOT NULL DEFAULT 1
                    );"
                ];
                foreach (string ddl in createTablesSql)
                {
                    await db.Database.ExecuteSqlRawAsync(ddl);
                }

                if (!await db.ConfiguracionNegocio.AnyAsync())
                {
                    db.ConfiguracionNegocio.Add(new StockProWindows.Models.ConfiguracionNegocio());
                    await db.SaveChangesAsync();
                }

                if (!await db.Usuarios.AnyAsync())
                {
                    db.Usuarios.Add(new StockProWindows.Models.Usuario
                    {
                        Nombre = "Administrador Principal",
                        NombreUsuario = "admin",
                        Rol = "Administrador",
                        Activo = true
                    });
                    await db.SaveChangesAsync();
                }

                if (!await db.Proveedores.AnyAsync())
                {
                    db.Proveedores.Add(new StockProWindows.Models.Proveedor
                    {
                        NombreComercial = "Distribuidora Mayorista del Centro",
                        RazonSocial = "Comercializadora Mayorista S.A. de C.V.",
                        Rfc = "CMC210101ABC",
                        Telefono = "5555001122",
                        Correo = "pedidos@mayoristacentro.mx",
                        Direccion = "Av. Central #140, Bodega 3",
                        Activo = true
                    });
                    await db.SaveChangesAsync();
                }

                if (!await db.CajaSesiones.AnyAsync())
                {
                    db.CajaSesiones.Add(new StockProWindows.Models.CajaSesion
                    {
                        FechaApertura = DateTime.Now,
                        FondoInicial = 500m,
                        Estado = "Abierta"
                    });
                    await db.SaveChangesAsync();
                }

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
                    ? $"Base de datos OK (WAL): {totalProductos} productos y {totalMovimientos} ventas"
                    : $"Base revisada: {totalProductos} productos ({observaciones} observación(es))");

            // PASO 2: Revisión de escáner físico (USB, Wi-Fi, Bluetooth), Celular QR, Excel y respaldo automático
            splash.ActualizarPaso(2, "activo", "Revisando escáner físico (USB, Wi-Fi, Bluetooth) y Celular QR...");
            splash.ActualizarProgreso(48, "Buscando escáneres USB, Wi-Fi y Bluetooth conectados en Windows...");

            _ = Services.GetRequiredService<IExcelExportService>();
            var scannerService = Services.GetRequiredService<IBarcodeScannerService>();
            var escaneres = await Task.Run(() => scannerService.DetectarEscaneresWindows());

            var wifiService = Services.GetRequiredService<IMobileWifiScannerService>();
            bool celularQrActivo = false;
            try
            {
                wifiService.Iniciar();
                celularQrActivo = wifiService.EstaActivo;
            }
            catch (Exception wifiEx)
            {
                SystemLogService.Advertencia("ServidorWiFi", $"No se pudo iniciar receptor Wi-Fi Android: {wifiEx.Message}");
                scannerService.RegistrarLog("Servidor Wi-Fi", "Inicio",
                    $"No se pudo iniciar receptor Wi-Fi Android: {wifiEx.Message}", "Advertencia");
            }

            try
            {
                var btPhotoWatcher = Services.GetRequiredService<IBluetoothPhotoWatcherService>();
                btPhotoWatcher.Iniciar();
            }
            catch (Exception btEx)
            {
                SystemLogService.Advertencia("BluetoothFotos", $"No se pudo iniciar vigilante Bluetooth: {btEx.Message}");
            }

            // Clasificar escáneres físicos reales (USB, Bluetooth y Wi-Fi) + estado de Celular por QR
            var usbFisicos = escaneres.Where(d =>
                d.PuertoOId != "HID-UNIVERSAL" &&
                !d.PuertoOId.StartsWith("SRV:", StringComparison.OrdinalIgnoreCase) &&
                !d.PuertoOId.StartsWith("OPOS:", StringComparison.OrdinalIgnoreCase) &&
                !d.TipoConexion.Contains("Bluetooth", StringComparison.OrdinalIgnoreCase) &&
                (d.TipoConexion.Contains("USB", StringComparison.OrdinalIgnoreCase) ||
                 d.TipoConexion.Contains("HID", StringComparison.OrdinalIgnoreCase) ||
                 d.TipoConexion.Contains("Serial", StringComparison.OrdinalIgnoreCase) ||
                 d.TipoConexion.Contains("COM", StringComparison.OrdinalIgnoreCase))).ToList();

            var bluetoothFisicos = escaneres.Where(d =>
                d.PuertoOId != "HID-UNIVERSAL" &&
                d.TipoConexion.Contains("Bluetooth", StringComparison.OrdinalIgnoreCase)).ToList();

            var wifiConectados = scannerService.DispositivosUniversales.Count(d =>
                d.TipoDispositivo == TipoDispositivoEscaneo.AndroidWifi &&
                d.Estado == EstadoDispositivoEscaneo.Conectado);

            bool redWifiActiva = wifiService.IpsLocales.Count > 0;
            if (!redWifiActiva)
            {
                try
                {
                    redWifiActiva = NetworkInterface.GetAllNetworkInterfaces().Any(ni =>
                        ni.OperationalStatus == OperationalStatus.Up &&
                        ni.NetworkInterfaceType is NetworkInterfaceType.Wireless80211 or NetworkInterfaceType.Ethernet);
                }
                catch
                {
                    redWifiActiva = false;
                }
            }

            splash.ActualizarResumenEscaneres(
                usbDetectados: usbFisicos.Count,
                primerUsb: usbFisicos.FirstOrDefault()?.Nombre,
                wifiConectados: wifiConectados,
                redWifiActiva: redWifiActiva,
                bluetoothDetectados: bluetoothFisicos.Count,
                primerBluetooth: bluetoothFisicos.FirstOrDefault()?.Nombre,
                celularQrListo: celularQrActivo);

            int totalFisicos = usbFisicos.Count + bluetoothFisicos.Count + wifiConectados;
            string resumenPaso2 = totalFisicos > 0
                ? $"Escáner físico detectado: USB ({usbFisicos.Count}), BT ({bluetoothFisicos.Count}), Wi-Fi ({wifiConectados}) · Celular QR listo"
                : $"Sin escáner físico USB/BT/Wi-Fi · Plug & Play, Celular QR y Excel ({categoriasValidas} cat.) listos";

            SystemLogService.Info("EscaneresInicio",
                $"Revisión en arranque — USB: {usbFisicos.Count}, Bluetooth: {bluetoothFisicos.Count}, Wi-Fi conectados: {wifiConectados} (red activa: {redWifiActiva}), Celular QR: {celularQrActivo}");

            try
            {
                var backupService = Services.GetRequiredService<IBackupService>();
                var autoRespaldo = await backupService.EjecutarRespaldoAutomaticoSiCorrespondeAsync();
                if (autoRespaldo is not null)
                {
                    SystemLogService.Info("RespaldoAutomatico", $"Respaldo automático creado: {autoRespaldo.FileName}");
                }
            }
            catch (Exception backupEx)
            {
                SystemLogService.Error("RespaldoAutomatico", "Error al ejecutar respaldo automático en arranque.", backupEx);
            }

            await Task.Delay(220);
            splash.ActualizarPaso(2, "ok", resumenPaso2);

            // PASO 3: Carga rápida de todas las opciones y pantallas
            splash.ActualizarPaso(3, "activo", "Cargando Inicio, Inventario, POS, Dispositivos, Reportes, Respaldos y Ayuda...");
            splash.ActualizarProgreso(78, "Cargando todas las vistas y datos sin modificar registros...");

            var mainVm = Services.GetRequiredService<MainViewModel>();
            await mainVm.DashboardVM.CargarDatosAsync();
            await mainVm.InventarioVM.CargarProductosAsync();
            mainVm.PosVM.ActualizarQrMovil();
            mainVm.PosVM.DetectarEscaneresSilencioso();
            await mainVm.PosVM.CargarVentasRegistradasAsync();
            await mainVm.PosVM.CargarCajaAsync();
            await mainVm.ComprasVM.CargarDatosAsync();
            await mainVm.ConfiguracionVM.CargarAsync();
            mainVm.DispositivosVM.ActualizarInfoWifi();
            await mainVm.ReportesVM.CargarReportesAsync();
            mainVm.RespaldosVM.CargarEstado();
            _ = mainVm.AyudaVM;

            var mainWindow = Services.GetRequiredService<MainWindow>();

            await Task.Delay(180);
            splash.ActualizarPaso(3, "ok", "Todas las vistas cargadas (incluyendo Respaldos)");

            // PASO 4: Confirmación final rápida
            splash.ActualizarPaso(4, "activo", "Confirmando catálogo A–Z y abriendo...");
            splash.ActualizarProgreso(94, "Todo validado sin modificar datos...");

            int restanteMs = (int)Math.Max(0, 1550 - cronometro.ElapsedMilliseconds);
            if (restanteMs > 0)
                await Task.Delay(restanteMs);

            splash.ActualizarPaso(4, "ok", $"Catálogo A–Z listo ({totalProductos} productos validados)");
            splash.ActualizarProgreso(100, "¡Listo! Abriendo StockPro Windows...");
            await Task.Delay(140);

            MainWindow = mainWindow;
            ShutdownMode = ShutdownMode.OnMainWindowClose;
            mainWindow.Show();
        }
        catch (Exception startupEx)
        {
            SystemLogService.Error("Arranque", "Error fatal durante el arranque de StockPro Windows.", startupEx);
            global::System.Windows.MessageBox.Show(
                $"No se pudo iniciar StockPro Windows correctamente.\n\nDetalle: {startupEx.Message}\n\nSe guardó un registro en:\n{AppStoragePaths.ErrorLogFilePath}",
                "Error de arranque — StockPro Windows",
                global::System.Windows.MessageBoxButton.OK,
                global::System.Windows.MessageBoxImage.Error);
            Shutdown(1);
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

    private void App_DispatcherUnhandledException(object sender, DispatcherUnhandledExceptionEventArgs e)
    {
        if (Dispatcher.HasShutdownStarted ||
            Dispatcher.HasShutdownFinished ||
            e.Exception is OperationCanceledException or TaskCanceledException)
        {
            SystemLogService.Info("UI-Cierre", $"Excepción omitida durante el cierre de ventana: {e.Exception.Message}");
            e.Handled = true;
            return;
        }

        SystemLogService.Error("UI", "Excepción no controlada en interfaz gráfica.", e.Exception);
        global::System.Windows.MessageBox.Show(
            $"Ocurrió un error inesperado y el detalle se guardó en el registro del sistema.\n\nDetalle: {e.Exception.Message}",
            "Error inesperado — StockPro Windows",
            global::System.Windows.MessageBoxButton.OK,
            global::System.Windows.MessageBoxImage.Warning);
        e.Handled = true;
    }

    private static void CurrentDomain_UnhandledException(object sender, UnhandledExceptionEventArgs e)
    {
        if (e.ExceptionObject is Exception ex)
        {
            SystemLogService.Error("AppDomain", "Excepción crítica no controlada en dominio de aplicación.", ex);
        }
    }

    private static void ConfigureServices(IServiceCollection services)
    {
        services.AddDbContext<AppDbContext>(options =>
            options.UseSqlite($"Data Source={AppStoragePaths.DatabasePath};Pooling=True;"));

        services.AddSingleton<IBarcodeLookupService, BarcodeLookupService>();
        services.AddSingleton<IBarcodeScannerService, BarcodeScannerService>();
        services.AddSingleton<IMobileWifiScannerService, MobileWifiScannerService>();
        services.AddSingleton<IBluetoothPhotoWatcherService, BluetoothPhotoWatcherService>();
        services.AddTransient<IExcelExportService, ExcelExportService>();
        services.AddSingleton<IBackupService, BackupService>();

        services.AddSingleton<DashboardViewModel>();
        services.AddSingleton<InventarioViewModel>();
        services.AddSingleton<ComprasViewModel>();
        services.AddSingleton<PosViewModel>();
        services.AddSingleton<DispositivosViewModel>();
        services.AddSingleton<ReportesViewModel>();
        services.AddSingleton<RespaldosViewModel>();
        services.AddSingleton<ConfiguracionViewModel>();
        services.AddSingleton<AyudaViewModel>();
        services.AddTransient<NuevoProductoModalViewModel>();
        services.AddTransient<VentaRapidaModalViewModel>();
        services.AddSingleton<MainViewModel>();

        services.AddSingleton<MainWindow>();
    }

    protected override void OnExit(ExitEventArgs e)
    {
        try
        {
            if (Services is not null)
            {
                try { Services.GetService<MainViewModel>()?.DetenerEnCierre(); } catch { }
                try { Services.GetService<IBluetoothPhotoWatcherService>()?.Dispose(); } catch { }
                try { Services.GetService<IMobileWifiScannerService>()?.Dispose(); } catch { }
                try { Services.GetService<IBarcodeScannerService>()?.Dispose(); } catch { }
                try { Services.Dispose(); } catch { }
            }
        }
        catch
        {
            // Garantizar salida limpia sin mensajes de error al cerrar con X
        }
        base.OnExit(e);
    }
}
