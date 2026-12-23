import ExcelJS from 'exceljs';
import { MovimientoVenta, Producto } from '../types/inventory';

const INVALID_SHEET_CHARS = /[\\/?*[\]:]/g;

export interface ExcelImportResult {
  productos: Producto[];
  movimientos: MovimientoVenta[];
  actualizados: number;
  agregados: number;
  movimientosImportados: number;
}

export function sanitizeExcelSheetName(rawName: string, usedNames: Set<string>): string {
  let clean = rawName.replace(INVALID_SHEET_CHARS, ' ').replace(/\s+/g, ' ').trim();
  if (!clean) clean = 'Producto';

  const baseName = clean.length > 31 ? clean.slice(0, 31).trim() : clean;
  let candidate = baseName;
  let counter = 2;

  while (usedNames.has(candidate.toLowerCase())) {
    const suffix = `_${counter}`;
    const maxLen = 31 - suffix.length;
    const prefix = baseName.length > maxLen ? baseName.slice(0, maxLen).trim() : baseName;
    candidate = `${prefix}${suffix}`;
    counter++;
  }

  usedNames.add(candidate.toLowerCase());
  return candidate;
}

export async function buildInventoryWorkbook(
  productos: Producto[],
  movimientos: MovimientoVenta[]
): Promise<ExcelJS.Workbook> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'StockPro Windows';
  workbook.created = new Date();

  const sortedProducts = [...productos].sort((a, b) =>
    a.nombre.localeCompare(b.nombre, 'es-MX', { sensitivity: 'base', numeric: true })
  );

  // =========================================================================
  // PESTAÑA 1: "Resumen General" (Editable y re-importable)
  // =========================================================================
  const wsResumen = workbook.addWorksheet('Resumen General');

  wsResumen.mergeCells('A1:K1');
  const titleCell = wsResumen.getCell('A1');
  titleCell.value = 'STOCKPRO WINDOWS — RESUMEN GENERAL E INVENTARIO EDITABLE (MXN)';
  titleCell.font = { bold: true, size: 13, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F6CBD' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left' };
  wsResumen.getRow(1).height = 28;

  const headers = [
    'Código',
    'Nombre',
    'Categoría',
    'Precio Costo (MXN)',
    'Precio Venta (MXN)',
    'Stock Disponible',
    'Cantidad Vendida',
    'Total Ingresos (MXN)',
    'Ganancia Neta (MXN)',
    'Stock Mínimo',
    'Stock Máximo',
  ];

  const headerRow = wsResumen.getRow(2);
  headerRow.height = 22;
  headers.forEach((h, idx) => {
    const cell = headerRow.getCell(idx + 1);
    cell.value = h;
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
    cell.alignment = {
      vertical: 'middle',
      horizontal: idx >= 3 ? 'right' : 'left',
    };
  });

  let rowIndex = 3;
  for (const prod of sortedProducts) {
    const prodMovs = movimientos.filter((m) => m.productoId === prod.id);
    const totalIngresos = prodMovs.reduce((acc, m) => acc + m.cantidadVendida * m.precioUnitario, 0);
    const gananciaNeta = prodMovs.reduce((acc, m) => acc + m.ganancia, 0);

    const row = wsResumen.getRow(rowIndex);
    row.values = [
      prod.codigoBarras,
      prod.nombre,
      prod.categoria,
      prod.precioCosto,
      prod.precioVenta,
      prod.stockActual,
      prod.vendidosTotales,
      totalIngresos,
      gananciaNeta,
      prod.stockMinimo,
      prod.stockMaximo ?? 50,
    ];

    row.getCell(1).numFmt = '@';
    row.getCell(4).numFmt = '$#,##0.00 "MXN"';
    row.getCell(5).numFmt = '$#,##0.00 "MXN"';
    row.getCell(6).numFmt = '#,##0';
    row.getCell(7).numFmt = '#,##0';
    row.getCell(8).numFmt = '$#,##0.00 "MXN"';
    row.getCell(9).numFmt = '$#,##0.00 "MXN"';
    row.getCell(10).numFmt = '#,##0';
    row.getCell(11).numFmt = '#,##0';

    const isLowStock = prod.stockActual <= prod.stockMinimo;
    for (let c = 1; c <= 11; c++) {
      const cell = row.getCell(c);
      if (isLowStock) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
        if (c === 6) {
          cell.font = { bold: true, color: { argb: 'FFB91C1C' } };
        }
      } else if (rowIndex % 2 === 0) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
      }
      cell.border = { bottom: { style: 'hair', color: { argb: 'FFCBD5E1' } } };
    }
    rowIndex++;
  }

  // Fila de Totales con fórmulas SUM
  const totalRow = wsResumen.getRow(rowIndex);
  wsResumen.mergeCells(rowIndex, 1, rowIndex, 5);
  totalRow.getCell(1).value = 'TOTALES';
  totalRow.getCell(1).alignment = { horizontal: 'right', vertical: 'middle' };

  if (sortedProducts.length > 0) {
    const lastDataRow = rowIndex - 1;
    totalRow.getCell(6).value = { formula: `SUM(F3:F${lastDataRow})` };
    totalRow.getCell(7).value = { formula: `SUM(G3:G${lastDataRow})` };
    totalRow.getCell(8).value = { formula: `SUM(H3:H${lastDataRow})` };
    totalRow.getCell(9).value = { formula: `SUM(I3:I${lastDataRow})` };
  } else {
    totalRow.getCell(6).value = 0;
    totalRow.getCell(7).value = 0;
    totalRow.getCell(8).value = 0;
    totalRow.getCell(9).value = 0;
  }

  totalRow.getCell(6).numFmt = '#,##0';
  totalRow.getCell(7).numFmt = '#,##0';
  totalRow.getCell(8).numFmt = '$#,##0.00 "MXN"';
  totalRow.getCell(9).numFmt = '$#,##0.00 "MXN"';

  for (let c = 1; c <= 11; c++) {
    const cell = totalRow.getCell(c);
    cell.font = { bold: true };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
    cell.border = {
      top: { style: 'medium', color: { argb: 'FF64748B' } },
      bottom: { style: 'double', color: { argb: 'FF0F172A' } },
    };
  }

  wsResumen.columns = [
    { width: 18 },
    { width: 34 },
    { width: 26 },
    { width: 18 },
    { width: 18 },
    { width: 16 },
    { width: 16 },
    { width: 20 },
    { width: 20 },
    { width: 14 },
    { width: 14 },
  ];

  // =========================================================================
  // PESTAÑAS INDIVIDUALES POR PRODUCTO
  // =========================================================================
  const usedNames = new Set<string>(['resumen general', 'historial ventas']);

  for (const prod of sortedProducts) {
    const sheetName = sanitizeExcelSheetName(prod.nombre, usedNames);
    const wsProd = workbook.addWorksheet(sheetName);

    wsProd.mergeCells('A1:D1');
    const pTitle = wsProd.getCell('A1');
    pTitle.value = 'FICHA DE PRODUCTO E HISTORIAL DE VENTAS (MXN)';
    pTitle.font = { bold: true, size: 12, color: { argb: 'FFFFFFFF' } };
    pTitle.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F6CBD' } };
    wsProd.getRow(1).height = 24;

    const metaRows: [string, string | number][] = [
      ['Nombre del producto:', prod.nombre],
      ['Código de barras:', prod.codigoBarras],
      ['Cantidad disponible actual:', prod.stockActual],
      ['Total de unidades vendidas:', prod.vendidosTotales],
    ];

    metaRows.forEach(([label, val], idx) => {
      const r = wsProd.getRow(idx + 2);
      r.getCell(1).value = label;
      r.getCell(1).font = { bold: true };
      r.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
      r.getCell(2).value = val;
    });

    const histHeaderRowIdx = 7;
    const histHeader = wsProd.getRow(histHeaderRowIdx);
    ['Fecha / Hora', 'Cantidad Vendida', 'Precio Unitario (MXN)', 'Subtotal (MXN)', 'Método de Pago'].forEach((h, idx) => {
      const cell = histHeader.getCell(idx + 1);
      cell.value = h;
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
      cell.alignment = { horizontal: idx >= 1 && idx <= 3 ? 'right' : 'left' };
    });

    const prodMovs = movimientos
      .filter((m) => m.productoId === prod.id)
      .sort((a, b) => new Date(a.fechaHora).getTime() - new Date(b.fechaHora).getTime());

    let mRow = histHeaderRowIdx + 1;
    if (prodMovs.length === 0) {
      wsProd.mergeCells(mRow, 1, mRow, 5);
      const emptyCell = wsProd.getCell(mRow, 1);
      emptyCell.value = 'Sin ventas registradas aún';
      emptyCell.font = { italic: true, color: { argb: 'FF64748B' } };
    } else {
      for (const mov of prodMovs) {
        const row = wsProd.getRow(mRow);
        row.getCell(1).value = new Date(mov.fechaHora).toLocaleString('es-MX');
        row.getCell(2).value = mov.cantidadVendida;
        row.getCell(3).value = mov.precioUnitario;
        row.getCell(4).value = { formula: `B${mRow}*C${mRow}` };
        row.getCell(5).value = mov.metodoPago || 'Efectivo';

        row.getCell(2).numFmt = '#,##0';
        row.getCell(3).numFmt = '$#,##0.00 "MXN"';
        row.getCell(4).numFmt = '$#,##0.00 "MXN"';
        mRow++;
      }

      const lastMovRow = mRow - 1;
      const totRow = wsProd.getRow(mRow);
      totRow.getCell(1).value = 'TOTAL';
      totRow.getCell(2).value = { formula: `SUM(B${histHeaderRowIdx + 1}:B${lastMovRow})` };
      totRow.getCell(4).value = { formula: `SUM(D${histHeaderRowIdx + 1}:D${lastMovRow})` };
      totRow.getCell(2).numFmt = '#,##0';
      totRow.getCell(4).numFmt = '$#,##0.00 "MXN"';

      for (let c = 1; c <= 5; c++) {
        totRow.getCell(c).font = { bold: true };
        totRow.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
      }
    }

    wsProd.columns = [
      { width: 26 },
      { width: 28 },
      { width: 18 },
      { width: 18 },
      { width: 16 },
    ];
  }

  // =========================================================================
  // PESTAÑA DE RESPALDO COMPLETO DE MOVIMIENTOS ("Historial Ventas")
  // =========================================================================
  const wsMovs = workbook.addWorksheet('Historial Ventas');
  const prodById = new Map(productos.map((p) => [p.id, p]));

  const movHeaders = [
    'ID Movimiento',
    'Código Producto',
    'Nombre Producto',
    'Cantidad Vendida',
    'Precio Unitario (MXN)',
    'Ganancia (MXN)',
    'Fecha ISO',
    'Método de Pago',
    'Folio Venta',
    'Recibido (MXN)',
    'Cambio (MXN)',
  ];
  const movHeaderRow = wsMovs.getRow(1);
  movHeaders.forEach((h, idx) => {
    const cell = movHeaderRow.getCell(idx + 1);
    cell.value = h;
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
  });

  const sortedMovs = [...movimientos].sort(
    (a, b) => new Date(a.fechaHora).getTime() - new Date(b.fechaHora).getTime()
  );
  sortedMovs.forEach((m, idx) => {
    const prod = prodById.get(m.productoId);
    const subtotal = m.cantidadVendida * m.precioUnitario;
    const r = wsMovs.getRow(idx + 2);
    r.values = [
      m.id,
      prod?.codigoBarras ?? '',
      prod?.nombre ?? `Producto #${m.productoId}`,
      m.cantidadVendida,
      m.precioUnitario,
      m.ganancia,
      m.fechaHora,
      m.metodoPago || 'Efectivo',
      m.folioVenta ?? `V-${String(m.id).padStart(3, '0')}`,
      m.montoRecibido ?? subtotal,
      m.cambioEntregado ?? 0,
    ];
    r.getCell(2).numFmt = '@';
    r.getCell(5).numFmt = '$#,##0.00 "MXN"';
    r.getCell(6).numFmt = '$#,##0.00 "MXN"';
    r.getCell(10).numFmt = '$#,##0.00 "MXN"';
    r.getCell(11).numFmt = '$#,##0.00 "MXN"';
  });
  wsMovs.columns = [
    { width: 14 },
    { width: 18 },
    { width: 32 },
    { width: 16 },
    { width: 20 },
    { width: 18 },
    { width: 28 },
    { width: 16 },
    { width: 14 },
    { width: 18 },
    { width: 16 },
  ];

  return workbook;
}

export async function exportInventoryToExcel(
  productos: Producto[],
  movimientos: MovimientoVenta[]
): Promise<void> {
  const workbook = await buildInventoryWorkbook(productos, movimientos);
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  anchor.download = `StockPro_Respaldo_Excel_${stamp}.xlsx`;
  anchor.click();
  URL.revokeObjectURL(url);
}

// =========================================================================
// IMPORTADOR DE EXCEL (.xlsx) PARA SINCRONIZAR CAMBIOS EN LA BASE DE DATOS
// =========================================================================

function normalizeText(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function extractCellText(cell: ExcelJS.Cell): string {
  const val = cell.value;
  if (val === null || val === undefined) return '';
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'number' || typeof val === 'boolean') return String(val).trim();
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'object') {
    if ('result' in val && val.result !== undefined && val.result !== null) {
      return String(val.result).trim();
    }
    if ('richText' in val && Array.isArray(val.richText)) {
      return val.richText.map((part) => part.text).join('').trim();
    }
    if ('text' in val && typeof val.text === 'string') {
      return val.text.trim();
    }
  }
  return (cell.text ?? '').trim();
}

function extractCellNumber(cell: ExcelJS.Cell): number | null {
  const val = cell.value;
  if (val === null || val === undefined) return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;

  let rawStr = '';
  if (typeof val === 'object' && 'result' in val) {
    if (typeof val.result === 'number') return Number.isFinite(val.result) ? val.result : null;
    rawStr = String(val.result ?? '');
  } else {
    rawStr = extractCellText(cell);
  }

  const cleaned = rawStr.replace(/[^\d.,-]/g, '').replace(/,/g, '');
  if (!cleaned) return null;
  const num = Number.parseFloat(cleaned);
  return Number.isFinite(num) ? num : null;
}

function generateInternalBarcodeFromSeed(seedNum: number): string {
  const body = `200${String(seedNum).padStart(9, '0')}`;
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const d = Number(body[i]);
    sum += i % 2 === 0 ? d : d * 3;
  }
  const check = (10 - (sum % 10)) % 10;
  return `${body}${check}`;
}

export async function importInventoryFromExcel(
  file: File,
  currentProductos: Producto[],
  currentMovimientos: MovimientoVenta[]
): Promise<ExcelImportResult> {
  const buffer = await file.arrayBuffer();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);

  const wsResumen =
    workbook.getWorksheet('Resumen General') ??
    workbook.worksheets.find((ws) => normalizeText(ws.name).includes('resumen')) ??
    workbook.worksheets[0];

  if (!wsResumen) {
    throw new Error('El archivo Excel no contiene hojas válidas.');
  }

  // Detectar fila de encabezados buscando "código" o "nombre"
  let headerRowIdx = -1;
  const colMap: Record<string, number> = {};

  for (let r = 1; r <= Math.min(10, wsResumen.rowCount); r++) {
    const row = wsResumen.getRow(r);
    const detected: Record<string, number> = {};
    row.eachCell((cell, colNumber) => {
      const text = normalizeText(extractCellText(cell));
      if (!text) return;
      if (text.includes('codigo')) detected.codigo = colNumber;
      else if (text === 'nombre' || text.includes('nombre del producto') || text === 'producto')
        detected.nombre = colNumber;
      else if (text.includes('categoria')) detected.categoria = colNumber;
      else if (text.includes('costo')) detected.costo = colNumber;
      else if (text.includes('venta') && !text.includes('total')) detected.venta = colNumber;
      else if (text.includes('stock minimo') || text.includes('minimo')) detected.stockMinimo = colNumber;
      else if (text.includes('stock maximo') || text.includes('maximo')) detected.stockMaximo = colNumber;
      else if (text.includes('stock') || text.includes('disponible')) detected.stock = colNumber;
      else if (text.includes('vendida') || text.includes('vendidos')) detected.vendidos = colNumber;
    });

    if (detected.nombre || detected.codigo) {
      headerRowIdx = r;
      Object.assign(colMap, detected);
      break;
    }
  }

  if (headerRowIdx === -1) {
    throw new Error(
      'No se reconocieron las columnas de inventario (Código, Nombre, Precio Venta, Stock Disponible) en el archivo Excel.'
    );
  }

  const colCodigo = colMap.codigo ?? 1;
  const colNombre = colMap.nombre ?? 2;
  const colCategoria = colMap.categoria ?? 3;
  const colCosto = colMap.costo ?? 4;
  const colVenta = colMap.venta ?? 5;
  const colStock = colMap.stock ?? 6;
  const colVendidos = colMap.vendidos ?? 7;
  const colStockMin = colMap.stockMinimo ?? 10;
  const colStockMax = colMap.stockMaximo ?? 11;

  const nextProductos = currentProductos.map((p) => ({ ...p }));
  let nextId = nextProductos.reduce((max, p) => Math.max(max, p.id), 0) + 1;

  let actualizados = 0;
  let agregados = 0;

  for (let r = headerRowIdx + 1; r <= wsResumen.rowCount; r++) {
    const row = wsResumen.getRow(r);
    const rawCodigo = extractCellText(row.getCell(colCodigo));
    const rawNombre = extractCellText(row.getCell(colNombre));

    const normFirst = normalizeText(rawCodigo);
    const normName = normalizeText(rawNombre);

    if (normFirst === 'totales' || normName === 'totales') break;
    if (!rawCodigo && !rawNombre) continue;
    if (!rawNombre) continue;

    const cleanCodigo =
      rawCodigo || generateInternalBarcodeFromSeed(Date.now() % 100000000 + nextId);
    const rawCategoria = extractCellText(row.getCell(colCategoria)) || 'General';
    const precioCosto = extractCellNumber(row.getCell(colCosto));
    const precioVenta = extractCellNumber(row.getCell(colVenta));
    const stockActual = extractCellNumber(row.getCell(colStock));
    const vendidosTotales = extractCellNumber(row.getCell(colVendidos));
    const stockMinimo = extractCellNumber(row.getCell(colStockMin));
    const stockMaximo = extractCellNumber(row.getCell(colStockMax));

    const existing = nextProductos.find(
      (p) => normalizeText(p.codigoBarras) === normalizeText(cleanCodigo)
    );

    if (existing) {
      existing.nombre = rawNombre;
      if (rawCategoria) existing.categoria = rawCategoria;
      if (precioCosto !== null && precioCosto >= 0) existing.precioCosto = precioCosto;
      if (precioVenta !== null && precioVenta >= 0) existing.precioVenta = precioVenta;
      if (stockActual !== null && stockActual >= 0)
        existing.stockActual = Math.round(stockActual);
      if (vendidosTotales !== null && vendidosTotales >= 0)
        existing.vendidosTotales = Math.round(vendidosTotales);
      if (stockMinimo !== null && stockMinimo >= 0)
        existing.stockMinimo = Math.round(stockMinimo);
      if (stockMaximo !== null && stockMaximo >= 0)
        existing.stockMaximo = Math.max(existing.stockMinimo, Math.round(stockMaximo));
      actualizados++;
    } else {
      const minVal = stockMinimo !== null && stockMinimo >= 0 ? Math.round(stockMinimo) : 5;
      const maxVal =
        stockMaximo !== null && stockMaximo >= 0
          ? Math.max(minVal, Math.round(stockMaximo))
          : Math.max(minVal, 50);
      const nuevo: Producto = {
        id: nextId++,
        codigoBarras: cleanCodigo,
        nombre: rawNombre,
        categoria: rawCategoria,
        precioCosto: precioCosto !== null && precioCosto >= 0 ? precioCosto : 0,
        precioVenta: precioVenta !== null && precioVenta >= 0 ? precioVenta : 0,
        stockActual: stockActual !== null && stockActual >= 0 ? Math.round(stockActual) : 0,
        stockMinimo: minVal,
        stockMaximo: maxVal,
        vendidosTotales:
          vendidosTotales !== null && vendidosTotales >= 0 ? Math.round(vendidosTotales) : 0,
        rutaFoto: null,
      };
      nextProductos.push(nuevo);
      agregados++;
    }
  }

  if (actualizados === 0 && agregados === 0) {
    throw new Error('No se encontraron filas de productos válidas para importar en el Excel.');
  }

  // Sincronizar nuevos movimientos si existe la pestaña "Historial Ventas"
  const nextMovimientos = [...currentMovimientos];
  let movimientosImportados = 0;
  const wsMovs = workbook.getWorksheet('Historial Ventas');

  if (wsMovs && wsMovs.rowCount >= 2) {
    let nextMovId = nextMovimientos.reduce((max, m) => Math.max(max, m.id), 0) + 1;
    const prodByCode = new Map(
      nextProductos.map((p) => [normalizeText(p.codigoBarras), p])
    );

    for (let r = 2; r <= wsMovs.rowCount; r++) {
      const row = wsMovs.getRow(r);
      const codigo = normalizeText(extractCellText(row.getCell(2)));
      const cantidad = extractCellNumber(row.getCell(4));
      const precioUnit = extractCellNumber(row.getCell(5));
      const ganancia = extractCellNumber(row.getCell(6));
      const fechaIsoRaw = extractCellText(row.getCell(7));
      const metodoRaw = normalizeText(extractCellText(row.getCell(8)));
      const folioRaw = extractCellText(row.getCell(9));
      const recibidoNum = extractCellNumber(row.getCell(10));
      const cambioNum = extractCellNumber(row.getCell(11));

      if (!codigo || cantidad === null || cantidad <= 0 || precioUnit === null) continue;
      const prod = prodByCode.get(codigo);
      if (!prod) continue;

      const fechaDate = fechaIsoRaw ? new Date(fechaIsoRaw) : new Date();
      const fechaIso = Number.isNaN(fechaDate.getTime())
        ? new Date().toISOString()
        : fechaDate.toISOString();

      const yaExiste = nextMovimientos.some(
        (m) =>
          m.productoId === prod.id &&
          m.cantidadVendida === Math.round(cantidad) &&
          Math.abs(new Date(m.fechaHora).getTime() - new Date(fechaIso).getTime()) < 2000
      );

      if (!yaExiste) {
        const metodoPago = metodoRaw.includes('tarjeta')
          ? 'Tarjeta'
          : metodoRaw.includes('transferencia')
            ? 'Transferencia'
            : metodoRaw.includes('mixto')
              ? 'Pago Mixto'
              : 'Efectivo';
        const movId = nextMovId++;
        nextMovimientos.push({
          id: movId,
          productoId: prod.id,
          cantidadVendida: Math.round(cantidad),
          precioUnitario: precioUnit,
          ganancia: ganancia ?? (precioUnit - prod.precioCosto) * Math.round(cantidad),
          fechaHora: fechaIso,
          metodoPago,
          folioVenta: folioRaw || `V-${String(movId).padStart(3, '0')}`,
          montoRecibido: recibidoNum ?? precioUnit * Math.round(cantidad),
          cambioEntregado: cambioNum ?? 0,
        });
        movimientosImportados++;
      }
    }
  }

  return {
    productos: nextProductos,
    movimientos: nextMovimientos,
    actualizados,
    agregados,
    movimientosImportados,
  };
}
