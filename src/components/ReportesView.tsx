import { useMemo, useState } from 'react';
import { Download, FileSpreadsheet, Loader2, Upload } from 'lucide-react';
import { MovimientoVenta, Producto } from '../types/inventory';
import { HelpTooltip } from './HelpTooltip';
import {
  ExcelImportResult,
  exportInventoryToExcel,
  importInventoryFromExcel,
  sanitizeExcelSheetName,
} from '../utils/excelExport';

interface ReportesViewProps {
  productos: Producto[];
  movimientos: MovimientoVenta[];
  onImportExcel: (result: ExcelImportResult) => void;
}

export function ReportesView({ productos, movimientos, onImportExcel }: ReportesViewProps) {
  const [selectedTab, setSelectedTab] = useState<'resumen' | number>('resumen');
  const [exportando, setExportando] = useState(false);
  const [importando, setImportando] = useState(false);
  const [mensaje, setMensaje] = useState<{ text: string; isError: boolean } | null>(null);

  const resumenRows = useMemo(() => {
    const sorted = [...productos].sort((a, b) =>
      a.nombre.localeCompare(b.nombre, 'es-MX', { sensitivity: 'base', numeric: true })
    );
    const used = new Set<string>(['resumen general', 'historial ventas']);
    return sorted.map((p) => {
      const movs = movimientos
        .filter((m) => m.productoId === p.id)
        .sort((a, b) => new Date(a.fechaHora).getTime() - new Date(b.fechaHora).getTime());
      const ingresos = movs.reduce((acc, m) => acc + m.cantidadVendida * m.precioUnitario, 0);
      const ganancia = movs.reduce((acc, m) => acc + m.ganancia, 0);
      const sheetName = sanitizeExcelSheetName(p.nombre, used);
      return { producto: p, movs, ingresos, ganancia, sheetName };
    });
  }, [productos, movimientos]);

  const totales = useMemo(() => {
    return resumenRows.reduce(
      (acc, r) => ({
        stock: acc.stock + r.producto.stockActual,
        vendidos: acc.vendidos + r.producto.vendidosTotales,
        ingresos: acc.ingresos + r.ingresos,
        ganancia: acc.ganancia + r.ganancia,
      }),
      { stock: 0, vendidos: 0, ingresos: 0, ganancia: 0 }
    );
  }, [resumenRows]);

  const handleExportExcel = async () => {
    setExportando(true);
    setMensaje({
      text: 'Generando respaldo en Excel (.xlsx) editable con Resumen General y pestañas por producto...',
      isError: false,
    });
    try {
      await exportInventoryToExcel(productos, movimientos);
      setMensaje({
        text: 'Respaldo Excel (.xlsx) descargado. Puedes editar precios, existencias o agregar productos y volverlo a subir.',
        isError: false,
      });
    } catch (err) {
      setMensaje({
        text: err instanceof Error ? err.message : 'Error al generar el Excel.',
        isError: true,
      });
    } finally {
      setExportando(false);
    }
  };

  const handleUploadExcel = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportando(true);
    try {
      const result = await importInventoryFromExcel(file, productos, movimientos);
      onImportExcel(result);
      setMensaje({
        text: `Base de datos actualizada desde Excel: ${result.actualizados} producto(s) actualizados, ${result.agregados} nuevo(s) agregados. Al volver a descargar Excel ya incluirá todos estos cambios.`,
        isError: false,
      });
    } catch (err) {
      setMensaje({
        text: err instanceof Error ? err.message : 'No se pudo leer el archivo Excel (.xlsx).',
        isError: true,
      });
    } finally {
      setImportando(false);
      e.target.value = '';
    }
  };

  const selectedProductEntry =
    typeof selectedTab === 'number'
      ? resumenRows.find((r) => r.producto.id === selectedTab)
      : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
              Respaldo y Sincronización en Excel (.xlsx)
            </h1>
            <HelpTooltip
              title="Reportes y Excel"
              description="Descarga todo tu inventario y ventas a un archivo de Excel (.xlsx) para revisarlo, imprimirlo o editar precios y límites mínimo/máximo en lote, y luego volverlo a subir."
              example="Exportas tu catálogo a Excel, cambias 20 precios en minutos, guardas el archivo y lo importas para actualizar tu sistema de una sola vez."
            />
          </div>
          <p className="text-sm text-slate-500 mt-1">
            Descarga tu inventario en Excel, edítalo si lo necesitas y súbelo para actualizar la base de datos automáticamente.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <label className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer whitespace-nowrap shrink-0">
            {importando ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Upload className="w-3.5 h-3.5 text-[#0F6CBD]" />
            )}
            Subir Excel Modificado (.xlsx)
            <input
              type="file"
              accept=".xlsx"
              onChange={handleUploadExcel}
              disabled={importando}
              className="hidden"
            />
          </label>

          <button
            type="button"
            onClick={handleExportExcel}
            disabled={exportando}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0F6CBD] hover:bg-[#0c5aa1] rounded-md whitespace-nowrap shrink-0"
          >
            {exportando ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <FileSpreadsheet className="w-4 h-4" />
            )}
            Descargar Respaldo Excel (.xlsx)
          </button>
        </div>
      </div>

      {mensaje && (
        <div
          className={`px-4 py-2.5 text-xs font-medium rounded-md border flex items-center gap-2 ${
            mensaje.isError
              ? 'text-red-800 bg-red-50 border-red-200'
              : 'text-[#0F6CBD] bg-blue-50 border-blue-200'
          }`}
        >
          <Download className="w-4 h-4 shrink-0" />
          <span>{mensaje.text}</span>
        </div>
      )}

      {/* Selector de pestañas del libro Excel */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center gap-1.5 overflow-x-auto">
          <button
            type="button"
            onClick={() => setSelectedTab('resumen')}
            className={`px-3 py-1.5 text-xs font-semibold rounded border transition-colors whitespace-nowrap shrink-0 ${
              selectedTab === 'resumen'
                ? 'bg-[#0F6CBD] text-white border-[#0F6CBD]'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
            }`}
          >
            Resumen General
          </button>
          {resumenRows.map((row) => (
            <button
              key={row.producto.id}
              type="button"
              onClick={() => setSelectedTab(row.producto.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded border transition-colors whitespace-nowrap shrink-0 ${
                selectedTab === row.producto.id
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
              }`}
              title={`Pestaña Excel: "${row.sheetName}"`}
            >
              {row.sheetName}
            </button>
          ))}
        </div>

        {selectedTab === 'resumen' || !selectedProductEntry ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-900 text-white text-xs font-semibold">
                  <th className="py-3 px-4">Código</th>
                  <th className="py-3 px-4">Nombre</th>
                  <th className="py-3 px-4">Categoría</th>
                  <th className="py-3 px-4 text-right">Costo (MXN)</th>
                  <th className="py-3 px-4 text-right">Venta (MXN)</th>
                  <th className="py-3 px-4 text-right">Stock Disp.</th>
                  <th className="py-3 px-4 text-right">Mín / Máx</th>
                  <th className="py-3 px-4 text-right">Cant. Vendida</th>
                  <th className="py-3 px-4 text-right">Ingresos (MXN)</th>
                  <th className="py-3 px-4 text-right">Ganancia (MXN)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {resumenRows.map(({ producto, ingresos, ganancia }) => (
                  <tr
                    key={producto.id}
                    className={
                      producto.stockActual <= producto.stockMinimo
                        ? 'bg-red-50/90'
                        : 'bg-emerald-50/40 hover:bg-emerald-50/70'
                    }
                  >
                    <td className="py-2.5 px-4 font-mono text-xs text-slate-600">
                      {producto.codigoBarras}
                    </td>
                    <td className="py-2.5 px-4 font-medium text-slate-900">{producto.nombre}</td>
                    <td className="py-2.5 px-4 text-slate-600 text-xs">{producto.categoria}</td>
                    <td className="py-2.5 px-4 text-right tabular-nums">
                      ${producto.precioCosto.toFixed(2)}
                    </td>
                    <td className="py-2.5 px-4 text-right tabular-nums">
                      ${producto.precioVenta.toFixed(2)}
                    </td>
                    <td
                      className={`py-2.5 px-4 text-right tabular-nums font-bold ${
                        producto.stockActual <= producto.stockMinimo
                          ? 'text-red-700'
                          : 'text-emerald-700'
                      }`}
                    >
                      {producto.stockActual}
                    </td>
                    <td className="py-2.5 px-4 text-right tabular-nums text-xs text-slate-600">
                      {producto.stockMinimo} / {producto.stockMaximo}
                    </td>
                    <td className="py-2.5 px-4 text-right tabular-nums">
                      {producto.vendidosTotales}
                    </td>
                    <td className="py-2.5 px-4 text-right tabular-nums font-medium">
                      ${ingresos.toFixed(2)}
                    </td>
                    <td className="py-2.5 px-4 text-right tabular-nums font-bold text-emerald-700">
                      ${ganancia.toFixed(2)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-slate-100 border-t-2 border-slate-300 text-sm font-bold text-slate-900">
                  <td colSpan={5} className="py-3 px-4 text-right">
                    TOTALES MXN (Fórmulas SUM en .xlsx):
                  </td>
                  <td className="py-3 px-4 text-right tabular-nums">{totales.stock}</td>
                  <td className="py-3 px-4"></td>
                  <td className="py-3 px-4 text-right tabular-nums">{totales.vendidos}</td>
                  <td className="py-3 px-4 text-right tabular-nums">
                    ${totales.ingresos.toFixed(2)}
                  </td>
                  <td className="py-3 px-4 text-right tabular-nums text-emerald-700">
                    ${totales.ganancia.toFixed(2)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        ) : (
          <div className="p-6 space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 pb-5 border-b border-slate-200">
              <div>
                <p className="text-xs text-slate-500">Nombre del producto</p>
                <p className="text-sm font-semibold text-slate-900 mt-0.5">
                  {selectedProductEntry.producto.nombre}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Código de barras</p>
                <p className="text-sm font-mono font-medium text-slate-900 mt-0.5">
                  {selectedProductEntry.producto.codigoBarras}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Cantidad disponible actual</p>
                <p className="text-sm font-bold tabular-nums text-slate-900 mt-0.5">
                  {selectedProductEntry.producto.stockActual}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Total de unidades vendidas</p>
                <p className="text-sm font-bold tabular-nums text-[#0F6CBD] mt-0.5">
                  {selectedProductEntry.producto.vendidosTotales}
                </p>
              </div>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-md">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-900 text-white text-xs font-semibold">
                    <th className="py-2.5 px-4">Fecha / Hora</th>
                    <th className="py-2.5 px-4">Método de pago</th>
                    <th className="py-2.5 px-4 text-right">Cantidad vendida</th>
                    <th className="py-2.5 px-4 text-right">Precio unitario (MXN)</th>
                    <th className="py-2.5 px-4 text-right">Subtotal (MXN)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {selectedProductEntry.movs.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-xs text-slate-500">
                        Sin ventas registradas aún para este producto.
                      </td>
                    </tr>
                  ) : (
                    selectedProductEntry.movs.map((m) => {
                      const metodo = m.metodoPago || 'Efectivo';
                      return (
                      <tr key={m.id}>
                        <td className="py-2.5 px-4 text-slate-700 tabular-nums">
                          {new Date(m.fechaHora).toLocaleString('es-MX')}
                        </td>
                        <td className="py-2.5 px-4">
                          <span
                            className={`inline-block px-2 py-0.5 text-[11px] font-bold rounded ${
                              metodo === 'Tarjeta'
                                ? 'bg-blue-50 text-[#0F6CBD] border border-blue-200'
                                : metodo === 'Transferencia'
                                  ? 'bg-violet-50 text-violet-800 border border-violet-200'
                                  : metodo === 'Pago Mixto'
                                    ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                    : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                            }`}
                          >
                            {metodo}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right tabular-nums">
                          {m.cantidadVendida}
                        </td>
                        <td className="py-2.5 px-4 text-right tabular-nums">
                          ${m.precioUnitario.toFixed(2)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-semibold tabular-nums">
                          ${(m.cantidadVendida * m.precioUnitario).toFixed(2)}
                        </td>
                      </tr>
                    );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
