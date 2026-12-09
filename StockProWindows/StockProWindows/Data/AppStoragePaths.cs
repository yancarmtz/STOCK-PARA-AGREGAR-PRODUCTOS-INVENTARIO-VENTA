using System.IO;
using System.Text.Json;

namespace StockProWindows.Data;

/// <summary>
/// Centraliza las rutas de datos comerciales fuera de la carpeta de instalación
/// (%LocalAppData%\StockProWindows\Datos) para proteger inventarios, ventas,
/// respaldos e imágenes durante actualizaciones y desinstalaciones.
/// </summary>
public static class AppStoragePaths
{
    public const string AppVersion = "1.1.0";
    public const string AppFolderName = "StockProWindows";

    public static string DataRoot { get; } = ResolverDataRoot();

    public static string DatabasePath => Path.Combine(DataRoot, "inventario.db");
    public static string ImagesFolderPath => Path.Combine(DataRoot, "ImagenesProductos");
    public static string ConfigFolderPath => Path.Combine(DataRoot, "Configuracion");
    public static string BackupsFolderPath => Path.Combine(DataRoot, "Respaldos");
    public static string LogsFolderPath => Path.Combine(DataRoot, "Logs");
    public static string ExportsFolderPath => Path.Combine(DataRoot, "Exportaciones");

    public static string ScannerConfigFilePath => Path.Combine(ConfigFolderPath, "scanner_config.json");
    public static string LearnedScannersFilePath => Path.Combine(ConfigFolderPath, "scanners_aprendidos.json");
    public static string LocalCertFilePath => Path.Combine(ConfigFolderPath, "StockProLocalCert.pfx");
    public static string ErrorLogFilePath => Path.Combine(LogsFolderPath, "errores.log");
    public static string MigrationMarkerPath => Path.Combine(ConfigFolderPath, "migracion_datos.json");

    private static string ResolverDataRoot()
    {
        string? custom = Environment.GetEnvironmentVariable("STOCKPRO_DATA_DIR");
        if (!string.IsNullOrWhiteSpace(custom))
            return Path.GetFullPath(custom.Trim());

        string localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        if (string.IsNullOrWhiteSpace(localAppData))
            return Path.Combine(AppContext.BaseDirectory, "Datos");

        return Path.Combine(localAppData, AppFolderName, "Datos");
    }

    public static void AsegurarEstructuraDirectorios()
    {
        Directory.CreateDirectory(DataRoot);
        Directory.CreateDirectory(ImagesFolderPath);
        Directory.CreateDirectory(ConfigFolderPath);
        Directory.CreateDirectory(BackupsFolderPath);
        Directory.CreateDirectory(LogsFolderPath);
        Directory.CreateDirectory(ExportsFolderPath);
    }

    /// <summary>
    /// Migra automáticamente datos heredados desde la carpeta de instalación (versiones <= 1.0.5)
    /// hacia %LocalAppData%\StockProWindows\Datos sin sobrescribir datos más recientes.
    /// </summary>
    public static string? MigrarDatosHeredadosSiEsNecesario()
    {
        AsegurarEstructuraDirectorios();

        string legacyDir = AppContext.BaseDirectory;
        if (string.Equals(
                Path.GetFullPath(legacyDir).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar),
                Path.GetFullPath(DataRoot).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar),
                StringComparison.OrdinalIgnoreCase))
        {
            return null;
        }

        var archivosMigrados = new List<string>();
        string legacyDb = Path.Combine(legacyDir, "inventario.db");

        if (!File.Exists(DatabasePath) && File.Exists(legacyDb))
        {
            File.Copy(legacyDb, DatabasePath, overwrite: false);
            archivosMigrados.Add("inventario.db");

            string legacyWal = legacyDb + "-wal";
            string legacyShm = legacyDb + "-shm";
            if (File.Exists(legacyWal))
                File.Copy(legacyWal, DatabasePath + "-wal", overwrite: true);
            if (File.Exists(legacyShm))
                File.Copy(legacyShm, DatabasePath + "-shm", overwrite: true);
        }

        string legacyImgs = Path.Combine(legacyDir, "ImagenesProductos");
        if (Directory.Exists(legacyImgs))
        {
            int copiedImgs = 0;
            foreach (string srcFile in Directory.GetFiles(legacyImgs))
            {
                string destFile = Path.Combine(ImagesFolderPath, Path.GetFileName(srcFile));
                if (!File.Exists(destFile))
                {
                    File.Copy(srcFile, destFile, overwrite: false);
                    copiedImgs++;
                }
            }
            if (copiedImgs > 0)
                archivosMigrados.Add($"ImagenesProductos ({copiedImgs})");
        }

        MigrarArchivoConfig(Path.Combine(legacyDir, "scanner_config.json"), ScannerConfigFilePath, "scanner_config.json", archivosMigrados);
        MigrarArchivoConfig(Path.Combine(legacyDir, "scanners_aprendidos.json"), LearnedScannersFilePath, "scanners_aprendidos.json", archivosMigrados);
        MigrarArchivoConfig(Path.Combine(legacyDir, "StockProLocalCert.pfx"), LocalCertFilePath, "StockProLocalCert.pfx", archivosMigrados);

        if (archivosMigrados.Count == 0)
            return null;

        try
        {
            string info = JsonSerializer.Serialize(new
            {
                FechaUtc = DateTime.UtcNow,
                Origen = legacyDir,
                Destino = DataRoot,
                ElementosMigrados = archivosMigrados
            }, new JsonSerializerOptions { WriteIndented = true });
            File.WriteAllText(MigrationMarkerPath, info);
        }
        catch
        {
            // No bloquear el arranque si falla el registro informativo de migración
        }

        return $"Datos migrados a carpeta segura ({DataRoot}): {string.Join(", ", archivosMigrados)}";
    }

    private static void MigrarArchivoConfig(string src, string dest, string label, List<string> migrated)
    {
        if (File.Exists(src) && !File.Exists(dest))
        {
            File.Copy(src, dest, overwrite: false);
            migrated.Add(label);
        }
    }

    public static string? ResolverRutaImagen(string? rutaFoto)
    {
        if (string.IsNullOrWhiteSpace(rutaFoto))
            return null;

        if (Path.IsPathRooted(rutaFoto))
            return File.Exists(rutaFoto) ? rutaFoto : null;

        string enDataRoot = Path.Combine(DataRoot, rutaFoto);
        if (File.Exists(enDataRoot))
            return enDataRoot;

        string soloNombre = Path.Combine(ImagesFolderPath, Path.GetFileName(rutaFoto));
        if (File.Exists(soloNombre))
            return soloNombre;

        string enBaseDir = Path.Combine(AppContext.BaseDirectory, rutaFoto);
        return File.Exists(enBaseDir) ? enBaseDir : null;
    }
}
