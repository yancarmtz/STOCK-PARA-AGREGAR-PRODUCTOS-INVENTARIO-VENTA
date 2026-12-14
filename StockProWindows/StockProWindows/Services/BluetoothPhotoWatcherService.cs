using System.Collections.Concurrent;
using System.Diagnostics;
using System.IO;
using System.Windows;
using StockProWindows.Data;

namespace StockProWindows.Services;

public interface IBluetoothPhotoWatcherService : IDisposable
{
    bool EstaVigilando { get; }
    string CarpetaVigilada { get; }
    event Action<string, string>? FotoBluetoothRecibida;
    event Action<string>? EstadoCambiado;

    void Iniciar();
    void Detener();
    void RecargarDesdeConfiguracion();
    bool AbrirAsistenteRecibirBluetooth();
    void AbrirCarpetaVigilada();
}

public class BluetoothPhotoWatcherService : IBluetoothPhotoWatcherService
{
    private static readonly HashSet<string> ExtensionesImagen = new(StringComparer.OrdinalIgnoreCase)
    {
        ".jpg", ".jpeg", ".png", ".webp", ".bmp"
    };

    private readonly IBarcodeScannerService _scannerService;
    private readonly ConcurrentDictionary<string, DateTime> _procesadosRecientes = new(StringComparer.OrdinalIgnoreCase);
    private readonly List<FileSystemWatcher> _watchers = [];
    private readonly object _watcherLock = new();
    private CancellationTokenSource _cts = new();
    private volatile bool _disposed;

    public bool EstaVigilando { get; private set; }
    public string CarpetaVigilada { get; private set; } = ResolverCarpetaPorDefecto();

    public event Action<string, string>? FotoBluetoothRecibida;
    public event Action<string>? EstadoCambiado;

    public BluetoothPhotoWatcherService(IBarcodeScannerService scannerService)
    {
        _scannerService = scannerService;
    }

    public static string ResolverCarpetaPorDefecto()
    {
        string docs = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);
        if (!string.IsNullOrWhiteSpace(docs) && Directory.Exists(docs))
            return docs;

        string pics = Environment.GetFolderPath(Environment.SpecialFolder.MyPictures);
        if (!string.IsNullOrWhiteSpace(pics) && Directory.Exists(pics))
            return pics;

        return AppStoragePaths.DataRoot;
    }

    public void Iniciar()
    {
        if (_disposed) return;

        DetenerWatchersInternos();

        var cfg = _scannerService.Configuracion;
        CarpetaVigilada = !string.IsNullOrWhiteSpace(cfg.CarpetaFotosBluetooth)
            ? cfg.CarpetaFotosBluetooth.Trim()
            : ResolverCarpetaPorDefecto();

        if (!cfg.AutoImportarFotosBluetooth)
        {
            EstaVigilando = false;
            return;
        }

        try
        {
            Directory.CreateDirectory(CarpetaVigilada);
        }
        catch (Exception ex)
        {
            EstaVigilando = false;
            _scannerService.RegistrarLog("Bluetooth Fotos", CarpetaVigilada,
                $"No se pudo acceder a la carpeta de fotos Bluetooth: {ex.Message}", "Advertencia");
            return;
        }

        lock (_watcherLock)
        {
            _cts = new CancellationTokenSource();
            AgregarWatcherCarpeta(CarpetaVigilada);

            // Si usa la carpeta predeterminada (Documentos), también vigilar Imágenes por si el usuario guarda ahí desde Bluetooth
            if (string.IsNullOrWhiteSpace(cfg.CarpetaFotosBluetooth))
            {
                string pics = Environment.GetFolderPath(Environment.SpecialFolder.MyPictures);
                if (!string.IsNullOrWhiteSpace(pics) &&
                    Directory.Exists(pics) &&
                    !string.Equals(pics, CarpetaVigilada, StringComparison.OrdinalIgnoreCase))
                {
                    AgregarWatcherCarpeta(pics);
                }
            }

            EstaVigilando = _watchers.Count > 0;
        }
    }

    public void RecargarDesdeConfiguracion()
    {
        Iniciar();
    }

    private void AgregarWatcherCarpeta(string folderPath)
    {
        try
        {
            var watcher = new FileSystemWatcher(folderPath)
            {
                IncludeSubdirectories = false,
                NotifyFilter = NotifyFilters.FileName | NotifyFilters.CreationTime | NotifyFilters.LastWrite | NotifyFilters.Size
            };
            watcher.Created += OnArchivoDetectado;
            watcher.Renamed += OnArchivoRenombrado;
            watcher.EnableRaisingEvents = true;
            _watchers.Add(watcher);
        }
        catch (Exception ex)
        {
            _scannerService.RegistrarLog("Bluetooth Fotos", folderPath,
                $"No se pudo activar vigilancia en carpeta: {ex.Message}", "Advertencia");
        }
    }

    private void OnArchivoDetectado(object sender, FileSystemEventArgs e) =>
        ProgramarProcesamientoArchivo(e.FullPath);

    private void OnArchivoRenombrado(object sender, RenamedEventArgs e) =>
        ProgramarProcesamientoArchivo(e.FullPath);

    private void ProgramarProcesamientoArchivo(string fullPath)
    {
        if (_disposed || string.IsNullOrWhiteSpace(fullPath))
            return;

        string fileName = Path.GetFileName(fullPath);
        string ext = Path.GetExtension(fullPath);
        if (!ExtensionesImagen.Contains(ext))
            return;

        // Evitar procesar fotos ya importadas o exportadas por el propio programa
        if (fileName.StartsWith("StockPro_", StringComparison.OrdinalIgnoreCase) ||
            fileName.StartsWith("BT_", StringComparison.OrdinalIgnoreCase) ||
            fileName.StartsWith("FOTO_", StringComparison.OrdinalIgnoreCase))
        {
            return;
        }

        DateTime now = DateTime.UtcNow;
        if (_procesadosRecientes.TryGetValue(fullPath, out var ultimo) && (now - ultimo).TotalSeconds < 10)
            return;
        _procesadosRecientes[fullPath] = now;

        var token = _cts.Token;
        _ = Task.Run(() => ImportarArchivoCuandoEsteListoAsync(fullPath, token), token);
    }

    private async Task ImportarArchivoCuandoEsteListoAsync(string fullPath, CancellationToken ct)
    {
        try
        {
            // Esperar a que el asistente Bluetooth de Windows termine de escribir el archivo
            await Task.Delay(450, ct);

            byte[]? bytes = null;
            for (int intento = 0; intento < 20; intento++)
            {
                ct.ThrowIfCancellationRequested();
                if (!File.Exists(fullPath))
                    return;

                try
                {
                    await using var fs = new FileStream(fullPath, FileMode.Open, FileAccess.Read, FileShare.None);
                    if (fs.Length > 0 && fs.Length <= 15_728_640)
                    {
                        bytes = new byte[fs.Length];
                        int totalRead = 0;
                        while (totalRead < bytes.Length)
                        {
                            int n = await fs.ReadAsync(bytes.AsMemory(totalRead, bytes.Length - totalRead), ct);
                            if (n <= 0) break;
                            totalRead += n;
                        }
                        if (totalRead == bytes.Length)
                            break;
                    }
                }
                catch (IOException)
                {
                    // El archivo sigue siendo escrito por Bluetooth
                }

                await Task.Delay(400, ct);
            }

            if (bytes is null || bytes.Length == 0 || _disposed)
                return;

            Directory.CreateDirectory(AppStoragePaths.ImagesFolderPath);
            string ext = Path.GetExtension(fullPath);
            if (string.IsNullOrWhiteSpace(ext)) ext = ".jpg";

            string destFileName = $"BT_{DateTime.Now:yyyyMMddHHmmssfff}{ext.ToLowerInvariant()}";
            string destFullPath = Path.Combine(AppStoragePaths.ImagesFolderPath, destFileName);
            await File.WriteAllBytesAsync(destFullPath, bytes, ct);

            string rutaRelativa = Path.Combine("ImagenesProductos", destFileName);
            string originalName = Path.GetFileName(fullPath);

            BarcodeScannerService.ReproducirBeepConfirmacion();
            SystemLogService.Info("BluetoothFoto", $"Foto recibida por Bluetooth e importada: {originalName} -> {rutaRelativa}");

            SafeBeginInvoke(() =>
            {
                FotoBluetoothRecibida?.Invoke(rutaRelativa, originalName);
                EstadoCambiado?.Invoke($"Foto '{originalName}' recibida por Bluetooth y agregada automáticamente.");
            });
        }
        catch (OperationCanceledException)
        {
            // Cierre limpio
        }
        catch (Exception ex)
        {
            _scannerService.RegistrarLog("Bluetooth Fotos", fullPath,
                $"Error importando fotografía Bluetooth: {ex.Message}", "Advertencia");
        }
    }

    public bool AbrirAsistenteRecibirBluetooth()
    {
        if (!EstaVigilando)
        {
            var cfg = _scannerService.Configuracion;
            if (!cfg.AutoImportarFotosBluetooth)
            {
                cfg.AutoImportarFotosBluetooth = true;
                _scannerService.ActualizarConfiguracion(cfg);
            }
            Iniciar();
        }

        string winDir = Environment.GetFolderPath(Environment.SpecialFolder.Windows);
        string[] candidates =
        [
            Path.Combine(winDir, "System32", "fsquirt.exe"),
            "fsquirt.exe"
        ];

        foreach (string exe in candidates)
        {
            try
            {
                if (Path.IsPathRooted(exe) && !File.Exists(exe))
                    continue;

                Process.Start(new ProcessStartInfo
                {
                    FileName = exe,
                    Arguments = "-receive",
                    UseShellExecute = true
                });
                return true;
            }
            catch
            {
                // Intentar siguiente candidato
            }
        }

        _scannerService.RegistrarLog("Bluetooth", "Windows",
            "No se pudo abrir el asistente Bluetooth (fsquirt.exe). Verifica que la PC tenga adaptador Bluetooth activo.",
            "Advertencia");
        return false;
    }

    public void AbrirCarpetaVigilada()
    {
        try
        {
            Directory.CreateDirectory(CarpetaVigilada);
            Process.Start(new ProcessStartInfo
            {
                FileName = "explorer.exe",
                Arguments = $"\"{CarpetaVigilada}\"",
                UseShellExecute = true
            });
        }
        catch (Exception ex)
        {
            _scannerService.RegistrarLog("Bluetooth Fotos", CarpetaVigilada,
                $"No se pudo abrir carpeta: {ex.Message}", "Advertencia");
        }
    }

    private void SafeBeginInvoke(Action action)
    {
        if (_disposed) return;
        try
        {
            var dispatcher = Application.Current?.Dispatcher;
            if (dispatcher is null || dispatcher.HasShutdownStarted || dispatcher.HasShutdownFinished)
                return;
            dispatcher.BeginInvoke(action);
        }
        catch
        {
            // Ignorar si la aplicación se está cerrando
        }
    }

    private void DetenerWatchersInternos()
    {
        lock (_watcherLock)
        {
            EstaVigilando = false;
            try { _cts.Cancel(); } catch { }
            foreach (var w in _watchers)
            {
                try
                {
                    w.EnableRaisingEvents = false;
                    w.Created -= OnArchivoDetectado;
                    w.Renamed -= OnArchivoRenombrado;
                    w.Dispose();
                }
                catch { }
            }
            _watchers.Clear();
            try { _cts.Dispose(); } catch { }
        }
    }

    public void Detener() => DetenerWatchersInternos();

    public void Dispose()
    {
        if (_disposed) return;
        _disposed = true;
        DetenerWatchersInternos();
    }
}
