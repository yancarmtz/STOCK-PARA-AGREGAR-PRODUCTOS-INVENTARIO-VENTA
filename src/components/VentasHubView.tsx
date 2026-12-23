import { useMemo, useState } from 'react';
import { BarChart3, Barcode, ClipboardList, History, Wallet } from 'lucide-react';
import { CartItem, CajaSesion, GastoCaja, MovimientoVenta, Producto, SalePaymentDetails } from '../types/inventory';
import { PosView } from './PosView';
import { CajaView } from './CajaView';
import { ScannerDeviceInfo } from '../types/scanner';
import { HelpTooltip } from './HelpTooltip';

type VentasSubTab = 'pos' | 'caja' | 'historial' | 'resumen' | 'corte';
type PeriodoCorte = 'hoy' | 'mes' | 'todo';

interface VentasHubViewProps {
  productos: Producto[];
  movimientos: MovimientoVenta[];
  carrito: CartItem[];
  scannerDevices?: ScannerDeviceInfo[];
  abrirPantallaAlEscanear: boolean;
  cajaSesion: CajaSesion;
  gastosCaja: GastoCaja[];
  historialCaja?: CajaSesion[];
  onToggleAbrirPantalla: () => void;
  onScanCode: (code: string, isHardwareBurst?: boolean) => void;
  onUpdateCartQuantity: (productId: number, delta: number) => string | null;
  onRemoveFromCart: (id: number) => void;
  onClearCart: () => void;
  onCompletarVenta: (items: CartItem[], payment: SalePaymentDetails) => { ok: boolean; message: string };
  onCancelarVenta?: (movimientoIds: number[], folioLabel: string) => { ok: boolean; message: string };
  onAbrirCaja: (fondo: number) => void;
  onRegistrarGasto: (descripcion: string, monto: number) => void;
  onCerrarCaja: (
    obs: string,
    cierreResumen?: {
      efectivoEsperado?: number;
      efectivoContado?: number;
      ventasEfectivoTotal?: number;
      ventasTarjetaTotal?: number;
      ventasTransferenciaTotal?: number;
      ventasMixtoTotal?: number;
    }
  ) => void;
}

export function VentasHubView({
  productos,
  movimientos,
  carrito,
  scannerDevices = [],
  abrirPantallaAlEscanear,
  cajaSesion,
  gastosCaja,
  historialCaja = [],
  onToggleAbrirPantalla,
  onScanCode,
  onUpdateCartQuantity,
  onRemoveFromCart,
  onClearCart,
  onCompletarVenta,
  onCancelarVenta,
  onAbrirCaja,
  onRegistrarGasto,
  onCerrarCaja,
}: VentasHubViewProps) {
  const [subTab, setSubTab] = useState<VentasSubTab>('pos');
  const [periodoCorte, setPeriodoCorte] = useState<PeriodoCorte>('hoy');
  const [pendingCancelKey, setPendingCancelKey] = useState<string | null>(null);
  const [historialMsg, setHistorialMsg] = useState<{ text: string; isError: boolean } | null>(null);

  const ventasAgrupadas = useMemo(() => {
    const prodMap = new Map(productos.map((p) => [p.id, p]));
    type VentaAgrupada = {
      key: string;
      folio: string;
      fechaHora: string;
      metodoPago: string;
      total: number;
      ganancia: number;
      montoRecibido?: number;
      cambioEntregado?: number;
      montoElectronicoMixto?: number;
      montoEfectivoRecibidoMixto?: number;
      movimientoIds: number[];
      resumenProductos: string[];
    };

    const map = new Map<string, VentaAgrupada>();
    const ordenados = [...movimientos].sort(
      (a, b) => new Date(b.fechaHora).getTime() - new Date(a.fechaHora).getTime() || b.id - a.id
    );

    for (const m of ordenados) {
      const folio = m.folioVenta || `V-${String(m.id).padStart(3, '0')}`;
      const key = m.folioVenta ? `${m.folioVenta}|${m.fechaHora}` : `M-${m.id}`;
      const nombreProd = prodMap.get(m.productoId)?.nombre ?? `Producto #${m.productoId}`;
      const subtotal = m.cantidadVendida * m.precioUnitario;
      const existing = map.get(key);
      if (existing) {
        existing.total += subtotal;
        existing.ganancia += m.ganancia;
        existing.movimientoIds.push(m.id);
        existing.resumenProductos.push(`${m.cantidadVendida}× ${nombreProd}`);
      } else {
        map.set(key, {
          key,
          folio,
          fechaHora: m.fechaHora,
          metodoPago: m.metodoPago || 'Efectivo',
          total: subtotal,
          ganancia: m.ganancia,
          montoRecibido: m.montoRecibido,
          cambioEntregado: m.cambioEntregado,
          montoElectronicoMixto: m.montoElectronicoMixto,
          montoEfectivoRecibidoMixto: m.montoEfectivoRecibidoMixto,
          movimientoIds: [m.id],
          resumenProductos: [`${m.cantidadVendida}× ${nombreProd}`],
        });
      }
    }

    return Array.from(map.values());
  }, [movimientos, productos]);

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

    let totalEfectivo = 0;
    let totalTarjeta = 0;
    let totalTransferencia = 0;
    let totalMixto = 0;

    for (const m of movimientos) {
      const fecha = new Date(m.fechaHora);
      const totalMov = m.cantidadVendida * m.precioUnitario;
      const metodo = m.metodoPago ?? 'Efectivo';

      ventasTotales += totalMov;
      gananciaNeta += m.ganancia;

      if (metodo === 'Tarjeta') totalTarjeta += totalMov;
      else if (metodo === 'Transferencia') totalTransferencia += totalMov;
      else if (metodo === 'Pago Mixto') totalMixto += totalMov;
      else totalEfectivo += totalMov;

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
    const totalUnidadesBodega = productos.reduce((acc, p) => acc + p.stockActual, 0);

    return {
      valorInventario,
      totalUnidadesBodega,
      ventasDia,
      gananciaDia,
      unidadesDia,
      ventasMes,
      gananciaMes,
      unidadesMes,
      ventasTotales,
      gananciaNeta,
      totalEfectivo,
      totalTarjeta,
      totalTransferencia,
      totalMixto,
    };
  }, [productos, movimientos]);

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
    <div className="space-y-4">
      {/* Sub-pestañas superiores horizontales */}
      <div className="bg-white border border-slate-200 rounded-lg p-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setSubTab('pos')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
            subTab === 'pos' ? 'bg-[#0F6CBD] text-white' : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <Barcode className="w-4 h-4 shrink-0" />
          <span>Punto de Venta</span>
        </button>
        <button
          type="button"
          onClick={() => setSubTab('caja')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
            subTab === 'caja' ? 'bg-[#0F6CBD] text-white' : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <Wallet className="w-4 h-4 shrink-0" />
          <span>Control de Caja</span>
        </button>
        <button
          type="button"
          onClick={() => setSubTab('historial')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
            subTab === 'historial' ? 'bg-[#0F6CBD] text-white' : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <History className="w-4 h-4 shrink-0" />
          <span>Historial de Ventas</span>
        </button>
        <button
          type="button"
          onClick={() => setSubTab('resumen')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
            subTab === 'resumen' ? 'bg-[#0F6CBD] text-white' : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <BarChart3 className="w-4 h-4 shrink-0" />
          <span>Resumen de Ventas</span>
        </button>
        <button
          type="button"
          onClick={() => setSubTab('corte')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
            subTab === 'corte' ? 'bg-[#0F6CBD] text-white' : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <ClipboardList className="w-4 h-4 shrink-0" />
          <span>Corte de Ventas ({movimientos.length})</span>
        </button>
      </div>

      {subTab === 'pos' && (
        <PosView
          productos={productos}
          movimientos={movimientos}
          carrito={carrito}
          scannerDevices={scannerDevices}
          abrirPantallaAlEscanear={abrirPantallaAlEscanear}
          onToggleAbrirPantalla={onToggleAbrirPantalla}
          onScanCode={onScanCode}
          onUpdateCartQuantity={onUpdateCartQuantity}
          onRemoveFromCart={onRemoveFromCart}
          onClearCart={onClearCart}
          onCompletarVenta={onCompletarVenta}
        />
      )}

      {subTab === 'caja' && (
        <CajaView
          cajaSesion={cajaSesion}
          gastosCaja={gastosCaja}
          historialCaja={historialCaja}
          movimientosVentas={movimientos}
          onAbrirCaja={onAbrirCaja}
          onRegistrarGasto={onRegistrarGasto}
          onCerrarCaja={onCerrarCaja}
        />
      )}

      {subTab === 'historial' && (
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-bold text-slate-900">Historial de Ventas Registradas</h2>
              <HelpTooltip
                title="Historial de Ventas"
                description="Muestra cada ticket cobrado con su folio consecutivo (V-001, V-002...), productos, método de pago, recibido, cambio y ganancia. También te permite cancelar una venta para devolver el stock y liberar su folio."
                example="Si te equivocaste al registrar la venta V-004, das clic en Cancelar: regresan las piezas al inventario y la siguiente venta efectiva tomará el folio V-004."
              />
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Los folios se asignan en secuencia (V-001, V-002...) solo a ventas efectivas. Si cancelas una venta, su stock se restaura y el folio vuelve a estar disponible.
            </p>
          </div>

          {historialMsg && (
            <div
              className={`px-3 py-2 rounded-md border text-xs font-medium ${
                historialMsg.isError
                  ? 'bg-red-50 border-red-200 text-red-800'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-800'
              }`}
            >
              {historialMsg.text}
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">Folio</th>
                  <th className="py-2.5 px-3 font-semibold">Fecha y Hora</th>
                  <th className="py-2.5 px-3 font-semibold">Productos</th>
                  <th className="py-2.5 px-3 font-semibold">Método de Pago</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Total (MXN)</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Efectivo / Cambio</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Ganancia</th>
                  {onCancelarVenta && <th className="py-2.5 px-3 font-semibold text-right">Acciones</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {ventasAgrupadas.length === 0 ? (
                  <tr>
                    <td colSpan={onCancelarVenta ? 8 : 7} className="py-8 text-center text-slate-500">
                      No hay ventas registradas aún.
                    </td>
                  </tr>
                ) : (
                  ventasAgrupadas.map((v) => {
                    const metodo = v.metodoPago;
                    const confirmando = pendingCancelKey === v.key;
                    return (
                      <tr key={v.key} className="hover:bg-slate-50">
                        <td className="py-3 px-3 font-mono font-bold text-[#0F6CBD] whitespace-nowrap">{v.folio}</td>
                        <td className="py-3 px-3 text-slate-600 tabular-nums whitespace-nowrap">
                          {new Date(v.fechaHora).toLocaleString('es-MX')}
                        </td>
                        <td className="py-3 px-3 text-slate-700 max-w-[220px] truncate" title={v.resumenProductos.join(', ')}>
                          {v.resumenProductos.join(', ')}
                        </td>
                        <td className="py-3 px-3 font-medium whitespace-nowrap">
                          <span
                            className={`px-2 py-0.5 rounded text-[11px] ${
                              metodo === 'Tarjeta'
                                ? 'bg-blue-100 text-[#0F6CBD]'
                                : metodo === 'Transferencia'
                                  ? 'bg-violet-100 text-violet-800'
                                  : metodo === 'Pago Mixto'
                                    ? 'bg-amber-100 text-amber-800'
                                    : 'bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            {metodo}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-right font-bold text-slate-900 tabular-nums whitespace-nowrap">
                          ${v.total.toFixed(2)}
                        </td>
                        <td className="py-3 px-3 text-right tabular-nums text-slate-600 whitespace-nowrap">
                          {metodo === 'Efectivo' ? (
                            `Pagó: $${montoForm(v.montoRecibido)} · Cambio: $${montoForm(v.cambioEntregado)}`
                          ) : metodo === 'Pago Mixto' && v.montoEfectivoRecibidoMixto !== undefined ? (
                            <span>
                              Tarj/Transf: ${montoForm(v.montoElectronicoMixto ?? 0)} · Efec: $
                              {montoForm(v.montoEfectivoRecibidoMixto)} · Cambio: $
                              {montoForm(v.cambioEntregado)}
                            </span>
                          ) : metodo === 'Pago Mixto' && (v.cambioEntregado ?? 0) > 0 ? (
                            `Pagó: $${montoForm(v.montoRecibido)} · Cambio: $${montoForm(v.cambioEntregado)}`
                          ) : (
                            'Pago exacto'
                          )}
                        </td>
                        <td className="py-3 px-3 text-right font-bold text-emerald-700 tabular-nums whitespace-nowrap">
                          ${v.ganancia.toFixed(2)}
                        </td>
                        {onCancelarVenta && (
                          <td className="py-3 px-3 text-right whitespace-nowrap">
                            {confirmando ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    const res = onCancelarVenta(v.movimientoIds, v.folio);
                                    setHistorialMsg({ text: res.message, isError: !res.ok });
                                    setPendingCancelKey(null);
                                  }}
                                  className="px-2 py-1 text-[11px] font-semibold text-white bg-red-600 hover:bg-red-700 rounded"
                                >
                                  Confirmar
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setPendingCancelKey(null)}
                                  className="px-2 py-1 text-[11px] font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded"
                                >
                                  No
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setHistorialMsg(null);
                                  setPendingCancelKey(v.key);
                                }}
                                className="px-2 py-1 text-[11px] font-semibold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded"
                              >
                                Cancelar
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {subTab === 'resumen' && (
        <div className="space-y-4">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-bold text-slate-900">Resumen de Ventas e Inventario</h2>
              <HelpTooltip
                title="Resumen de Ventas"
                description="Resume en tarjetas grandes tus ventas del día, del mes, el valor total invertido en tu inventario y la ganancia neta acumulada."
                example="En un vistazo sabes si hoy vendiste $2,400 MXN, cuánto llevas en el mes y cuánta mercancía en dinero tienes guardada en bodega."
              />
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Indicadores generales de ventas del día, mes, valor de inventario y ganancia neta acumulada (MXN).
            </p>
          </div>

          {/* 4 Tarjetas principales: Hoy, Mes, Inventario, Ganancia Total */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <p className="text-xs font-medium text-slate-500">Ventas del Día (Hoy MXN)</p>
              <p className="text-2xl font-bold text-[#0F6CBD] tabular-nums mt-2">
                ${formatMoney(metricas.ventasDia)}
              </p>
              <p className="text-xs text-slate-500 mt-1 tabular-nums">
                {metricas.unidadesDia} uds. hoy · Ganancia: $
                {metricas.gananciaDia.toLocaleString('es-MX', {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <p className="text-xs font-medium text-slate-500">Ventas del Mes (MXN)</p>
              <p className="text-2xl font-bold text-slate-900 tabular-nums mt-2">
                ${formatMoney(metricas.ventasMes)}
              </p>
              <p className="text-xs text-emerald-700 font-medium mt-1 tabular-nums">
                {metricas.unidadesMes} uds. · Ganancia mes: $
                {metricas.gananciaMes.toLocaleString('es-MX', {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <p className="text-xs font-medium text-slate-500">Valor total del inventario (MXN)</p>
              <p className="text-2xl font-bold text-slate-900 tabular-nums mt-2">
                ${formatMoney(metricas.valorInventario)}
              </p>
              <p className="text-xs text-slate-500 mt-1 tabular-nums">
                {metricas.totalUnidadesBodega} unidades disponibles en bodega
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <p className="text-xs font-medium text-slate-500">Ganancia neta acumulada (MXN)</p>
              <p className="text-2xl font-bold text-emerald-700 tabular-nums mt-2">
                ${formatMoney(metricas.gananciaNeta)}
              </p>
              <p className="text-xs text-slate-500 mt-1 tabular-nums">
                Ventas totales: $
                {metricas.ventasTotales.toLocaleString('es-MX', {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}{' '}
                MXN
              </p>
            </div>
          </div>

          {/* Desglose por método de pago */}
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Desglose acumulado por método de pago</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-4">
                <p className="text-xs font-semibold text-emerald-800">Efectivo</p>
                <p className="text-lg font-bold text-emerald-900 tabular-nums mt-1">
                  ${formatMoney(metricas.totalEfectivo)}
                </p>
              </div>
              <div className="rounded-lg border border-blue-200 bg-blue-50/60 p-4">
                <p className="text-xs font-semibold text-[#0F6CBD]">Tarjeta</p>
                <p className="text-lg font-bold text-slate-900 tabular-nums mt-1">
                  ${formatMoney(metricas.totalTarjeta)}
                </p>
              </div>
              <div className="rounded-lg border border-violet-200 bg-violet-50/60 p-4">
                <p className="text-xs font-semibold text-violet-800">Transferencia</p>
                <p className="text-lg font-bold text-violet-950 tabular-nums mt-1">
                  ${formatMoney(metricas.totalTransferencia)}
                </p>
              </div>
              <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-4">
                <p className="text-xs font-semibold text-amber-800">Pago Mixto</p>
                <p className="text-lg font-bold text-amber-950 tabular-nums mt-1">
                  ${formatMoney(metricas.totalMixto)}
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {subTab === 'corte' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-bold text-slate-900">Corte de Ventas / Historial</h2>
                <HelpTooltip
                  title="Corte de Ventas"
                  description="Filtra las ventas registradas por Hoy, Este Mes o Todo para consultar el total de ingresos, unidades vendidas y ganancia del periodo."
                  example="Al terminar la semana o el mes entras aquí, eliges 'Este Mes' y ves exactamente cuánto ingresó y cuántas piezas salieron."
                />
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Filtra las ventas registradas por periodo y consulta ingresos, unidades vendidas y ganancia.
              </p>
            </div>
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
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    periodoCorte === opt.key
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <span className="text-xs text-slate-500 block">Ingresos del periodo</span>
              <span className="text-xl font-bold text-[#0F6CBD] tabular-nums mt-1 block">
                ${formatMoney(movimientosCorte.totalPeriodo)}
              </span>
              <span className="text-[11px] text-slate-500 mt-1 block tabular-nums">
                Efectivo: ${formatMoney(movimientosCorte.efectivoPeriodo)} · Tarjeta: $
                {formatMoney(movimientosCorte.tarjetaPeriodo)}
                {movimientosCorte.otrosPeriodo > 0 &&
                  ` · Transf./Mixto: $${formatMoney(movimientosCorte.otrosPeriodo)}`}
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

function montoForm(n?: number) {
  return typeof n === 'number' && Number.isFinite(n) ? n.toFixed(2) : '0.00';
}
