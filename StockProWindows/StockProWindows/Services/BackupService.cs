using System.IO;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using StockProWindows.Data;

namespace StockProWindows.Services;

public class BackupManifest
{
    public string AppVersion { get; set; } = AppStoragePaths.AppVersion;
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
    public DateTime CreatedAtLocal { get; set; } = DateTime.Now;
    public string BackupType { get; set; } = "Manual";
    public int ProductCount { get; set; }
    public int SaleCount { get; set; }
    public int ImagesCount { get; set; }
    public string DatabaseSha256 { get; set; } = string.Empty;
    public string MachineName { get; set; } = Environment.MachineName;
}

public class BackupEntryInfo
{
    public string FileName { get; set; } = string.Empty;
    public string FilePath { get; set; } = string.Empty;
    public DateTime CreatedAtLocal { get; set; }
    public long SizeBytes { get; set; }
    public string BackupType { get; set; } = "Manual";
    public int ProductCount { get; set; }
    public int SaleCount { get; set; }
    public int ImagesCount { get; set; }
    public string AppVersion { get; set; } = AppStoragePaths.AppVersion;
    public string DatabaseSha256 { get; set; } = string.Empty;
    public string IntegrityStatus { get; set; } = "Verificado";

    public string FechaTexto => CreatedAtLocal.ToString("dd/MM/yyyy HH:mm:ss");
    public string SizeFormatted => SizeBytes >= 1024 * 1024
        ? $"{SizeBytes / (1024.0 * 1024.0):F2} MB"
        : $"{Math.Max(1, SizeBytes / 1024.0):F0} KB";
}

public record BackupVerificationResult(
    bool EsValido,
    string Mensaje,
    BackupManifest? Manifest,
    bool ChecksumCoincide,
    bool SqliteIntegridadOk);

public class BackupAutoConfig
{
    public bool RespaldoAutomaticoActivo { get; set; } = true;
    public int FrecuenciaHoras { get; set; } = 24;
    public int MaxVersionesAutomaticas { get; set; } = 7;
    public DateTime? UltimaEjecucionUtc { get; set; }
    public string? UltimoArchivoRespaldo { get; set; }
}

public interface IBackupService
{
    BackupAutoConfig ObtenerConfiguracion();
    void GuardarConfiguracion(BackupAutoConfig config);
    Task<BackupEntryInfo> CrearRespaldoZipAsync(string? carpetaDestino = null, string tipoRespaldo = "Manual");
    Task<string> CrearRespaldoAsync(string carpetaDestino);
    IReadOnlyList<BackupEntryInfo> ListarRespaldos(string? carpeta = null);
    Task<BackupVerificationResult> VerificarIntegridadRespaldoAsync(string zipPath);
    Task<(bool Exito, string Mensaje, string? RespaldoSeguridadPrevio)> RestaurarRespaldoAsync(string zipPath);
    Task<BackupEntryInfo?> EjecutarRespaldoAutomaticoSiCorrespondeAsync();
}

public class BackupService : IBackupService
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        WriteIndented = true,
        PropertyNameCaseInsensitive = true
    };

    private static string BackupConfigPath => Path.Combine(AppStoragePaths.ConfigFolderPath, "backup_config.json");

    public BackupAutoConfig ObtenerConfiguracion()
    {
        try
        {
            AppStoragePaths.AsegurarEstructuraDirectorios();
            if (File.Exists(BackupConfigPath))
            {
                string raw = File.ReadAllText(BackupConfigPath);
                var cfg = JsonSerializer.Deserialize<BackupAutoConfig>(raw, JsonOptions);
                if (cfg is not null)
                {
                    cfg.FrecuenciaHoras = Math.Clamp(cfg.FrecuenciaHoras, 1, 720);
                    cfg.MaxVersionesAutomaticas = Math.Clamp(cfg.MaxVersionesAutomaticas, 1, 50);
                    return cfg;
                }
            }
        }
        catch (Exception ex)
        {
            SystemLogService.Advertencia("RespaldoConfig", $"No se pudo leer backup_config.json: {ex.Message}");
        }

        return new BackupAutoConfig();
    }

    public void GuardarConfiguracion(BackupAutoConfig config)
    {
        AppStoragePaths.AsegurarEstructuraDirectorios();
        config.FrecuenciaHoras = Math.Clamp(config.FrecuenciaHoras, 1, 720);
        config.MaxVersionesAutomaticas = Math.Clamp(config.MaxVersionesAutomaticas, 1, 50);
        File.WriteAllText(BackupConfigPath, JsonSerializer.Serialize(config, JsonOptions));
    }

    public async Task<string> CrearRespaldoAsync(string carpetaDestino)
    {
        var creado = await CrearRespaldoZipAsync(carpetaDestino, "Manual");
        return creado.FilePath;
    }

    public async Task<BackupEntryInfo> CrearRespaldoZipAsync(string? carpetaDestino = null, string tipoRespaldo = "Manual")
    {
        AppStoragePaths.AsegurarEstructuraDirectorios();
        string targetDir = string.IsNullOrWhiteSpace(carpetaDestino)
            ? AppStoragePaths.BackupsFolderPath
            : Path.GetFullPath(carpetaDestino.Trim());
        Directory.CreateDirectory(targetDir);

        string safeTipo = SanitizeTypeLabel(tipoRespaldo);
        string stamp = DateTime.Now.ToString("yyyyMMdd_HHmmss");
        string zipName = $"StockPro_{safeTipo}_{stamp}.zip";
        string finalZipPath = Path.Combine(targetDir, zipName);
        string tempZipPath = finalZipPath + ".tmp";
        string stagingDir = Path.Combine(Path.GetTempPath(), $"StockPro_Stage_{Guid.NewGuid():N}");

        try
        {
            Directory.CreateDirectory(stagingDir);

            // Confirmar WAL hacia inventario.db antes de copiar
            await CheckpointDatabaseAsync(AppStoragePaths.DatabasePath);
            SqliteConnection.ClearAllPools();

            var manifest = new BackupManifest
            {
                AppVersion = AppStoragePaths.AppVersion,
                CreatedAtUtc = DateTime.UtcNow,
                CreatedAtLocal = DateTime.Now,
                BackupType = safeTipo,
                MachineName = Environment.MachineName
            };

            await Task.Run(() =>
            {
                if (!File.Exists(AppStoragePaths.DatabasePath))
                    throw new FileNotFoundException("No se encontró la base de datos inventario.db para respaldar.", AppStoragePaths.DatabasePath);

                string stagedDb = Path.Combine(stagingDir, "inventario.db");
                File.Copy(AppStoragePaths.DatabasePath, stagedDb, overwrite: true);

                var dbCheck = InspectAndValidateSqliteFile(stagedDb);
                if (!dbCheck.IntegrityOk)
                    throw new InvalidDataException($"La base de datos falló la verificación de integridad antes de respaldar: {dbCheck.Message}");

                manifest.ProductCount = dbCheck.ProductCount;
                manifest.SaleCount = dbCheck.SaleCount;
                manifest.DatabaseSha256 = ComputeFileSha256(stagedDb);

                if (Directory.Exists(AppStoragePaths.ImagesFolderPath))
                {
                    string stagedImgs = Path.Combine(stagingDir, "ImagenesProductos");
                    Directory.CreateDirectory(stagedImgs);
                    int imgCount = 0;
                    foreach (string file in Directory.GetFiles(AppStoragePaths.ImagesFolderPath))
                    {
                        File.Copy(file, Path.Combine(stagedImgs, Path.GetFileName(file)), overwrite: true);
                        imgCount++;
                    }
                    manifest.ImagesCount = imgCount;
                }

                if (Directory.Exists(AppStoragePaths.ConfigFolderPath))
                {
                    string stagedCfg = Path.Combine(stagingDir, "Configuracion");
                    Directory.CreateDirectory(stagedCfg);
                    foreach (string file in Directory.GetFiles(AppStoragePaths.ConfigFolderPath))
                    {
                        string fileName = Path.GetFileName(file);
                        if (string.Equals(fileName, "backup_config.json", StringComparison.OrdinalIgnoreCase))
                            continue;
                        File.Copy(file, Path.Combine(stagedCfg, fileName), overwrite: true);
                    }
                }

                string manifestPath = Path.Combine(stagingDir, "manifest.json");
                File.WriteAllText(manifestPath, JsonSerializer.Serialize(manifest, JsonOptions));

                if (File.Exists(tempZipPath))
                    File.Delete(tempZipPath);

                ZipFile.CreateFromDirectory(stagingDir, tempZipPath, CompressionLevel.Optimal, includeBaseDirectory: false);
                File.Move(tempZipPath, finalZipPath, overwrite: true);
            });

            var fileInfo = new FileInfo(finalZipPath);
            var cfg = ObtenerConfiguracion();
            if (safeTipo == "Automatico")
            {
                cfg.UltimaEjecucionUtc = DateTime.UtcNow;
                PruneAutomaticBackups(targetDir, cfg.MaxVersionesAutomaticas);
            }
            cfg.UltimoArchivoRespaldo = finalZipPath;
            GuardarConfiguracion(cfg);

            SystemLogService.Info("Respaldos",
                $"Respaldo {safeTipo} creado: {finalZipPath} ({manifest.ProductCount} productos, {manifest.SaleCount} ventas, SHA-256={manifest.DatabaseSha256[..12]}...).");

            return new BackupEntryInfo
            {
                FileName = fileInfo.Name,
                FilePath = finalZipPath,
                CreatedAtLocal = manifest.CreatedAtLocal,
                SizeBytes = fileInfo.Length,
                BackupType = manifest.BackupType,
                ProductCount = manifest.ProductCount,
                SaleCount = manifest.SaleCount,
                ImagesCount = manifest.ImagesCount,
                AppVersion = manifest.AppVersion,
                DatabaseSha256 = manifest.DatabaseSha256,
                IntegrityStatus = "Verificado"
            };
        }
        catch (Exception ex)
        {
            if (File.Exists(tempZipPath))
            {
                try { File.Delete(tempZipPath); } catch { }
            }
            SystemLogService.Error("Respaldos", $"Error al crear respaldo {safeTipo}.", ex);
            throw;
        }
        finally
        {
            TryDeleteDirectory(stagingDir);
        }
    }

    public IReadOnlyList<BackupEntryInfo> ListarRespaldos(string? carpeta = null)
    {
        AppStoragePaths.AsegurarEstructuraDirectorios();
        string dir = string.IsNullOrWhiteSpace(carpeta)
            ? AppStoragePaths.BackupsFolderPath
            : carpeta;

        var list = new List<BackupEntryInfo>();
        if (!Directory.Exists(dir))
            return list;

        foreach (string zipPath in Directory.GetFiles(dir, "*.zip").OrderByDescending(File.GetLastWriteTime))
        {
            try
            {
                var fi = new FileInfo(zipPath);
                BackupManifest? manifest = ReadManifestFromZip(zipPath);
                list.Add(new BackupEntryInfo
                {
                    FileName = fi.Name,
                    FilePath = fi.FullName,
                    CreatedAtLocal = manifest?.CreatedAtLocal ?? fi.LastWriteTime,
                    SizeBytes = fi.Length,
                    BackupType = manifest?.BackupType ?? InferirTipoDesdeNombre(fi.Name),
                    ProductCount = manifest?.ProductCount ?? 0,
                    SaleCount = manifest?.SaleCount ?? 0,
                    ImagesCount = manifest?.ImagesCount ?? 0,
                    AppVersion = manifest?.AppVersion ?? "—",
                    DatabaseSha256 = manifest?.DatabaseSha256 ?? string.Empty,
                    IntegrityStatus = manifest is not null ? "Con manifiesto" : "Sin manifiesto"
                });
            }
            catch
            {
                // Ignorar archivos corruptos o en escritura en la lista
            }
        }

        return list;
    }

    public async Task<BackupVerificationResult> VerificarIntegridadRespaldoAsync(string zipPath)
    {
        if (string.IsNullOrWhiteSpace(zipPath) || !File.Exists(zipPath))
            return new BackupVerificationResult(false, "El archivo de respaldo .zip no existe.", null, false, false);

        string tempDir = Path.Combine(Path.GetTempPath(), $"StockPro_Verify_{Guid.NewGuid():N}");
        try
        {
            return await Task.Run(() =>
            {
                Directory.CreateDirectory(tempDir);
                SafeExtractZip(zipPath, tempDir);

                string manifestPath = Path.Combine(tempDir, "manifest.json");
                string dbPath = Path.Combine(tempDir, "inventario.db");

                if (!File.Exists(dbPath))
                    return new BackupVerificationResult(false, "El archivo .zip no contiene inventario.db.", null, false, false);

                BackupManifest? manifest = null;
                if (File.Exists(manifestPath))
                {
                    manifest = JsonSerializer.Deserialize<BackupManifest>(File.ReadAllText(manifestPath), JsonOptions);
                }

                string actualHash = ComputeFileSha256(dbPath);
                bool checksumOk = manifest is null || string.IsNullOrWhiteSpace(manifest.DatabaseSha256)
                    ? true
                    : string.Equals(actualHash, manifest.DatabaseSha256, StringComparison.OrdinalIgnoreCase);

                var dbCheck = InspectAndValidateSqliteFile(dbPath);
                if (!checksumOk)
                {
                    return new BackupVerificationResult(
                        false,
                        "La huella SHA-256 de inventario.db no coincide; el respaldo pudo haberse alterado o dañado.",
                        manifest,
                        false,
                        dbCheck.IntegrityOk);
                }

                if (!dbCheck.IntegrityOk)
                {
                    return new BackupVerificationResult(
                        false,
                        $"SQLite reportó un problema de integridad: {dbCheck.Message}",
                        manifest,
                        checksumOk,
                        false);
                }

                manifest ??= new BackupManifest
                {
                    ProductCount = dbCheck.ProductCount,
                    SaleCount = dbCheck.SaleCount,
                    DatabaseSha256 = actualHash
                };

                return new BackupVerificationResult(
                    true,
                    $"Respaldo íntegro y válido ({dbCheck.ProductCount} productos, {dbCheck.SaleCount} ventas, PRAGMA integrity_check = ok).",
                    manifest,
                    checksumOk,
                    true);
            });
        }
        catch (Exception ex)
        {
            return new BackupVerificationResult(false, $"No se pudo validar el archivo .zip: {ex.Message}", null, false, false);
        }
        finally
        {
            TryDeleteDirectory(tempDir);
        }
    }

    public async Task<(bool Exito, string Mensaje, string? RespaldoSeguridadPrevio)> RestaurarRespaldoAsync(string zipPath)
    {
        var verificacion = await VerificarIntegridadRespaldoAsync(zipPath);
        if (!verificacion.EsValido)
        {
            return (false, verificacion.Mensaje, null);
        }

        AppStoragePaths.AsegurarEstructuraDirectorios();

        string? safetyBackupPath = null;
        if (File.Exists(AppStoragePaths.DatabasePath))
        {
            var pre = await CrearRespaldoZipAsync(AppStoragePaths.BackupsFolderPath, "PreRestauracion");
            safetyBackupPath = pre.FilePath;
        }

        string extractDir = Path.Combine(Path.GetTempPath(), $"StockPro_Restore_{Guid.NewGuid():N}");
        try
        {
            await Task.Run(() =>
            {
                Directory.CreateDirectory(extractDir);
                SafeExtractZip(zipPath, extractDir);

                string extractedDb = Path.Combine(extractDir, "inventario.db");
                if (!File.Exists(extractedDb))
                    throw new FileNotFoundException("El respaldo no contiene inventario.db.");

                SqliteConnection.ClearAllPools();

                // Eliminar archivos WAL/SHM anteriores para evitar corrupción al sustituir la BD
                TryDeleteFile(AppStoragePaths.DatabasePath + "-wal");
                TryDeleteFile(AppStoragePaths.DatabasePath + "-shm");

                File.Copy(extractedDb, AppStoragePaths.DatabasePath, overwrite: true);

                string extractedImgs = Path.Combine(extractDir, "ImagenesProductos");
                if (Directory.Exists(extractedImgs))
                {
                    Directory.CreateDirectory(AppStoragePaths.ImagesFolderPath);
                    foreach (string imgFile in Directory.GetFiles(extractedImgs))
                    {
                        File.Copy(imgFile, Path.Combine(AppStoragePaths.ImagesFolderPath, Path.GetFileName(imgFile)), overwrite: true);
                    }
                }

                string extractedCfg = Path.Combine(extractDir, "Configuracion");
                if (Directory.Exists(extractedCfg))
                {
                    Directory.CreateDirectory(AppStoragePaths.ConfigFolderPath);
                    foreach (string cfgFile in Directory.GetFiles(extractedCfg))
                    {
                        string fileName = Path.GetFileName(cfgFile);
                        if (string.Equals(fileName, "backup_config.json", StringComparison.OrdinalIgnoreCase))
                            continue;
                        File.Copy(cfgFile, Path.Combine(AppStoragePaths.ConfigFolderPath, fileName), overwrite: true);
                    }
                }

                var postCheck = InspectAndValidateSqliteFile(AppStoragePaths.DatabasePath);
                if (!postCheck.IntegrityOk)
                    throw new InvalidDataException($"La base restaurada falló la comprobación posterior: {postCheck.Message}");
            });

            SystemLogService.Info("Restauracion",
                $"Respaldo restaurado exitosamente desde {zipPath}. Respaldo previo: {safetyBackupPath ?? "N/A"}");

            return (
                true,
                $"Respaldo restaurado correctamente ({verificacion.Manifest?.ProductCount ?? 0} productos, {verificacion.Manifest?.SaleCount ?? 0} ventas). Se creó un punto de seguridad previo antes de restaurar.",
                safetyBackupPath);
        }
        catch (Exception ex)
        {
            SystemLogService.Error("Restauracion", $"Error al restaurar respaldo {zipPath}.", ex);
            if (!string.IsNullOrWhiteSpace(safetyBackupPath) && File.Exists(safetyBackupPath))
            {
                try
                {
                    string rollbackDir = Path.Combine(Path.GetTempPath(), $"StockPro_Rollback_{Guid.NewGuid():N}");
                    Directory.CreateDirectory(rollbackDir);
                    SafeExtractZip(safetyBackupPath, rollbackDir);
                    string rbDb = Path.Combine(rollbackDir, "inventario.db");
                    if (File.Exists(rbDb))
                    {
                        SqliteConnection.ClearAllPools();
                        TryDeleteFile(AppStoragePaths.DatabasePath + "-wal");
                        TryDeleteFile(AppStoragePaths.DatabasePath + "-shm");
                        File.Copy(rbDb, AppStoragePaths.DatabasePath, overwrite: true);
                    }
                    TryDeleteDirectory(rollbackDir);
                }
                catch (Exception rbEx)
                {
                    SystemLogService.Error("Restauracion", "Error durante rollback tras fallo de restauración.", rbEx);
                }
            }
            return (false, $"No se pudo completar la restauración (se conservó el estado previo): {ex.Message}", safetyBackupPath);
        }
        finally
        {
            TryDeleteDirectory(extractDir);
        }
    }

    public async Task<BackupEntryInfo?> EjecutarRespaldoAutomaticoSiCorrespondeAsync()
    {
        var cfg = ObtenerConfiguracion();
        if (!cfg.RespaldoAutomaticoActivo || !File.Exists(AppStoragePaths.DatabasePath))
            return null;

        bool debeRespaldar = cfg.UltimaEjecucionUtc is null
            || (DateTime.UtcNow - cfg.UltimaEjecucionUtc.Value) >= TimeSpan.FromHours(cfg.FrecuenciaHoras);

        if (!debeRespaldar)
            return null;

        return await CrearRespaldoZipAsync(AppStoragePaths.BackupsFolderPath, "Automatico");
    }

    private static async Task CheckpointDatabaseAsync(string dbPath)
    {
        if (!File.Exists(dbPath))
            return;

        try
        {
            await using var conn = new SqliteConnection($"Data Source={dbPath};Pooling=False;");
            await conn.OpenAsync();
            await using var cmd = conn.CreateCommand();
            cmd.CommandText = "PRAGMA wal_checkpoint(TRUNCATE);";
            await cmd.ExecuteNonQueryAsync();
        }
        catch (Exception ex)
        {
            SystemLogService.Advertencia("Respaldos", $"No se pudo hacer checkpoint WAL previo al respaldo: {ex.Message}");
        }
    }

    private static (bool IntegrityOk, string Message, int ProductCount, int SaleCount) InspectAndValidateSqliteFile(string dbPath)
    {
        try
        {
            using var conn = new SqliteConnection($"Data Source={dbPath};Mode=ReadOnly;Pooling=False;");
            conn.Open();

            using (var cmd = conn.CreateCommand())
            {
                cmd.CommandText = "PRAGMA integrity_check;";
                string? check = cmd.ExecuteScalar()?.ToString();
                if (!string.Equals(check, "ok", StringComparison.OrdinalIgnoreCase))
                    return (false, check ?? "Error desconocido", 0, 0);
            }

            int productCount = 0;
            int saleCount = 0;

            using (var cmdCountP = conn.CreateCommand())
            {
                cmdCountP.CommandText = "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='Productos';";
                if (Convert.ToInt32(cmdCountP.ExecuteScalar()) > 0)
                {
                    cmdCountP.CommandText = "SELECT COUNT(*) FROM Productos;";
                    productCount = Convert.ToInt32(cmdCountP.ExecuteScalar());
                }
            }

            using (var cmdCountM = conn.CreateCommand())
            {
                cmdCountM.CommandText = "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='MovimientosVenta';";
                if (Convert.ToInt32(cmdCountM.ExecuteScalar()) > 0)
                {
                    cmdCountM.CommandText = "SELECT COUNT(*) FROM MovimientosVenta;";
                    saleCount = Convert.ToInt32(cmdCountM.ExecuteScalar());
                }
            }

            return (true, "ok", productCount, saleCount);
        }
        catch (Exception ex)
        {
            return (false, ex.Message, 0, 0);
        }
    }

    private static string ComputeFileSha256(string filePath)
    {
        using var stream = File.OpenRead(filePath);
        byte[] hash = SHA256.HashData(stream);
        return Convert.ToHexString(hash);
    }

    private static void SafeExtractZip(string zipPath, string destinationDir)
    {
        string destFull = Path.GetFullPath(destinationDir);
        if (!destFull.EndsWith(Path.DirectorySeparatorChar))
            destFull += Path.DirectorySeparatorChar;

        using var archive = ZipFile.OpenRead(zipPath);
        foreach (var entry in archive.Entries)
        {
            if (string.IsNullOrEmpty(entry.Name))
                continue;

            string entryDest = Path.GetFullPath(Path.Combine(destFull, entry.FullName));
            if (!entryDest.StartsWith(destFull, StringComparison.OrdinalIgnoreCase))
                throw new InvalidDataException($"Entrada insegura en respaldo ZIP: {entry.FullName}");

            string? parent = Path.GetDirectoryName(entryDest);
            if (!string.IsNullOrEmpty(parent))
                Directory.CreateDirectory(parent);

            entry.ExtractToFile(entryDest, overwrite: true);
        }
    }

    private static BackupManifest? ReadManifestFromZip(string zipPath)
    {
        using var archive = ZipFile.OpenRead(zipPath);
        var entry = archive.GetEntry("manifest.json");
        if (entry is null)
            return null;

        using var stream = entry.Open();
        return JsonSerializer.Deserialize<BackupManifest>(stream, JsonOptions);
    }

    private static void PruneAutomaticBackups(string dir, int maxKeep)
    {
        var autoFiles = Directory.GetFiles(dir, "StockPro_Automatico_*.zip")
            .OrderByDescending(File.GetLastWriteTimeUtc)
            .Skip(maxKeep)
            .ToList();

        foreach (string old in autoFiles)
        {
            TryDeleteFile(old);
        }
    }

    private static string SanitizeTypeLabel(string tipo) => tipo switch
    {
        "Automatico" => "Automatico",
        "PreRestauracion" => "PreRestauracion",
        "PreActualizacion" => "PreActualizacion",
        _ => "Manual"
    };

    private static string InferirTipoDesdeNombre(string fileName)
    {
        if (fileName.Contains("Automatico", StringComparison.OrdinalIgnoreCase)) return "Automatico";
        if (fileName.Contains("PreRestauracion", StringComparison.OrdinalIgnoreCase)) return "PreRestauracion";
        if (fileName.Contains("PreActualizacion", StringComparison.OrdinalIgnoreCase)) return "PreActualizacion";
        return "Manual";
    }

    private static void TryDeleteFile(string path)
    {
        try
        {
            if (File.Exists(path))
                File.Delete(path);
        }
        catch
        {
        }
    }

    private static void TryDeleteDirectory(string path)
    {
        try
        {
            if (Directory.Exists(path))
                Directory.Delete(path, recursive: true);
        }
        catch
        {
        }
    }
}
