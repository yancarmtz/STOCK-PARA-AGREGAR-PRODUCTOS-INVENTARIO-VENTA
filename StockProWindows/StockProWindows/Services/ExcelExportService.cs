using System.Globalization;
using System.IO;
using System.Text;
using ClosedXML.Excel;
using Microsoft.EntityFrameworkCore;
using StockProWindows.Data;
using StockProWindows.Models;

namespace StockProWindows.Services;

public record ExcelImportResult(int Actualizados, int Agregados, int MovimientosImportados);

public interface IExcelExportService
{
    Task ExportarInventarioCompletoAsync(string rutaDestinoXlsx);
    Task<ExcelImportResult> ImportarDesdeExcelAsync(string rutaOrigenXlsx);
}

public class ExcelExportService : IExcelExportService
{
    private readonly AppDbContext _db;
    private static readonly char[] CaracteresInvalidosExcel = ['\\', '/', '?', '*', '[', ']', ':'];

    public ExcelExportService(AppDbContext db)
    {
        _db = db;
    }

    public async Task ExportarInventarioCompletoAsync(string rutaDestinoXlsx)
    {
        var productos = (await _db.Productos
            .Include(p => p.Movimientos)
            .AsNoTracking()
            .ToListAsync())
            .OrderBy(p => p.Nombre, StringComparer.CurrentCultureIgnoreCase)
            .ToList();

        var todosMovimientos = await _db.MovimientosVenta
            .Include(m => m.Producto)
            .OrderBy(m => m.FechaHora)
            .AsNoTracking()
            .ToListAsync();

        await Task.Run(() =>
        {
            using var workbook = new XLWorkbook();

            // ============================================================
            // PESTAÑA 1: "Resumen General" (Editable y re-importable)
            // ============================================================
            var wsResumen = workbook.Worksheets.Add("Resumen General");

            wsResumen.Cell(1, 1).Value = "STOCKPRO WINDOWS — RESUMEN GENERAL E INVENTARIO EDITABLE (MXN)";
            wsResumen.Range(1, 1, 1, 11).Merge().Style
                .Font.SetBold(true)
                .Font.SetFontSize(13)
                .Font.SetFontColor(XLColor.White)
                .Fill.SetBackgroundColor(XLColor.FromHtml("#0F6CBD"))
                .Alignment.SetHorizontal(XLAlignmentHorizontalValues.Left)
                .Alignment.SetVertical(XLAlignmentVerticalValues.Center);
            wsResumen.Row(1).Height = 28;

            string[] headers =
            [
                "Código",
                "Nombre",
                "Categoría",
                "Precio Costo (MXN)",
                "Precio Venta (MXN)",
                "Stock Disponible",
                "Cantidad Vendida",
                "Total Ingresos (MXN)",
                "Ganancia Neta (MXN)",
                "Stock Mínimo",
                "Stock Máximo"
            ];

            for (int col = 0; col < headers.Length; col++)
            {
                var cell = wsResumen.Cell(2, col + 1);
                cell.Value = headers[col];
                cell.Style.Font.SetBold(true)
                    .Font.SetFontColor(XLColor.White)
                    .Fill.SetBackgroundColor(XLColor.FromHtml("#1E293B"))
                    .Alignment.SetHorizontal(col >= 3 ? XLAlignmentHorizontalValues.Right : XLAlignmentHorizontalValues.Left)
                    .Border.SetOutsideBorder(XLBorderStyleValues.Thin);
            }
            wsResumen.Row(2).Height = 22;

            int row = 3;
            foreach (var prod in productos)
            {
                decimal totalIngresos = prod.Movimientos.Sum(m => m.CantidadVendida * m.PrecioUnitario);
                decimal gananciaNeta = prod.Movimientos.Sum(m => m.Ganancia);

                wsResumen.Cell(row, 1).Value = prod.CodigoBarras;
                wsResumen.Cell(row, 1).Style.NumberFormat.Format = "@";
                wsResumen.Cell(row, 2).Value = prod.Nombre;
                wsResumen.Cell(row, 3).Value = prod.Categoria;
                wsResumen.Cell(row, 4).Value = prod.PrecioCosto;
                wsResumen.Cell(row, 5).Value = prod.PrecioVenta;
                wsResumen.Cell(row, 6).Value = prod.StockActual;
                wsResumen.Cell(row, 7).Value = prod.VendidosTotales;
                wsResumen.Cell(row, 8).Value = totalIngresos;
                wsResumen.Cell(row, 9).Value = gananciaNeta;
                wsResumen.Cell(row, 10).Value = prod.StockMinimo;
                wsResumen.Cell(row, 11).Value = prod.StockMaximo;

                wsResumen.Cell(row, 4).Style.NumberFormat.Format = "$#,##0.00 \"MXN\"";
                wsResumen.Cell(row, 5).Style.NumberFormat.Format = "$#,##0.00 \"MXN\"";
                wsResumen.Cell(row, 6).Style.NumberFormat.Format = "#,##0";
                wsResumen.Cell(row, 7).Style.NumberFormat.Format = "#,##0";
                wsResumen.Cell(row, 8).Style.NumberFormat.Format = "$#,##0.00 \"MXN\"";
                wsResumen.Cell(row, 9).Style.NumberFormat.Format = "$#,##0.00 \"MXN\"";
                wsResumen.Cell(row, 10).Style.NumberFormat.Format = "#,##0";
                wsResumen.Cell(row, 11).Style.NumberFormat.Format = "#,##0";

                if (prod.StockActual <= prod.StockMinimo)
                {
                    wsResumen.Range(row, 1, row, 11).Style.Fill.SetBackgroundColor(XLColor.FromHtml("#FEE2E2"));
                    wsResumen.Cell(row, 6).Style.Font.SetFontColor(XLColor.FromHtml("#B91C1C")).Font.SetBold(true);
                }
                else if (row % 2 == 0)
                {
                    wsResumen.Range(row, 1, row, 11).Style.Fill.SetBackgroundColor(XLColor.FromHtml("#F8FAFC"));
                }

                wsResumen.Range(row, 1, row, 11).Style.Border.SetBottomBorder(XLBorderStyleValues.Hair);
                row++;
            }

            // Fila de Totales con fórmulas SUM reales
            int totalRow = row;
            wsResumen.Cell(totalRow, 1).Value = "TOTALES";
            wsResumen.Range(totalRow, 1, totalRow, 5).Merge().Style
                .Alignment.SetHorizontal(XLAlignmentHorizontalValues.Right);

            if (productos.Count > 0)
            {
                int lastDataRow = totalRow - 1;
                wsResumen.Cell(totalRow, 6).FormulaA1 = $"=SUM(F3:F{lastDataRow})";
                wsResumen.Cell(totalRow, 7).FormulaA1 = $"=SUM(G3:G{lastDataRow})";
                wsResumen.Cell(totalRow, 8).FormulaA1 = $"=SUM(H3:H{lastDataRow})";
                wsResumen.Cell(totalRow, 9).FormulaA1 = $"=SUM(I3:I{lastDataRow})";
            }
            else
            {
                wsResumen.Cell(totalRow, 6).Value = 0;
                wsResumen.Cell(totalRow, 7).Value = 0;
                wsResumen.Cell(totalRow, 8).Value = 0;
                wsResumen.Cell(totalRow, 9).Value = 0;
            }

            wsResumen.Cell(totalRow, 6).Style.NumberFormat.Format = "#,##0";
            wsResumen.Cell(totalRow, 7).Style.NumberFormat.Format = "#,##0";
            wsResumen.Cell(totalRow, 8).Style.NumberFormat.Format = "$#,##0.00 \"MXN\"";
            wsResumen.Cell(totalRow, 9).Style.NumberFormat.Format = "$#,##0.00 \"MXN\"";

            wsResumen.Range(totalRow, 1, totalRow, 11).Style
                .Font.SetBold(true)
                .Fill.SetBackgroundColor(XLColor.FromHtml("#E2E8F0"))
                .Border.SetTopBorder(XLBorderStyleValues.Medium)
                .Border.SetBottomBorder(XLBorderStyleValues.Double);

            wsResumen.Columns().AdjustToContents();

            // ============================================================
            // PESTAÑAS INDIVIDUALES POR PRODUCTO
            // ============================================================
            var nombresUsados = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
            {
                "Resumen General",
                "Historial Ventas"
            };

            foreach (var prod in productos)
            {
                string nombrePestana = GenerarNombrePestanaUnico(prod.Nombre, nombresUsados);
                var wsProd = workbook.Worksheets.Add(nombrePestana);

                wsProd.Cell(1, 1).Value = "FICHA DE PRODUCTO E HISTORIAL DE VENTAS (MXN)";
                wsProd.Range(1, 1, 1, 5).Merge().Style
                    .Font.SetBold(true)
                    .Font.SetFontSize(12)
                    .Font.SetFontColor(XLColor.White)
                    .Fill.SetBackgroundColor(XLColor.FromHtml("#0F6CBD"));
                wsProd.Row(1).Height = 26;

                wsProd.Cell(2, 1).Value = "Nombre del producto:";
                wsProd.Cell(2, 2).Value = prod.Nombre;
                wsProd.Cell(3, 1).Value = "Código de barras:";
                wsProd.Cell(3, 2).Value = prod.CodigoBarras;
                wsProd.Cell(4, 1).Value = "Cantidad disponible actual:";
                wsProd.Cell(4, 2).Value = prod.StockActual;
                wsProd.Cell(5, 1).Value = "Total de unidades vendidas:";
                wsProd.Cell(5, 2).Value = prod.VendidosTotales;

                wsProd.Range(2, 1, 5, 1).Style.Font.SetBold(true).Fill.SetBackgroundColor(XLColor.FromHtml("#F1F5F9"));
                wsProd.Range(2, 1, 5, 2).Style.Border.SetOutsideBorder(XLBorderStyleValues.Thin);

                int headerRow = 7;
                string[] histHeaders = ["Fecha / Hora", "Cantidad Vendida", "Precio Unitario (MXN)", "Subtotal (MXN)", "Método de Pago"];
                for (int c = 0; c < histHeaders.Length; c++)
                {
                    var cell = wsProd.Cell(headerRow, c + 1);
                    cell.Value = histHeaders[c];
                    cell.Style.Font.SetBold(true)
                        .Font.SetFontColor(XLColor.White)
                        .Fill.SetBackgroundColor(XLColor.FromHtml("#1E293B"))
                        .Alignment.SetHorizontal(c >= 1 && c <= 3 ? XLAlignmentHorizontalValues.Right : XLAlignmentHorizontalValues.Left);
                }

                var movimientos = prod.Movimientos.OrderBy(m => m.FechaHora).ToList();
                int mRow = headerRow + 1;

                if (movimientos.Count == 0)
                {
                    wsProd.Cell(mRow, 1).Value = "Sin ventas registradas aún";
                    wsProd.Range(mRow, 1, mRow, 5).Merge().Style.Font.SetItalic(true).Font.SetFontColor(XLColor.Gray);
                }
                else
                {
                    foreach (var mov in movimientos)
                    {
                        wsProd.Cell(mRow, 1).Value = mov.FechaHora.ToString("yyyy-MM-dd HH:mm:ss");
                        wsProd.Cell(mRow, 2).Value = mov.CantidadVendida;
                        wsProd.Cell(mRow, 3).Value = mov.PrecioUnitario;
                        wsProd.Cell(mRow, 4).FormulaA1 = $"=B{mRow}*C{mRow}";
                        wsProd.Cell(mRow, 5).Value = NormalizarMetodoPagoExcel(mov.MetodoPago);

                        wsProd.Cell(mRow, 2).Style.NumberFormat.Format = "#,##0";
                        wsProd.Cell(mRow, 3).Style.NumberFormat.Format = "$#,##0.00 \"MXN\"";
                        wsProd.Cell(mRow, 4).Style.NumberFormat.Format = "$#,##0.00 \"MXN\"";
                        wsProd.Range(mRow, 1, mRow, 5).Style.Border.SetBottomBorder(XLBorderStyleValues.Hair);
                        mRow++;
                    }

                    int lastMovRow = mRow - 1;
                    wsProd.Cell(mRow, 1).Value = "TOTAL";
                    wsProd.Cell(mRow, 2).FormulaA1 = $"=SUM(B{headerRow + 1}:B{lastMovRow})";
                    wsProd.Cell(mRow, 4).FormulaA1 = $"=SUM(D{headerRow + 1}:D{lastMovRow})";
                    wsProd.Cell(mRow, 2).Style.NumberFormat.Format = "#,##0";
                    wsProd.Cell(mRow, 4).Style.NumberFormat.Format = "$#,##0.00 \"MXN\"";
                    wsProd.Range(mRow, 1, mRow, 5).Style
                        .Font.SetBold(true)
                        .Fill.SetBackgroundColor(XLColor.FromHtml("#E2E8F0"));
                }

                wsProd.Columns().AdjustToContents();
            }

            // ============================================================
            // PESTAÑA DE RESPALDO COMPLETO: "Historial Ventas"
            // ============================================================
            var wsMovs = workbook.Worksheets.Add("Historial Ventas");
            string[] movHeaders =
            [
                "ID Movimiento",
                "Código Producto",
                "Nombre Producto",
                "Cantidad Vendida",
                "Precio Unitario (MXN)",
                "Ganancia (MXN)",
                "Fecha ISO",
                "Método de Pago",
                "Folio Venta",
                "Recibido (MXN)",
                "Cambio (MXN)"
            ];
            for (int c = 0; c < movHeaders.Length; c++)
            {
                var cell = wsMovs.Cell(1, c + 1);
                cell.Value = movHeaders[c];
                cell.Style.Font.SetBold(true)
                    .Font.SetFontColor(XLColor.White)
                    .Fill.SetBackgroundColor(XLColor.FromHtml("#1E293B"));
            }

            int rMov = 2;
            foreach (var mov in todosMovimientos)
            {
                decimal subtotal = mov.CantidadVendida * mov.PrecioUnitario;
                wsMovs.Cell(rMov, 1).Value = mov.Id;
                wsMovs.Cell(rMov, 2).Value = mov.Producto?.CodigoBarras ?? string.Empty;
                wsMovs.Cell(rMov, 2).Style.NumberFormat.Format = "@";
                wsMovs.Cell(rMov, 3).Value = mov.Producto?.Nombre ?? $"Producto #{mov.ProductoId}";
                wsMovs.Cell(rMov, 4).Value = mov.CantidadVendida;
                wsMovs.Cell(rMov, 5).Value = mov.PrecioUnitario;
                wsMovs.Cell(rMov, 6).Value = mov.Ganancia;
                wsMovs.Cell(rMov, 7).Value = mov.FechaHora.ToString("o");
                wsMovs.Cell(rMov, 8).Value = string.IsNullOrWhiteSpace(mov.MetodoPago) ? "Efectivo" : mov.MetodoPago;
                wsMovs.Cell(rMov, 9).Value = string.IsNullOrWhiteSpace(mov.FolioVenta) ? $"V-{mov.Id:D5}" : mov.FolioVenta;
                wsMovs.Cell(rMov, 10).Value = mov.MontoRecibido > 0m ? mov.MontoRecibido : subtotal;
                wsMovs.Cell(rMov, 11).Value = mov.CambioEntregado;
                wsMovs.Cell(rMov, 5).Style.NumberFormat.Format = "$#,##0.00 \"MXN\"";
                wsMovs.Cell(rMov, 6).Style.NumberFormat.Format = "$#,##0.00 \"MXN\"";
                wsMovs.Cell(rMov, 10).Style.NumberFormat.Format = "$#,##0.00 \"MXN\"";
                wsMovs.Cell(rMov, 11).Style.NumberFormat.Format = "$#,##0.00 \"MXN\"";
                rMov++;
            }
            wsMovs.Columns().AdjustToContents();

            workbook.SaveAs(rutaDestinoXlsx);
        });
    }

    public async Task<ExcelImportResult> ImportarDesdeExcelAsync(string rutaOrigenXlsx)
    {
        if (!File.Exists(rutaOrigenXlsx))
            throw new FileNotFoundException("No se encontró el archivo Excel seleccionado.");

        using var workbook = new XLWorkbook(rutaOrigenXlsx);
        var wsResumen = workbook.Worksheets.FirstOrDefault(w =>
                            Normalizar(w.Name).Contains("resumen"))
                        ?? workbook.Worksheets.FirstOrDefault()
                        ?? throw new InvalidOperationException("El archivo Excel no contiene hojas válidas.");

        int lastRow = wsResumen.LastRowUsed()?.RowNumber() ?? 0;
        int lastCol = wsResumen.LastColumnUsed()?.ColumnNumber() ?? 10;

        int headerRowIdx = -1;
        var colMap = new Dictionary<string, int>();

        for (int r = 1; r <= Math.Min(10, lastRow); r++)
        {
            var detected = new Dictionary<string, int>();
            for (int c = 1; c <= Math.Min(20, lastCol); c++)
            {
                string text = Normalizar(wsResumen.Cell(r, c).GetString());
                if (string.IsNullOrEmpty(text)) continue;

                if (text.Contains("codigo")) detected["codigo"] = c;
                else if (text == "nombre" || text.Contains("nombre del producto") || text == "producto")
                    detected["nombre"] = c;
                else if (text.Contains("categoria")) detected["categoria"] = c;
                else if (text.Contains("costo")) detected["costo"] = c;
                else if (text.Contains("venta") && !text.Contains("total")) detected["venta"] = c;
                else if (text.Contains("stock minimo") || text.Contains("minimo")) detected["stockMinimo"] = c;
                else if (text.Contains("stock maximo") || text.Contains("maximo")) detected["stockMaximo"] = c;
                else if (text.Contains("stock") || text.Contains("disponible")) detected["stock"] = c;
                else if (text.Contains("vendida") || text.Contains("vendidos")) detected["vendidos"] = c;
            }

            if (detected.ContainsKey("nombre") || detected.ContainsKey("codigo"))
            {
                headerRowIdx = r;
                colMap = detected;
                break;
            }
        }

        if (headerRowIdx == -1)
            throw new InvalidOperationException("No se reconocieron las columnas de inventario en el Excel.");

        int colCodigo = colMap.GetValueOrDefault("codigo", 1);
        int colNombre = colMap.GetValueOrDefault("nombre", 2);
        int colCategoria = colMap.GetValueOrDefault("categoria", 3);
        int colCosto = colMap.GetValueOrDefault("costo", 4);
        int colVenta = colMap.GetValueOrDefault("venta", 5);
        int colStock = colMap.GetValueOrDefault("stock", 6);
        int colVendidos = colMap.GetValueOrDefault("vendidos", 7);
        int colStockMin = colMap.GetValueOrDefault("stockMinimo", 10);
        int colStockMax = colMap.GetValueOrDefault("stockMaximo", 11);

        var existentes = await _db.Productos.ToListAsync();
        int actualizados = 0;
        int agregados = 0;

        for (int r = headerRowIdx + 1; r <= lastRow; r++)
        {
            string rawCodigo = wsResumen.Cell(r, colCodigo).GetString().Trim();
            string rawNombre = wsResumen.Cell(r, colNombre).GetString().Trim();

            if (Normalizar(rawCodigo) == "totales" || Normalizar(rawNombre) == "totales")
                break;

            if (string.IsNullOrWhiteSpace(rawNombre))
                continue;

            string codigoFinal = string.IsNullOrWhiteSpace(rawCodigo)
                ? $"200{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() % 10000000000:D10}"
                : rawCodigo;

            string categoria = wsResumen.Cell(r, colCategoria).GetString().Trim();
            if (string.IsNullOrWhiteSpace(categoria))
                categoria = "General";

            decimal? costo = LeerDecimalCelda(wsResumen.Cell(r, colCosto));
            decimal? venta = LeerDecimalCelda(wsResumen.Cell(r, colVenta));
            decimal? stock = LeerDecimalCelda(wsResumen.Cell(r, colStock));
            decimal? vendidos = LeerDecimalCelda(wsResumen.Cell(r, colVendidos));
            decimal? stockMin = LeerDecimalCelda(wsResumen.Cell(r, colStockMin));
            decimal? stockMax = LeerDecimalCelda(wsResumen.Cell(r, colStockMax));

            var prodExistente = existentes.FirstOrDefault(p =>
                string.Equals(p.CodigoBarras.Trim(), codigoFinal, StringComparison.OrdinalIgnoreCase));

            if (prodExistente is not null)
            {
                prodExistente.Nombre = rawNombre;
                prodExistente.Categoria = categoria;
                if (costo.HasValue && costo.Value >= 0) prodExistente.PrecioCosto = costo.Value;
                if (venta.HasValue && venta.Value >= 0) prodExistente.PrecioVenta = venta.Value;
                if (stock.HasValue && stock.Value >= 0) prodExistente.StockActual = (int)Math.Round(stock.Value);
                if (vendidos.HasValue && vendidos.Value >= 0) prodExistente.VendidosTotales = (int)Math.Round(vendidos.Value);
                if (stockMin.HasValue && stockMin.Value >= 0) prodExistente.StockMinimo = (int)Math.Round(stockMin.Value);
                if (stockMax.HasValue && stockMax.Value >= 0)
                    prodExistente.StockMaximo = Math.Max(prodExistente.StockMinimo, (int)Math.Round(stockMax.Value));
                actualizados++;
            }
            else
            {
                int minVal = stockMin.HasValue && stockMin.Value >= 0 ? (int)Math.Round(stockMin.Value) : 5;
                int maxVal = stockMax.HasValue && stockMax.Value >= 0
                    ? Math.Max(minVal, (int)Math.Round(stockMax.Value))
                    : Math.Max(minVal, 50);

                var nuevo = new Producto
                {
                    CodigoBarras = codigoFinal,
                    Nombre = rawNombre,
                    Categoria = categoria,
                    PrecioCosto = costo.HasValue && costo.Value >= 0 ? costo.Value : 0m,
                    PrecioVenta = venta.HasValue && venta.Value >= 0 ? venta.Value : 0m,
                    StockActual = stock.HasValue && stock.Value >= 0 ? (int)Math.Round(stock.Value) : 0,
                    StockMinimo = minVal,
                    StockMaximo = maxVal,
                    VendidosTotales = vendidos.HasValue && vendidos.Value >= 0 ? (int)Math.Round(vendidos.Value) : 0
                };
                _db.Productos.Add(nuevo);
                existentes.Add(nuevo);
                agregados++;
            }
        }

        if (actualizados == 0 && agregados == 0)
            throw new InvalidOperationException("No se encontraron filas de productos válidas para importar.");

        await _db.SaveChangesAsync();

        // Sincronizar movimientos si existe la pestaña "Historial Ventas"
        int movimientosImportados = 0;
        var wsMovs = workbook.Worksheets.FirstOrDefault(w =>
            Normalizar(w.Name) == "historial ventas");

        if (wsMovs is not null)
        {
            int lastMovRow = wsMovs.LastRowUsed()?.RowNumber() ?? 0;
            var movsExistentes = await _db.MovimientosVenta.AsNoTracking().ToListAsync();
            var prodPorCodigo = await _db.Productos.AsNoTracking()
                .ToDictionaryAsync(p => p.CodigoBarras.Trim().ToLowerInvariant(), p => p);

            for (int r = 2; r <= lastMovRow; r++)
            {
                string codigo = wsMovs.Cell(r, 2).GetString().Trim().ToLowerInvariant();
                decimal? cant = LeerDecimalCelda(wsMovs.Cell(r, 4));
                decimal? precioUnit = LeerDecimalCelda(wsMovs.Cell(r, 5));
                decimal? ganancia = LeerDecimalCelda(wsMovs.Cell(r, 6));
                string fechaRaw = wsMovs.Cell(r, 7).GetString().Trim();
                string metodoRaw = Normalizar(wsMovs.Cell(r, 8).GetString());
                string folioRaw = wsMovs.Cell(r, 9).GetString().Trim();
                decimal? recibidoCell = LeerDecimalCelda(wsMovs.Cell(r, 10));
                decimal? cambioCell = LeerDecimalCelda(wsMovs.Cell(r, 11));

                if (string.IsNullOrEmpty(codigo) || !cant.HasValue || cant.Value <= 0 || !precioUnit.HasValue)
                    continue;
                if (!prodPorCodigo.TryGetValue(codigo, out var prod))
                    continue;

                DateTime fecha = DateTime.TryParse(fechaRaw, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out var parsedDate)
                    ? parsedDate
                    : DateTime.Now;

                int cantInt = (int)Math.Round(cant.Value);
                bool yaExiste = movsExistentes.Any(m =>
                    m.ProductoId == prod.Id &&
                    m.CantidadVendida == cantInt &&
                    Math.Abs((m.FechaHora - fecha).TotalSeconds) < 2);

                if (!yaExiste)
                {
                    decimal subtotal = cantInt * precioUnit.Value;
                    string metodoFinal = NormalizarMetodoPagoExcel(metodoRaw);
                    bool esEfectivo = metodoFinal == "Efectivo";
                    decimal montoRecibidoFinal = !esEfectivo
                        ? subtotal
                        : (recibidoCell.HasValue && recibidoCell.Value >= subtotal ? recibidoCell.Value : subtotal);
                    decimal cambioFinal = !esEfectivo
                        ? 0m
                        : (cambioCell.HasValue && cambioCell.Value >= 0m
                            ? cambioCell.Value
                            : Math.Max(0m, montoRecibidoFinal - subtotal));

                    _db.MovimientosVenta.Add(new MovimientoVenta
                    {
                        ProductoId = prod.Id,
                        CantidadVendida = cantInt,
                        PrecioUnitario = precioUnit.Value,
                        Ganancia = ganancia ?? (precioUnit.Value - prod.PrecioCosto) * cantInt,
                        FechaHora = fecha,
                        MetodoPago = metodoFinal,
                        FolioVenta = string.IsNullOrWhiteSpace(folioRaw) ? string.Empty : folioRaw,
                        MontoRecibido = montoRecibidoFinal,
                        CambioEntregado = cambioFinal
                    });
                    movimientosImportados++;
                }
            }

            if (movimientosImportados > 0)
                await _db.SaveChangesAsync();
        }

        return new ExcelImportResult(actualizados, agregados, movimientosImportados);
    }

    private static decimal? LeerDecimalCelda(IXLCell cell)
    {
        if (cell.IsEmpty()) return null;

        if (cell.DataType == XLDataType.Number)
            return Convert.ToDecimal(cell.GetDouble(), CultureInfo.InvariantCulture);

        string text = cell.GetString();
        if (string.IsNullOrWhiteSpace(text))
        {
            try
            {
                return Convert.ToDecimal(cell.Value, CultureInfo.InvariantCulture);
            }
            catch
            {
                return null;
            }
        }

        var sb = new StringBuilder();
        foreach (char ch in text)
        {
            if (char.IsDigit(ch) || ch == '.' || ch == '-')
                sb.Append(ch);
        }

        string clean = sb.ToString();
        return decimal.TryParse(clean, NumberStyles.Any, CultureInfo.InvariantCulture, out decimal res)
            ? res
            : null;
    }

    private static string Normalizar(string raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return string.Empty;
        string decomposed = raw.Normalize(NormalizationForm.FormD);
        var sb = new StringBuilder();
        foreach (char c in decomposed)
        {
            if (CharUnicodeInfo.GetUnicodeCategory(c) != UnicodeCategory.NonSpacingMark)
                sb.Append(c);
        }
        return sb.ToString().ToLowerInvariant().Trim();
    }

    private static string NormalizarMetodoPagoExcel(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return "Efectivo";
        if (raw.Contains("tarjeta", StringComparison.OrdinalIgnoreCase)) return "Tarjeta";
        if (raw.Contains("transfer", StringComparison.OrdinalIgnoreCase)) return "Transferencia";
        if (raw.Contains("mixto", StringComparison.OrdinalIgnoreCase)) return "Pago Mixto";
        return "Efectivo";
    }

    private static string GenerarNombrePestanaUnico(string nombreProducto, HashSet<string> usados)
    {
        string limpio = nombreProducto;
        foreach (char c in CaracteresInvalidosExcel)
            limpio = limpio.Replace(c, ' ');

        limpio = string.Join(' ', limpio.Split(' ', StringSplitOptions.RemoveEmptyEntries)).Trim();
        if (string.IsNullOrWhiteSpace(limpio))
            limpio = "Producto";

        string baseName = limpio.Length > 31 ? limpio[..31].Trim() : limpio;
        string candidate = baseName;
        int counter = 2;

        while (usados.Contains(candidate))
        {
            string suffix = $"_{counter}";
            int maxLen = 31 - suffix.Length;
            string prefix = baseName.Length > maxLen ? baseName[..maxLen].Trim() : baseName;
            candidate = $"{prefix}{suffix}";
            counter++;
        }

        usados.Add(candidate);
        return candidate;
    }
}
