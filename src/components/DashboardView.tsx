import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Search } from 'lucide-react';
import { MovimientoVenta, Producto } from '../types/inventory';
import { GRUPOS_CATEGORIAS, TODAS_LAS_CATEGORIAS } from '../data/categories';
import { ProductThumbnail } from './ProductThumbnail';

interface DashboardViewProps {
  productos: Producto[];
  movimientos: MovimientoVenta[];
  onGoToInventory: () => void;
  onSelectProducto: (prod: Producto) => void;
}

type DashboardTab = 'inventario' | 'corte';
type PeriodoFiltro = 'hoy' | 'mes' | 'todo';

export function DashboardView({
  productos,
  movimientos,
  onGoToInventory,
  onSelectProducto,
}: DashboardViewProps) {
  const [activeTab, setActiveTab] = useState<DashboardTab>('inventario');
  const [periodoCorte, setPeriodoCorte] = useState<PeriodoFiltro>('hoy');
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

  const metricas = useMemo(() => {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

    let ventasDia = 0;
    let gananciaDia = 0;
    let unidadesDia = 0;

    let ventasMes = 0;
    let gananciaMes = 0;
    let unidadesMes = 0;

    let ventasTotales = 0;
    let gananciaNeta = 0;

    for (const m of movimientos) {
      const fecha = new Date(m.fechaHora);
      const totalMov = m.cantidadVendida * m.precioUnitario;

      ventasTotales += totalMov;
      gananciaNeta += m.ganancia;

      if (fecha >= startOfMonth) {
        ventasMes += totalMov;
        gananciaMes += m.ganancia;
        unidadesMes += m.cantidadVendida;
      }

      if (fecha >= startOfToday) {
        ventasDia += totalMov;
        gananciaDia += m.ganancia;
        unidadesDia += m.cantidadVendida;
      }
    }

    const valorInventario = productos.reduce((acc, p) => acc + p.stockActual * p.precioCosto, 0);
    const bajoStockCount = productos.filter((p) => p.stockActual <= p.stockMinimo).length;

    return {
      valorInventario,
      ventasDia,
      gananciaDia,
      unidadesDia,
      ventasMes,
      gananciaMes,
      unidadesMes,
      ventasTotales,
      gananciaNeta,
      bajoStockCount,
    };
  }, [productos, movimientos]);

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

  const movimientosCorte = useMemo(() => {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const prodMap = new Map(productos.map((p) => [p.id, p]));

    const filtered = movimientos
      .filter((m) => {
        const d = new Date(m.fechaHora);
        if (periodoCorte === 'hoy') return d >= startOfToday;
        if (periodoCorte === 'mes') return d >= startOfMonth;
        return true;
      })
      .sort((a, b) => new Date(b.fechaHora).getTime() - new Date(a.fechaHora).getTime());

    const rows = filtered.map((m) => {
      const prod = prodMap.get(m.productoId);
      return {
        ...m,
        productoNombre: prod?.nombre ?? `Producto #${m.productoId}`,
        codigoBarras: prod?.codigoBarras ?? '—',
        total: m.cantidadVendida * m.precioUnitario,
      };
    });

    const totalPeriodo = rows.reduce((acc, r) => acc + r.total, 0);
    const gananciaPeriodo = rows.reduce((acc, r) => acc + r.ganancia, 0);
    const unidadesPeriodo = rows.reduce((acc, r) => acc + r.cantidadVendida, 0);
    const efectivoPeriodo = rows
      .filter((r) => (r.metodoPago ?? 'Efectivo') === 'Efectivo')
      .reduce((acc, r) => acc + r.total, 0);
    const tarjetaPeriodo = rows
      .filter((r) => r.metodoPago === 'Tarjeta')
      .reduce((acc, r) => acc + r.total, 0);
    const otrosPeriodo = rows
      .filter((r) => r.metodoPago === 'Transferencia' || r.metodoPago === 'Pago Mixto')
      .reduce((acc, r) => acc + r.total, 0);

    return {
      rows,
      totalPeriodo,
      gananciaPeriodo,
      unidadesPeriodo,
      efectivoPeriodo,
      tarjetaPeriodo,
      otrosPeriodo,
    };
  }, [movimientos, productos, periodoCorte]);

  const formatMoney = (val: number) =>
    `${val.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} MXN`;

  const formatFecha = (iso: string) =>
    new Date(iso).toLocaleString('es-MX', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
            Panel de Control y Corte de Ventas
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Ventas del día, ventas del mes, inventario actual (MXN) y alertas de stock mínimo.
          </p>
        </div>
        {metricas.bajoStockCount > 0 && (
          <div className="flex items-center gap-2 text-xs font-medium text-red-700 bg-red-50 border border-red-200 px-3 py-2 rounded-md">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              {metricas.bajoStockCount} {metricas.bajoStockCount === 1 ? 'producto' : 'productos'} con stock mínimo alcanzado
            </span>
          </div>
        )}
      </div>

      {productos.length === 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-lg p-6 text-center space-y-3">
          <p className="text-sm font-bold text-amber-900">
            Aún no se han dado de alta productos.
          </p>
          <p className="text-xs text-amber-800">
            Para dar de alta nuevos productos, dirígete a la sección <span className="font-semibold underline cursor-pointer" onClick={onGoToInventory}>Productos e inventario</span>.
          </p>
          <button
            type="button"
            onClick={onGoToInventory}
            className="px-4 py-2 text-xs font-semibold text-white bg-[#0F6CBD] rounded-md hover:bg-[#0c5aa1] shadow-xs"
          >
            Ir a Productos e inventario
          </button>
        </div>
      )}

      {/* 4 Tarjetas superiores: Hoy, Mes, Inventario, Ganancia Total */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Ventas del Día (Hoy MXN)</p>
          <p className="text-2xl font-bold text-[#0F6CBD] tabular-nums mt-2">
            ${formatMoney(metricas.ventasDia)}
          </p>
          <p className="text-xs text-slate-500 mt-1 tabular-nums">
            {metricas.unidadesDia} uds. hoy · Ganancia: ${metricas.gananciaDia.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Ventas del Mes (MXN)</p>
          <p className="text-2xl font-bold text-slate-900 tabular-nums mt-2">
            ${formatMoney(metricas.ventasMes)}
          </p>
          <p className="text-xs text-emerald-700 font-medium mt-1 tabular-nums">
            {metricas.unidadesMes} uds. · Ganancia mes: ${metricas.gananciaMes.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Valor total del inventario (MXN)</p>
          <p className="text-2xl font-bold text-slate-900 tabular-nums mt-2">
            ${formatMoney(metricas.valorInventario)}
          </p>
          <p className="text-xs text-slate-500 mt-1 tabular-nums">
            {productos.reduce((acc, p) => acc + p.stockActual, 0)} unidades disponibles en bodega
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Ganancia neta acumulada (MXN)</p>
          <p className="text-2xl font-bold text-emerald-700 tabular-nums mt-2">
            ${formatMoney(metricas.gananciaNeta)}
          </p>
          <p className="text-xs text-slate-500 mt-1 tabular-nums">
            Ventas totales: ${metricas.ventasTotales.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} MXN
          </p>
        </div>
      </div>

      {/* Selector de vista: Inventario Actual vs Corte de Ventas */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex p-1 bg-white border border-slate-200 rounded-lg">
          <button
            type="button"
            onClick={() => setActiveTab('inventario')}
            className={`px-4 py-1.5 text-xs font-semibold rounded-md transition-colors ${
              activeTab === 'inventario'
                ? 'bg-[#0F6CBD] text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Inventario Actual ({productos.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('corte')}
            className={`px-4 py-1.5 text-xs font-semibold rounded-md transition-colors ${
              activeTab === 'corte'
                ? 'bg-[#0F6CBD] text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Corte de Ventas / Historial ({movimientos.length})
          </button>
        </div>

        {activeTab === 'corte' && (
          <div className="inline-flex p-1 bg-white border border-slate-200 rounded-lg">
            {(
              [
                { key: 'hoy', label: 'Hoy' },
                { key: 'mes', label: 'Este Mes' },
                { key: 'todo', label: 'Todo' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setPeriodoCorte(opt.key)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                  periodoCorte === opt.key
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {activeTab === 'inventario' ? (
        <>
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
        </>
      ) : (
        /* Corte de Ventas / Historial */
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <span className="text-xs text-slate-500 block">Ingresos del periodo</span>
              <span className="text-xl font-bold text-[#0F6CBD] tabular-nums mt-1 block">
                ${formatMoney(movimientosCorte.totalPeriodo)}
              </span>
              <span className="text-[11px] text-slate-500 mt-1 block tabular-nums">
                Efectivo: ${formatMoney(movimientosCorte.efectivoPeriodo)} · Tarjeta: ${formatMoney(movimientosCorte.tarjetaPeriodo)}
                {movimientosCorte.otrosPeriodo > 0 && ` · Transf./Mixto: $${formatMoney(movimientosCorte.otrosPeriodo)}`}
              </span>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <span className="text-xs text-slate-500 block">Unidades vendidas</span>
              <span className="text-xl font-bold text-slate-900 tabular-nums mt-1 block">
                {movimientosCorte.unidadesPeriodo} pzas
              </span>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <span className="text-xs text-slate-500 block">Ganancia neta del periodo</span>
              <span className="text-xl font-bold text-emerald-700 tabular-nums mt-1 block">
                ${formatMoney(movimientosCorte.gananciaPeriodo)}
              </span>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            {movimientosCorte.rows.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                No hay ventas registradas en este periodo. Escanea un producto para registrar una venta.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                      <th className="py-3 px-4">Fecha / Hora</th>
                      <th className="py-3 px-4">Código</th>
                      <th className="py-3 px-4">Producto</th>
                      <th className="py-3 px-4">Método</th>
                      <th className="py-3 px-4 text-right">Cant.</th>
                      <th className="py-3 px-4 text-right">Precio Unit.</th>
                      <th className="py-3 px-4 text-right">Total (MXN)</th>
                      <th className="py-3 px-4 text-right">Ganancia (MXN)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-sm">
                    {movimientosCorte.rows.map((mov) => {
                      const metodo = mov.metodoPago || 'Efectivo';
                      return (
                      <tr key={mov.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4 text-xs text-slate-600 whitespace-nowrap">
                          {formatFecha(mov.fechaHora)}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-xs text-slate-500">
                          {mov.codigoBarras}
                        </td>
                        <td className="py-2.5 px-4 font-medium text-slate-900">
                          {mov.productoNombre}
                        </td>
                        <td className="py-2.5 px-4 whitespace-nowrap">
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
                        <td className="py-2.5 px-4 text-right font-semibold tabular-nums">
                          {mov.cantidadVendida}
                        </td>
                        <td className="py-2.5 px-4 text-right tabular-nums text-slate-600">
                          ${mov.precioUnitario.toFixed(2)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-bold tabular-nums text-slate-900">
                          ${mov.total.toFixed(2)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-semibold tabular-nums text-emerald-700">
                          +${mov.ganancia.toFixed(2)}
                        </td>
                      </tr>
                    );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
