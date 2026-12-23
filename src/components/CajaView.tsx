import { useMemo, useState } from 'react';
import { CalendarClock, CheckCircle2, Clock, DollarSign, History, Lock, Unlock, Wallet } from 'lucide-react';
import { CajaSesion, GastoCaja, MovimientoVenta } from '../types/inventory';
import { HelpTooltip } from './HelpTooltip';

interface CierreCajaResumen {
  efectivoEsperado?: number;
  efectivoContado?: number;
  ventasEfectivoTotal?: number;
  ventasTarjetaTotal?: number;
  ventasTransferenciaTotal?: number;
  ventasMixtoTotal?: number;
}

interface CajaViewProps {
  cajaSesion: CajaSesion;
  gastosCaja: GastoCaja[];
  historialCaja?: CajaSesion[];
  movimientosVentas: MovimientoVenta[];
  onAbrirCaja: (fondo: number) => void;
  onRegistrarGasto: (descripcion: string, monto: number) => void;
  onCerrarCaja: (observaciones: string, cierreResumen?: CierreCajaResumen) => void;
}

const formatFechaHora = (iso?: string) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('es-MX', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
};

const formatFechaCorta = (iso?: string) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('es-MX', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
};

const formatMoney = (value: number) =>
  `$${value.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function CajaView({
  cajaSesion,
  gastosCaja,
  historialCaja = [],
  movimientosVentas,
  onAbrirCaja,
  onRegistrarGasto,
  onCerrarCaja,
}: CajaViewProps) {
  const [fondoInicialInput, setFondoInicialInput] = useState('500');
  const [gastoDesc, setGastoDesc] = useState('');
  const [gastoMonto, setGastoMonto] = useState('50');
  const [efectivoContadoInput, setEfectivoContadoInput] = useState('');
  const [cierreObs, setCierreObs] = useState('');
  const [msg, setMsg] = useState<{ text: string; isError: boolean } | null>(null);

  const shiftStats = useMemo(() => {
    const aperturaMs = new Date(cajaSesion.fechaApertura).getTime();
    const movimientosTurno = Number.isNaN(aperturaMs)
      ? movimientosVentas
      : movimientosVentas.filter((m) => {
          const t = new Date(m.fechaHora).getTime();
          return !Number.isNaN(t) && t >= aperturaMs;
        });

    let ventasEfectivo = 0;
    let ventasTarjeta = 0;
    let ventasTransferencia = 0;
    let ventasMixto = 0;

    const mixtoTickets = new Map<string, { total: number; electronico?: number }>();

    for (const m of movimientosTurno) {
      const subtotal = m.cantidadVendida * m.precioUnitario;
      const metodo = m.metodoPago ?? 'Efectivo';
      if (metodo === 'Tarjeta') {
        ventasTarjeta += subtotal;
      } else if (metodo === 'Transferencia') {
        ventasTransferencia += subtotal;
      } else if (metodo === 'Pago Mixto') {
        ventasMixto += subtotal;
        const key = m.folioVenta ?? String(m.id);
        const existing = mixtoTickets.get(key) ?? { total: 0, electronico: m.montoElectronicoMixto };
        existing.total += subtotal;
        if (existing.electronico === undefined && m.montoElectronicoMixto !== undefined) {
          existing.electronico = m.montoElectronicoMixto;
        }
        mixtoTickets.set(key, existing);
      } else {
        ventasEfectivo += subtotal;
      }
    }

    let efectivoMixtoEnCaja = 0;
    for (const ticket of mixtoTickets.values()) {
      if (ticket.electronico !== undefined) {
        const parteElectronica = Math.min(ticket.total, Math.max(0, ticket.electronico));
        efectivoMixtoEnCaja += Math.max(0, ticket.total - parteElectronica);
      }
    }

    const totalGastos = gastosCaja.reduce((acc, g) => acc + g.monto, 0);
    const efectivoEsperado = Math.max(
      0,
      Number((cajaSesion.fondoInicial + ventasEfectivo + efectivoMixtoEnCaja - totalGastos).toFixed(2))
    );

    return {
      ventasEfectivo: Number(ventasEfectivo.toFixed(2)),
      ventasTarjeta: Number(ventasTarjeta.toFixed(2)),
      ventasTransferencia: Number(ventasTransferencia.toFixed(2)),
      ventasMixto: Number(ventasMixto.toFixed(2)),
      efectivoMixtoEnCaja: Number(efectivoMixtoEnCaja.toFixed(2)),
      electronicoMixto: Number(Math.max(0, ventasMixto - efectivoMixtoEnCaja).toFixed(2)),
      totalGastos: Number(totalGastos.toFixed(2)),
      efectivoEsperado,
      cantidadVentasTurno: movimientosTurno.length,
    };
  }, [cajaSesion.fechaApertura, cajaSesion.fondoInicial, gastosCaja, movimientosVentas]);

  const contadoTrim = efectivoContadoInput.trim();
  const parsedContado = contadoTrim === '' ? null : Number(contadoTrim);
  const hayContadoValido = parsedContado !== null && Number.isFinite(parsedContado) && parsedContado >= 0;
  const diferencia = hayContadoValido
    ? Number((parsedContado - shiftStats.efectivoEsperado).toFixed(2))
    : null;

  const handleAbrirSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const fondo = Number(fondoInicialInput);
    if (!Number.isFinite(fondo) || fondo < 0) {
      setMsg({ text: 'Ingresa un fondo de caja inicial válido.', isError: true });
      return;
    }
    onAbrirCaja(fondo);
    setEfectivoContadoInput('');
    setCierreObs('');
    setMsg({ text: 'Caja abierta correctamente con fondo inicial.', isError: false });
  };

  const handleGastoSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!gastoDesc.trim()) {
      setMsg({ text: 'La descripción del gasto es obligatoria.', isError: true });
      return;
    }
    const monto = Number(gastoMonto);
    if (!Number.isFinite(monto) || monto <= 0) {
      setMsg({ text: 'Ingresa un monto de gasto válido.', isError: true });
      return;
    }
    onRegistrarGasto(gastoDesc.trim(), monto);
    setGastoDesc('');
    setGastoMonto('50');
    setMsg({ text: 'Gasto de caja chica registrado.', isError: false });
  };

  const handleCierreSubmit = () => {
    if (contadoTrim !== '' && !hayContadoValido) {
      setMsg({ text: 'Ingresa un monto válido para el efectivo contado.', isError: true });
      return;
    }

    onCerrarCaja(cierreObs.trim() || 'Cierre de caja estándar sin novedades.', {
      efectivoEsperado: shiftStats.efectivoEsperado,
      efectivoContado: hayContadoValido ? parsedContado : undefined,
      ventasEfectivoTotal: shiftStats.ventasEfectivo + shiftStats.efectivoMixtoEnCaja,
      ventasTarjetaTotal: shiftStats.ventasTarjeta,
      ventasTransferenciaTotal: shiftStats.ventasTransferencia,
      ventasMixtoTotal: shiftStats.electronicoMixto,
    });
    setEfectivoContadoInput('');
    setCierreObs('');
    setMsg({
      text: hayContadoValido
        ? diferencia === 0
          ? 'Caja cerrada con cuadre exacto.'
          : diferencia! > 0
            ? `Caja cerrada con sobrante de ${formatMoney(diferencia!)} MXN.`
            : `Caja cerrada con faltante de ${formatMoney(Math.abs(diferencia!))} MXN.`
        : 'Caja cerrada y arqueo guardado correctamente.',
      isError: false,
    });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
              Control de Caja y Arqueo
            </h1>
            <HelpTooltip
              title="Control de Caja"
              description="Controla el dinero en efectivo de tu cajón por turno: registra con cuánto cambio iniciaste (fondo inicial), gastos de caja chica, el desglose por método de pago y compara al final el efectivo esperado contra lo que contaste."
              example="Abres turno con $500, vendes $800 en efectivo y pagas $50 de agua: al cerrar deben haber $1,250. Si cuentas $1,250 te marca cuadre exacto."
            />
          </div>
          <p className="text-sm text-slate-500 mt-0.5">
            Administra la apertura de turno, gastos de caja chica, desglose por método de pago, conteo físico y cierres anteriores.
          </p>
        </div>
        {cajaSesion.estado === 'Abierta' ? (
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-md bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 font-medium self-start sm:self-auto">
            <CalendarClock className="w-4 h-4 shrink-0" />
            <span>
              Turno #{cajaSesion.id} · Abierta el {formatFechaHora(cajaSesion.fechaApertura)}
            </span>
          </div>
        ) : cajaSesion.fechaCierre ? (
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-md bg-slate-100 border border-slate-200 text-xs text-slate-700 font-medium self-start sm:self-auto">
            <Clock className="w-4 h-4 shrink-0" />
            <span>Último cierre: {formatFechaHora(cajaSesion.fechaCierre)}</span>
          </div>
        ) : null}
      </div>

      {msg && (
        <div
          className={`px-4 py-3 rounded-lg border text-xs font-medium flex items-center gap-2 ${
            msg.isError ? 'bg-red-50 border-red-200 text-red-800' : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{msg.text}</span>
        </div>
      )}

      {cajaSesion.estado === 'Cerrada' ? (
        <div className="bg-white border border-slate-200 rounded-lg p-8 text-center space-y-4">
          <div className="w-12 h-12 bg-amber-50 text-amber-700 rounded-full flex items-center justify-center mx-auto border border-amber-200">
            <Lock className="w-6 h-6" />
          </div>
          <h2 className="text-lg font-bold text-slate-900">La caja se encuentra cerrada</h2>
          <p className="text-xs text-slate-600 max-w-md mx-auto">
            Para iniciar las operaciones del turno y registrar ventas en el Punto de Venta, abre la caja indicando tu fondo inicial en efectivo.
          </p>
          <form onSubmit={handleAbrirSubmit} className="max-w-xs mx-auto space-y-3 pt-2">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Fondo Inicial en Efectivo (MXN)</label>
              <input
                type="number"
                step="1"
                min="0"
                value={fondoInicialInput}
                onChange={(e) => setFondoInicialInput(e.target.value)}
                className="w-full px-3 py-2 text-sm text-center font-bold tabular-nums border border-slate-300 rounded-md"
              />
            </div>
            <button
              type="submit"
              className="w-full py-2.5 text-xs font-semibold text-white bg-[#0F6CBD] hover:bg-[#0c5aa1] rounded-md inline-flex items-center justify-center gap-2"
            >
              <Unlock className="w-4 h-4" />
              Abrir Caja y Comenzar Turno
            </button>
          </form>
        </div>
      ) : (
        <div className="space-y-5">
          {/* Tarjetas resumen de caja */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-1">
              <div className="text-xs font-semibold text-slate-500">Fondo Inicial</div>
              <div className="text-xl font-bold text-slate-900 tabular-nums">{formatMoney(cajaSesion.fondoInicial)}</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-1">
              <div className="text-xs font-semibold text-emerald-700">Ventas en Efectivo</div>
              <div className="text-xl font-bold text-emerald-800 tabular-nums">
                {formatMoney(shiftStats.ventasEfectivo + shiftStats.efectivoMixtoEnCaja)}
              </div>
              {shiftStats.efectivoMixtoEnCaja > 0 && (
                <div className="text-[11px] text-slate-500 tabular-nums">
                  Incluye {formatMoney(shiftStats.efectivoMixtoEnCaja)} de pago mixto
                </div>
              )}
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-1">
              <div className="text-xs font-semibold text-blue-700">Ventas con Tarjeta</div>
              <div className="text-xl font-bold text-[#0F6CBD] tabular-nums">{formatMoney(shiftStats.ventasTarjeta)}</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-1">
              <div className="text-xs font-semibold text-violet-700">Transferencia / Mixto</div>
              <div className="text-xl font-bold text-violet-800 tabular-nums">
                {formatMoney(shiftStats.ventasTransferencia)}
              </div>
              <div className="text-[11px] text-slate-500 tabular-nums">
                Mixto: {formatMoney(shiftStats.ventasMixto)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-1">
              <div className="text-xs font-semibold text-amber-700">Gastos / Retiros</div>
              <div className="text-xl font-bold text-amber-800 tabular-nums">{formatMoney(shiftStats.totalGastos)}</div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Gasto de caja chica */}
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Wallet className="w-4 h-4 text-[#0F6CBD]" />
                <span>Registrar Gasto de Caja Chica</span>
              </h3>
              <form onSubmit={handleGastoSubmit} className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Descripción del gasto</label>
                  <input
                    type="text"
                    value={gastoDesc}
                    onChange={(e) => setGastoDesc(e.target.value)}
                    placeholder="Ej. Compra de rollos de papel térmico, agua, etc."
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Monto (MXN)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={gastoMonto}
                    onChange={(e) => setGastoMonto(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md tabular-nums"
                  />
                </div>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-semibold text-white bg-slate-800 hover:bg-slate-900 rounded-md"
                >
                  Registrar Gasto
                </button>
              </form>

              <div className="pt-3 border-t border-slate-200">
                <h4 className="text-xs font-semibold text-slate-700 mb-2">
                  Gastos registrados en el turno ({gastosCaja.length})
                </h4>
                {gastosCaja.length === 0 ? (
                  <p className="text-xs text-slate-400 italic py-2">Sin gastos registrados en este turno.</p>
                ) : (
                  <div className="space-y-1.5 max-h-48 overflow-y-auto">
                    {gastosCaja.map((g) => (
                      <div key={g.id} className="text-xs flex items-center justify-between gap-3 p-2 bg-slate-50 rounded">
                        <div className="min-w-0">
                          <div className="text-slate-800 font-medium truncate">{g.descripcion}</div>
                          <div className="text-[11px] text-slate-500 tabular-nums">{formatFechaCorta(g.fechaHora)}</div>
                        </div>
                        <span className="font-bold text-red-700 tabular-nums shrink-0">-{formatMoney(g.monto)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Arqueo y Cierre de caja */}
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <DollarSign className="w-4 h-4 text-emerald-600" />
                <span>Arqueo y Cierre de Turno</span>
              </h3>

              <div className="bg-slate-50 border border-slate-200 rounded-md p-4 space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-600">Fondo Inicial:</span>
                  <span className="font-semibold tabular-nums">{formatMoney(cajaSesion.fondoInicial)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">+ Ventas en Efectivo:</span>
                  <span className="font-semibold tabular-nums">+{formatMoney(shiftStats.ventasEfectivo)}</span>
                </div>
                {shiftStats.efectivoMixtoEnCaja > 0 && (
                  <div className="flex justify-between">
                    <span className="text-slate-600">+ Efectivo de Pago Mixto:</span>
                    <span className="font-semibold tabular-nums">+{formatMoney(shiftStats.efectivoMixtoEnCaja)}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-slate-600">- Gastos Caja Chica:</span>
                  <span className="font-semibold tabular-nums text-red-600">-{formatMoney(shiftStats.totalGastos)}</span>
                </div>
                <div className="pt-2 border-t border-slate-200 flex justify-between text-sm font-bold text-slate-900">
                  <span>Efectivo Esperado en Caja:</span>
                  <span className="tabular-nums text-[#0F6CBD]">{formatMoney(shiftStats.efectivoEsperado)} MXN</span>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-medium text-slate-700">Efectivo real contado (MXN)</label>
                  <button
                    type="button"
                    onClick={() => setEfectivoContadoInput(shiftStats.efectivoEsperado.toFixed(2))}
                    className="text-[11px] font-semibold text-[#0F6CBD] hover:underline"
                  >
                    Igual al esperado
                  </button>
                </div>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={efectivoContadoInput}
                  onChange={(e) => setEfectivoContadoInput(e.target.value)}
                  placeholder={`Ej. ${shiftStats.efectivoEsperado.toFixed(2)}`}
                  className="w-full px-3 py-2 text-sm font-bold border border-slate-300 rounded-md tabular-nums"
                />

                {diferencia !== null && (
                  <div
                    className={`px-3 py-2 rounded-md border text-xs font-semibold flex items-center justify-between ${
                      diferencia === 0
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : diferencia > 0
                          ? 'bg-blue-50 border-blue-200 text-blue-800'
                          : 'bg-red-50 border-red-200 text-red-800'
                    }`}
                  >
                    <span>
                      {diferencia === 0
                        ? 'Cuadre exacto'
                        : diferencia > 0
                          ? 'Sobrante en caja'
                          : 'Faltante en caja'}
                    </span>
                    <span className="tabular-nums">
                      {diferencia === 0
                        ? '$0.00 MXN'
                        : diferencia > 0
                          ? `+${formatMoney(diferencia)} MXN`
                          : `-${formatMoney(Math.abs(diferencia))} MXN`}
                    </span>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Observaciones de cierre</label>
                <input
                  type="text"
                  value={cierreObs}
                  onChange={(e) => setCierreObs(e.target.value)}
                  placeholder="Sin novedades / Diferencias menores..."
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                />
              </div>

              <button
                type="button"
                onClick={handleCierreSubmit}
                className="w-full py-2.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-md inline-flex items-center justify-center gap-2"
              >
                <Lock className="w-4 h-4" />
                Realizar Arqueo y Cerrar Caja
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Historial de cierres anteriores */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
        <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
          <History className="w-4 h-4 text-slate-600" />
          <span>Historial de Cierres Anteriores ({historialCaja.length})</span>
        </h3>

        {historialCaja.length === 0 ? (
          <p className="text-xs text-slate-500 py-3">
            Aún no hay cierres de turno registrados. Al realizar un arqueo y cerrar caja aparecerá aquí con su fecha, hora y diferencia.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="py-2 px-3 font-semibold">Turno</th>
                  <th className="py-2 px-3 font-semibold">Apertura</th>
                  <th className="py-2 px-3 font-semibold">Cierre</th>
                  <th className="py-2 px-3 font-semibold text-right">Fondo</th>
                  <th className="py-2 px-3 font-semibold text-right">Efectivo</th>
                  <th className="py-2 px-3 font-semibold text-right">Gastos</th>
                  <th className="py-2 px-3 font-semibold text-right">Esperado</th>
                  <th className="py-2 px-3 font-semibold text-right">Contado</th>
                  <th className="py-2 px-3 font-semibold text-right">Diferencia</th>
                  <th className="py-2 px-3 font-semibold">Observaciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {historialCaja.map((item) => {
                  const esperado =
                    item.efectivoEsperado ??
                    Math.max(0, item.fondoInicial + item.ventasEfectivoTotal - item.gastosTotal);
                  const diff = item.diferencia;
                  return (
                    <tr key={`${item.id}-${item.fechaCierre ?? item.fechaApertura}`} className="hover:bg-slate-50">
                      <td className="py-2 px-3 font-semibold text-slate-800 whitespace-nowrap">#{item.id}</td>
                      <td className="py-2 px-3 text-slate-600 tabular-nums whitespace-nowrap">{formatFechaCorta(item.fechaApertura)}</td>
                      <td className="py-2 px-3 text-slate-600 tabular-nums whitespace-nowrap">{formatFechaCorta(item.fechaCierre)}</td>
                      <td className="py-2 px-3 text-right tabular-nums text-slate-700">{formatMoney(item.fondoInicial)}</td>
                      <td className="py-2 px-3 text-right tabular-nums text-emerald-700">{formatMoney(item.ventasEfectivoTotal)}</td>
                      <td className="py-2 px-3 text-right tabular-nums text-red-600">-{formatMoney(item.gastosTotal)}</td>
                      <td className="py-2 px-3 text-right tabular-nums font-semibold text-slate-900">{formatMoney(esperado)}</td>
                      <td className="py-2 px-3 text-right tabular-nums text-slate-700">
                        {item.efectivoContado !== undefined ? formatMoney(item.efectivoContado) : '—'}
                      </td>
                      <td className="py-2 px-3 text-right tabular-nums font-semibold whitespace-nowrap">
                        {diff === undefined ? (
                          <span className="text-slate-400">—</span>
                        ) : diff === 0 ? (
                          <span className="text-emerald-700">Cuadre exacto</span>
                        ) : diff > 0 ? (
                          <span className="text-blue-700">+{formatMoney(diff)}</span>
                        ) : (
                          <span className="text-red-700">-{formatMoney(Math.abs(diff))}</span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-slate-600 max-w-[200px] truncate" title={item.observaciones ?? ''}>
                        {item.observaciones || '—'}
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
  );
}
