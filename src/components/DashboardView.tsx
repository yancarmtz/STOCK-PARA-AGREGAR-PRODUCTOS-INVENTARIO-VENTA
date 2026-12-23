import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Search } from 'lucide-react';
import { MovimientoVenta, Producto } from '../types/inventory';
import { GRUPOS_CATEGORIAS, TODAS_LAS_CATEGORIAS } from '../data/categories';
import { ProductThumbnail } from './ProductThumbnail';
import { HelpTooltip } from './HelpTooltip';

interface DashboardViewProps {
  productos: Producto[];
  movimientos: MovimientoVenta[];
  onGoToInventory: () => void;
  onSelectProducto: (prod: Producto) => void;
}

export function DashboardView({
  productos,
  onGoToInventory,
  onSelectProducto,
}: DashboardViewProps) {
  const [busqueda, setBusqueda] = useState('');
  const [categoriaSeleccionada, setCategoriaSeleccionada] = useState('Todas');
  const [soloStockBajo, setSoloStockBajo] = useState(false);
  const [markedProductId, setMarkedProductId] = useState<number | null>(null);
  const selectTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (selectTimerRef.current !== null) {
        window.clearTimeout(selectTimerRef.current);
      }
    };
  }, []);

  const handleRowClick = (prod: Producto) => {
    if (selectTimerRef.current !== null) {
      window.clearTimeout(selectTimerRef.current);
    }
    setMarkedProductId(prod.id);
    selectTimerRef.current = window.setTimeout(() => {
      selectTimerRef.current = null;
      setMarkedProductId(null);
      onSelectProducto(prod);
    }, 220);
  };

  const bajoStockCount = useMemo(
    () => productos.filter((p) => p.stockActual <= p.stockMinimo).length,
    [productos]
  );

  const categoriasPersonalizadas = useMemo(() => {
    return Array.from(
      new Set(
        productos
          .map((p) => p.categoria)
          .filter((c) => c && !TODAS_LAS_CATEGORIAS.includes(c))
      )
    ).sort();
  }, [productos]);

  const productosFiltrados = useMemo(() => {
    return productos
      .filter((p) => {
        const q = busqueda.trim().toLowerCase();
        const matchQuery =
          !q ||
          p.nombre.toLowerCase().includes(q) ||
          p.codigoBarras.toLowerCase().includes(q);
        const matchCat = categoriaSeleccionada === 'Todas' || p.categoria === categoriaSeleccionada;
        const matchLow = !soloStockBajo || p.stockActual <= p.stockMinimo;
        return matchQuery && matchCat && matchLow;
      })
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es-MX', { sensitivity: 'base', numeric: true }));
  }, [productos, busqueda, categoriaSeleccionada, soloStockBajo]);

  const formatMoney = (val: number) =>
    `${val.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} MXN`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
              Panel de Inventario Actual
            </h1>
            <HelpTooltip
              title="Inicio"
              description="Te da una vista rápida de todos tus productos en existencia, su valor y cuáles están por agotarse o debajo de tu límite mínimo."
              example="Al abrir tu tienda en la mañana entras aquí para ver qué productos ya tienen pocas piezas y pedirlos antes de quedarte sin venta."
            />
          </div>
          <p className="text-sm text-slate-500 mt-1">
            Consulta rápida de inventario actual ({productos.length} productos), buscador por código de barras y alertas de stock mínimo.
          </p>
        </div>
        {bajoStockCount > 0 && (
          <div className="flex items-center gap-2 text-xs font-medium text-red-700 bg-red-50 border border-red-200 px-3 py-2 rounded-md">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              {bajoStockCount} {bajoStockCount === 1 ? 'producto' : 'productos'} con stock mínimo alcanzado
            </span>
          </div>
        )}
      </div>

      {/* Buscador instantáneo y filtro por categoría */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2.5">
        <div>
          <p className="text-xs font-semibold text-slate-800">
            Buscador de Inventario (por Nombre o Código de Barras)
          </p>
          <p className="text-[11px] text-slate-500">
            Filtra la tabla de inventario escribiendo el nombre del producto o su código de barras, o selecciona una categoría.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[240px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              placeholder="Buscar instantáneamente por nombre o código de barras..."
              className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0F6CBD]"
            />
          </div>

          <select
            value={categoriaSeleccionada}
            onChange={(e) => setCategoriaSeleccionada(e.target.value)}
            className="px-3 py-2 text-sm bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0F6CBD] max-w-xs"
          >
            <option value="Todas">Todas las categorías ({TODAS_LAS_CATEGORIAS.length})</option>
            {GRUPOS_CATEGORIAS.map((grp) => (
              <optgroup key={grp.grupo} label={grp.grupo}>
                {grp.items.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </optgroup>
            ))}
            {categoriasPersonalizadas.length > 0 && (
              <optgroup label="Personalizadas">
                {categoriasPersonalizadas.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </optgroup>
            )}
          </select>

          <button
            type="button"
            onClick={() => setSoloStockBajo((prev) => !prev)}
            className={`px-3 py-2 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
              soloStockBajo
                ? 'bg-red-600 text-white border-red-600'
                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
            }`}
          >
            Solo stock bajo
          </button>
        </div>
      </div>

      {/* DataGrid de Inventario */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {productosFiltrados.length === 0 ? (
          <div className="p-12 text-center">
            <p className="text-sm font-medium text-slate-900">No se encontraron productos</p>
            <p className="text-xs text-slate-500 mt-1">
              Ajusta tu filtro de búsqueda o registra un nuevo producto en el inventario.
            </p>
            <button
              type="button"
              onClick={onGoToInventory}
              className="mt-4 px-4 py-2 text-xs font-medium text-white bg-[#0F6CBD] rounded-md hover:bg-[#0c5aa1]"
            >
              Registrar Producto
            </button>
          </div>
        ) : (
          <div>
            <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50/80 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-slate-700 tabular-nums">
                Mostrando {productosFiltrados.length} de {productos.length} productos
              </span>
              <div className="flex items-center gap-4">
                <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700">
                  <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500 inline-block" />
                  En existencia
                </span>
                <span className="inline-flex items-center gap-1.5 font-medium text-red-700">
                  <span className="w-2.5 h-2.5 rounded-xs bg-red-500 inline-block" />
                  Stock bajo o agotado
                </span>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-4 w-16">Foto</th>
                    <th className="py-3 px-4">Código de barras</th>
                    <th className="py-3 px-4">Nombre</th>
                    <th className="py-3 px-4 text-right">Precio venta (MXN)</th>
                    <th className="py-3 px-4 text-right">Disponible</th>
                    <th className="py-3 px-4">Límites (Mín / Máx)</th>
                    <th className="py-3 px-4 text-right">Vendidos</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {productosFiltrados.map((prod) => {
                    const isLow = prod.stockActual <= prod.stockMinimo;
                    const isOut = prod.stockActual <= 0;
                    const isOverMax = prod.stockMaximo > 0 && prod.stockActual > prod.stockMaximo;
                    const isMarked = markedProductId === prod.id;
                    return (
                      <tr
                        key={prod.id}
                        onClick={() => handleRowClick(prod)}
                        className={
                          isMarked
                            ? 'cursor-pointer bg-blue-50 text-slate-900 ring-3 ring-inset ring-[#0F6CBD] transition-all'
                            : isLow
                              ? 'cursor-pointer bg-red-50/90 text-red-950 hover:bg-red-100/80 border-l-4 border-l-red-500 transition-colors'
                              : 'cursor-pointer bg-emerald-50/55 text-slate-900 hover:bg-emerald-100/60 border-l-4 border-l-emerald-500 transition-colors'
                        }
                      >
                        <td className="py-2.5 px-4">
                          <ProductThumbnail src={prod.rutaFoto} alt={prod.nombre} size="sm" />
                        </td>
                        <td className="py-2.5 px-4 font-mono text-xs text-slate-700">
                          {prod.codigoBarras}
                        </td>
                        <td className="py-2.5 px-4">
                          <div className="font-medium text-slate-900">{prod.nombre}</div>
                          <div className="text-xs text-slate-600 mt-0.5 flex flex-wrap items-center gap-1.5">
                            <span>{prod.categoria}</span>
                            <span aria-hidden="true">·</span>
                            {isLow ? (
                              <span className="inline-flex items-center gap-1 font-semibold text-red-700">
                                <AlertTriangle className="w-3 h-3" />
                                {isOut
                                  ? 'Sin existencia'
                                  : `Stock bajo (mín. ${prod.stockMinimo})`}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                                <CheckCircle2 className="w-3 h-3" />
                                En existencia
                              </span>
                            )}
                            {isOverMax && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-amber-700 font-semibold">
                                  Excede máx. ({prod.stockMaximo})
                                </span>
                              </>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-4 text-right font-medium tabular-nums">
                          ${formatMoney(prod.precioVenta)}
                        </td>
                        <td
                          className={`py-2.5 px-4 text-right font-bold tabular-nums ${
                            isLow ? 'text-red-700' : 'text-emerald-700'
                          }`}
                        >
                          {prod.stockActual}
                        </td>
                        <td className="py-2.5 px-4">
                          <span className="text-xs tabular-nums text-slate-700 font-medium whitespace-nowrap">
                            Mín: {prod.stockMinimo} · Máx: {prod.stockMaximo}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right tabular-nums text-slate-600">
                          {prod.vendidosTotales}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
