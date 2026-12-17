using System.Collections.ObjectModel;
using System.Diagnostics;
using System.IO;
using System.Windows;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Microsoft.Win32;
using StockProWindows.Data;
using StockProWindows.Services;

namespace StockProWindows.ViewModels;

public partial class RespaldosViewModel : ObservableObject
{
    private readonly IBackupService _backupService;

    [ObservableProperty]
    private bool procesando;

    [ObservableProperty]
    private string mensajeEstado = string.Empty;

    [ObservableProperty]
    private bool esError;

    [ObservableProperty]
    private string rutaDatosSegura = AppStoragePaths.DataRoot;

    [ObservableProperty]
    private string rutaCarpetaRespaldos = AppStoragePaths.BackupsFolderPath;

    [ObservableProperty]
    private string ultimoRespaldoTexto = "Sin respaldos registrados aún";

    [ObservableProperty]
    private bool respaldoAutomaticoActivo = true;

    [ObservableProperty]
    private int frecuenciaHoras = 24;

    [ObservableProperty]
    private int maxVersionesAutomaticas = 7;

    public ObservableCollection<BackupEntryInfo> RespaldosDisponibles { get; } = [];

    public int TotalRespaldos => RespaldosDisponibles.Count;

    public event Action? RespaldoRestaurado;

    public RespaldosViewModel(IBackupService backupService)
    {
        _backupService = backupService;
    }

    [RelayCommand]
    public void CargarEstado()
    {
        AppStoragePaths.AsegurarEstructuraDirectorios();
        RutaDatosSegura = AppStoragePaths.DataRoot;
        RutaCarpetaRespaldos = AppStoragePaths.BackupsFolderPath;

        var cfg = _backupService.ObtenerConfiguracion();
        RespaldoAutomaticoActivo = cfg.RespaldoAutomaticoActivo;
        FrecuenciaHoras = cfg.FrecuenciaHoras;
        MaxVersionesAutomaticas = cfg.MaxVersionesAutomaticas;

        RespaldosDisponibles.Clear();
        foreach (var item in _backupService.ListarRespaldos())
        {
            RespaldosDisponibles.Add(item);
        }
        OnPropertyChanged(nameof(TotalRespaldos));

        if (RespaldosDisponibles.Count > 0)
        {
            var ultimo = RespaldosDisponibles[0];
            UltimoRespaldoTexto = $"{ultimo.FechaTexto} ({ultimo.BackupType} · {ultimo.SizeFormatted})";
        }
        else
        {
            UltimoRespaldoTexto = "Aún no hay respaldos .zip en la carpeta segura";
        }
    }

    [RelayCommand]
    public void GuardarConfiguracionAutomatica()
    {
        try
        {
            var actual = _backupService.ObtenerConfiguracion();
            actual.RespaldoAutomaticoActivo = RespaldoAutomaticoActivo;
            actual.FrecuenciaHoras = Math.Clamp(FrecuenciaHoras, 1, 720);
            actual.MaxVersionesAutomaticas = Math.Clamp(MaxVersionesAutomaticas, 1, 50);
            _backupService.GuardarConfiguracion(actual);

            FrecuenciaHoras = actual.FrecuenciaHoras;
            MaxVersionesAutomaticas = actual.MaxVersionesAutomaticas;
            EsError = false;
            MensajeEstado = actual.RespaldoAutomaticoActivo
                ? $"Respaldo automático activado: cada {actual.FrecuenciaHoras} hora(s), conservando {actual.MaxVersionesAutomaticas} versiones."
                : "Respaldo automático desactivado. Puedes crear respaldos manuales cuando quieras.";
        }
        catch (Exception ex)
        {
            EsError = true;
            MensajeEstado = $"No se pudo guardar la configuración de respaldos: {ex.Message}";
        }
    }

    [RelayCommand]
    public async Task CrearRespaldoLocalAsync()
    {
        Procesando = true;
        EsError = false;
        MensajeEstado = "Creando respaldo verificado (.zip) con base de datos, imágenes y configuración...";

        try
        {
            var creado = await _backupService.CrearRespaldoZipAsync(AppStoragePaths.BackupsFolderPath, "Manual");
            CargarEstado();
            MensajeEstado = $"Respaldo verificado creado: {creado.FileName} ({creado.ProductCount} productos, {creado.SaleCount} ventas, {creado.SizeFormatted}).";
        }
        catch (Exception ex)
        {
            EsError = true;
            MensajeEstado = $"Error al crear respaldo: {ex.Message}";
        }
        finally
        {
            Procesando = false;
        }
    }

    [RelayCommand]
    public async Task ExportarRespaldoEnOtraCarpetaAsync()
    {
        var dialog = new OpenFolderDialog
        {
            Title = "Elige la carpeta donde guardar una copia externa del respaldo .zip"
        };

        if (dialog.ShowDialog() != true || string.IsNullOrWhiteSpace(dialog.FolderName))
            return;

        Procesando = true;
        EsError = false;
        MensajeEstado = "Generando respaldo .zip verificado en la carpeta seleccionada...";

        try
        {
            var creado = await _backupService.CrearRespaldoZipAsync(dialog.FolderName, "Manual");
            CargarEstado();
            MensajeEstado = $"Copia de respaldo guardada en: {creado.FilePath}";
        }
        catch (Exception ex)
        {
            EsError = true;
            MensajeEstado = $"Error al exportar respaldo externo: {ex.Message}";
        }
        finally
        {
            Procesando = false;
        }
    }

    [RelayCommand]
    public async Task VerificarRespaldoAsync(BackupEntryInfo? item)
    {
        if (item is null)
            return;

        Procesando = true;
        EsError = false;
        MensajeEstado = $"Verificando SHA-256 e integridad SQLite de {item.FileName}...";

        try
        {
            var res = await _backupService.VerificarIntegridadRespaldoAsync(item.FilePath);
            EsError = !res.EsValido;
            MensajeEstado = res.Mensaje;
        }
        catch (Exception ex)
        {
            EsError = true;
            MensajeEstado = $"Error verificando respaldo: {ex.Message}";
        }
        finally
        {
            Procesando = false;
        }
    }

    [RelayCommand]
    public async Task RestaurarDesdeListaAsync(BackupEntryInfo? item)
    {
        if (item is null)
            return;

        await EjecutarRestauracionConfirmadaAsync(item.FilePath, item.FileName);
    }

    [RelayCommand]
    public async Task RestaurarDesdeArchivoAsync()
    {
        var dialog = new OpenFileDialog
        {
            Title = "Seleccionar archivo de respaldo StockPro (.zip)",
            Filter = "Respaldos StockPro (*.zip)|*.zip",
            InitialDirectory = Directory.Exists(AppStoragePaths.BackupsFolderPath)
                ? AppStoragePaths.BackupsFolderPath
                : AppStoragePaths.DataRoot
        };

        if (dialog.ShowDialog() != true)
            return;

        await EjecutarRestauracionConfirmadaAsync(dialog.FileName, Path.GetFileName(dialog.FileName));
    }

    private async Task EjecutarRestauracionConfirmadaAsync(string zipPath, string displayName)
    {
        Procesando = true;
        EsError = false;
        MensajeEstado = $"Validando respaldo '{displayName}' antes de solicitar confirmación...";

        try
        {
            var check = await _backupService.VerificarIntegridadRespaldoAsync(zipPath);
            if (!check.EsValido)
            {
                EsError = true;
                MensajeEstado = $"Restauración cancelada porque el archivo no superó la validación: {check.Mensaje}";
                return;
            }

            string detalleContenido = check.Manifest is null
                ? "Respaldo SQLite válido"
                : $"• Fecha: {check.Manifest.CreatedAtLocal:dd/MM/yyyy HH:mm:ss}\n" +
                  $"• Productos: {check.Manifest.ProductCount}\n" +
                  $"• Ventas registradas: {check.Manifest.SaleCount}\n" +
                  $"• Versión del respaldo: {check.Manifest.AppVersion}";

            var confirm = global::System.Windows.MessageBox.Show(
                $"¿Confirmas que deseas restaurar el respaldo '{displayName}'?\n\n" +
                $"{detalleContenido}\n\n" +
                "ADVERTENCIA: La base de datos e imágenes actuales se reemplazarán con este respaldo.\n" +
                "Para tu seguridad, primero se guardará una copia automática (PreRestauracion) del estado actual.",
                "Confirmar restauración de datos — StockPro Windows",
                global::System.Windows.MessageBoxButton.YesNo,
                global::System.Windows.MessageBoxImage.Warning,
                global::System.Windows.MessageBoxResult.No);

            if (confirm != global::System.Windows.MessageBoxResult.Yes)
            {
                EsError = false;
                MensajeEstado = "Restauración cancelada por el usuario. Tus datos actuales no fueron modificados.";
                return;
            }

            MensajeEstado = "Creando punto de seguridad previo y restaurando base de datos...";
            var result = await _backupService.RestaurarRespaldoAsync(zipPath);
            CargarEstado();

            EsError = !result.Exito;
            MensajeEstado = result.Mensaje;

            if (result.Exito)
            {
                RespaldoRestaurado?.Invoke();
            }
        }
        catch (Exception ex)
        {
            EsError = true;
            MensajeEstado = $"Error al restaurar respaldo: {ex.Message}";
        }
        finally
        {
            Procesando = false;
        }
    }

    [RelayCommand]
    public void AbrirCarpetaDatos()
    {
        try
        {
            AppStoragePaths.AsegurarEstructuraDirectorios();
            Process.Start(new ProcessStartInfo
            {
                FileName = AppStoragePaths.DataRoot,
                UseShellExecute = true
            });
        }
        catch (Exception ex)
        {
            EsError = true;
            MensajeEstado = $"No se pudo abrir la carpeta de datos: {ex.Message}";
        }
    }

    [RelayCommand]
    public void AbrirCarpetaRespaldos()
    {
        try
        {
            AppStoragePaths.AsegurarEstructuraDirectorios();
            Process.Start(new ProcessStartInfo
            {
                FileName = AppStoragePaths.BackupsFolderPath,
                UseShellExecute = true
            });
        }
        catch (Exception ex)
        {
            EsError = true;
            MensajeEstado = $"No se pudo abrir la carpeta de respaldos: {ex.Message}";
        }
    }
}
