using System.Collections.ObjectModel;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Microsoft.EntityFrameworkCore;
using Microsoft.Win32;
using StockProWindows.Data;
using StockProWindows.Models;
using StockProWindows.Services;

namespace StockProWindows.ViewModels;

public record ResumenProductoReporte(
    string CodigoBarras,
    string Nombre,
    string Categoria,
    decimal PrecioCosto,
    decimal PrecioVenta,
    int StockActual,
    int StockMinimo,
    int StockMaximo,
    int VendidosTotales,
    decimal TotalIngresos,
    decimal GananciaNeta)
{
    public string LimitesTexto => $"Mín: {StockMinimo} · Máx: {StockMaximo}";
}

public partial class ReportesViewModel : ObservableObject
{
    private readonly AppDbContext _db;
    private readonly IExcelExportService _excelService;

    [ObservableProperty]
    private bool procesando;

    [ObservableProperty]
    private string mensajeEstado = string.Empty;

    [ObservableProperty]
    private bool esError;

    public ObservableCollection<ResumenProductoReporte> ResumenProductos { get; } = [];
    public ObservableCollection<MovimientoVenta> UltimosMovimientos { get; } = [];

    public event Action? InventarioActualizadoDesdeExcel;

    public ReportesViewModel(
        AppDbContext db,
        IExcelExportService excelService)
    {
        _db = db;
        _excelService = excelService;
    }

    [RelayCommand]
    public async Task CargarReportesAsync()
    {
        var productos = (await _db.Productos
            .Include(p => p.Movimientos)
            .AsNoTracking()
            .ToListAsync())
            .OrderBy(p => p.Nombre, StringComparer.CurrentCultureIgnoreCase)
            .ToList();

        ResumenProductos.Clear();
        foreach (var p in productos)
        {
            ResumenProductos.Add(new ResumenProductoReporte(
                p.CodigoBarras,
                p.Nombre,
                p.Categoria,
                p.PrecioCosto,
                p.PrecioVenta,
                p.StockActual,
                p.StockMinimo,
                p.StockMaximo,
                p.VendidosTotales,
                p.Movimientos.Sum(m => m.CantidadVendida * m.PrecioUnitario),
                p.Movimientos.Sum(m => m.Ganancia)));
        }

        var recientes = await _db.MovimientosVenta
            .Include(m => m.Producto)
            .OrderByDescending(m => m.FechaHora)
            .Take(50)
            .AsNoTracking()
            .ToListAsync();

        UltimosMovimientos.Clear();
        foreach (var m in recientes)
            UltimosMovimientos.Add(m);
    }

    [RelayCommand]
    public async Task ExportarExcelAsync()
    {
        var saveDialog = new SaveFileDialog
        {
            Title = "Descargar Respaldo Editable en Excel",
            Filter = "Libro de Excel (*.xlsx)|*.xlsx",
            FileName = $"StockPro_Respaldo_Excel_{DateTime.Now:yyyyMMdd_HHmm}.xlsx"
        };

        if (saveDialog.ShowDialog() != true)
            return;

        Procesando = true;
        EsError = false;
        MensajeEstado = "Generando respaldo en Excel (.xlsx)...";

        try
        {
            await _excelService.ExportarInventarioCompletoAsync(saveDialog.FileName);
            MensajeEstado = $"Respaldo Excel guardado en: {saveDialog.FileName}";
        }
        catch (Exception ex)
        {
            MensajeEstado = $"Error al exportar Excel: {ex.Message}";
            EsError = true;
        }
        finally
        {
            Procesando = false;
        }
    }

    [RelayCommand]
    public async Task ImportarExcelAsync()
    {
        var openDialog = new OpenFileDialog
        {
            Title = "Subir Excel Modificado (.xlsx) para Actualizar Inventario",
            Filter = "Libro de Excel (*.xlsx)|*.xlsx"
        };

        if (openDialog.ShowDialog() != true)
            return;

        Procesando = true;
        EsError = false;
        MensajeEstado = "Sincronizando cambios del archivo Excel con la base de datos SQLite...";

        try
        {
            var result = await _excelService.ImportarDesdeExcelAsync(openDialog.FileName);
            await CargarReportesAsync();
            InventarioActualizadoDesdeExcel?.Invoke();

            MensajeEstado =
                $"Base de datos actualizada desde Excel: {result.Actualizados} producto(s) actualizados, {result.Agregados} nuevo(s) agregados. Al volver a descargar Excel ya incluirá estos cambios.";
        }
        catch (Exception ex)
        {
            MensajeEstado = $"Error al importar Excel: {ex.Message}";
            EsError = true;
        }
        finally
        {
            Procesando = false;
        }
    }
}
