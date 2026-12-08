using System.IO;
using Microsoft.Data.Sqlite;
using StockProWindows.Data;

namespace StockProWindows.Services;

public interface IBackupService
{
    Task<string> CrearRespaldoAsync(string carpetaDestino);
}

public class BackupService : IBackupService
{
    public async Task<string> CrearRespaldoAsync(string carpetaDestino)
    {
        if (string.IsNullOrWhiteSpace(carpetaDestino))
            throw new ArgumentException("Debe seleccionar una carpeta de destino válida.");

        string nombreRespaldo = $"StockPro_Respaldo_{DateTime.Now:yyyyMMdd_HHmmss}";
        string rutaRespaldo = Path.Combine(carpetaDestino, nombreRespaldo);
        Directory.CreateDirectory(rutaRespaldo);

        // Liberar conexiones activas de SQLite antes de copiar inventario.db
        SqliteConnection.ClearAllPools();

        await Task.Run(() =>
        {
            if (File.Exists(AppDbContext.DatabasePath))
            {
                string dbDest = Path.Combine(rutaRespaldo, "inventario.db");
                File.Copy(AppDbContext.DatabasePath, dbDest, overwrite: true);
            }

            if (Directory.Exists(AppDbContext.ImagesFolderPath))
            {
                string imgsDest = Path.Combine(rutaRespaldo, "ImagenesProductos");
                Directory.CreateDirectory(imgsDest);

                foreach (string file in Directory.GetFiles(AppDbContext.ImagesFolderPath))
                {
                    string fileName = Path.GetFileName(file);
                    File.Copy(file, Path.Combine(imgsDest, fileName), overwrite: true);
                }
            }
        });

        return rutaRespaldo;
    }
}
