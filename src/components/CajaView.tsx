import { useState } from 'react';
import { CheckCircle2, DollarSign, Lock, Unlock, Wallet } from 'lucide-react';
import { CajaSesion, GastoCaja, MovimientoVenta } from '../types/inventory';

interface CajaViewProps {
  cajaSesion: CajaSesion;
  gastosCaja: GastoCaja[];
  movimientosVentas: MovimientoVenta[];
  onAbrirCaja: (fondo: number) => void;
  onRegistrarGasto: (descripcion: string, monto: number) => void;
  onCerrarCaja: (observaciones: string) => void;
}

export function CajaView({
  cajaSesion,
  gastosCaja,
  movimientosVentas,
  onAbrirCaja,
  onRegistrarGasto,
  onCerrarCaja,
}: CajaViewProps) {
  const [fondoInicialInput, setFondoInicialInput] = useState('500');
  const [gastoDesc, setGastoDesc] = useState('');
  const [gastoMonto, setGastoMonto] = useState('50');
  const [cierreObs, setCierreObs] = useState('');
  const [msg, setMsg] = useState<{ text: string; isError: boolean } | null>(null);

  const ventasEfectivo = movimientosVentas
    .filter((m) => !m.metodoPago || m.metodoPago === 'Efectivo')
    .reduce((acc, m) => acc + m.cantidadVendida * m.precioUnitario, 0);

  const ventasTarjeta = movimientosVentas
    .filter((m) => m.metodoPago === 'Tarjeta')
    .reduce((acc, m) => acc + m.cantidadVendida * m.precioUnitario, 0);

  const totalGastos = gastosCaja.reduce((acc, g) => acc + g.monto, 0);
  const efectivoEsperado = cajaSesion.fondoInicial + ventasEfectivo - totalGastos;

  const handleAbrirSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const fondo = Number(fondoInicialInput);
    if (!Number.isFinite(fondo) || fondo < 0) {
      setMsg({ text: 'Ingresa un fondo de caja inicial válido.', isError: true });
      return;
    }
    onAbrirCaja(fondo);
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
    onCerrarCaja(cierreObs.trim() || 'Cierre de caja estándar sin novedades.');
    setMsg({ text: 'Caja cerrada y arqueo guardado correctamente.', isError: false });
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
          Control de Caja y Arqueo
        </h1>
        <p className="text-sm text-slate-500 mt-0.5">
          Administra la apertura de caja con fondo inicial, gastos de caja chica, ventas en efectivo y tarjeta, y arqueo de cierre.
        </p>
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
            Para iniciar las operaciones del día y registrar ventas en el Punto de Venta, abre la caja indicando tu fondo inicial en efectivo.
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
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-1">
              <div className="text-xs font-semibold text-slate-500">Fondo Inicial</div>
              <div className="text-xl font-bold text-slate-900 tabular-nums">${cajaSesion.fondoInicial.toFixed(2)}</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-1">
              <div className="text-xs font-semibold text-emerald-700">Ventas en Efectivo</div>
              <div className="text-xl font-bold text-emerald-800 tabular-nums">${ventasEfectivo.toFixed(2)}</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-1">
              <div className="text-xs font-semibold text-blue-700">Ventas con Tarjeta</div>
              <div className="text-xl font-bold text-[#0F6CBD] tabular-nums">${ventasTarjeta.toFixed(2)}</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-1">
              <div className="text-xs font-semibold text-amber-700">Gastos / Retiros</div>
              <div className="text-xl font-bold text-amber-800 tabular-nums">${totalGastos.toFixed(2)}</div>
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
                <h4 className="text-xs font-semibold text-slate-700 mb-2">Gastos registrados en el turno ({gastosCaja.length})</h4>
                <div className="space-y-1.5 max-h-40 overflow-y-auto">
                  {gastosCaja.map((g) => (
                    <div key={g.id} className="text-xs flex items-center justify-between p-2 bg-slate-50 rounded">
                      <span className="text-slate-800">{g.descripcion}</span>
                      <span className="font-bold text-red-700 tabular-nums">-${g.monto.toFixed(2)}</span>
                    </div>
                  ))}
                </div>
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
                  <span className="font-semibold tabular-nums">${cajaSesion.fondoInicial.toFixed(2)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">Ventas en Efectivo:</span>
                  <span className="font-semibold tabular-nums">+${ventasEfectivo.toFixed(2)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">Gastos Caja Chica:</span>
                  <span className="font-semibold tabular-nums text-red-600">-${totalGastos.toFixed(2)}</span>
                </div>
                <div className="pt-2 border-t border-slate-200 flex justify-between text-sm font-bold text-slate-900">
                  <span>Efectivo Esperado en Caja:</span>
                  <span className="tabular-nums text-[#0F6CBD]">${efectivoEsperado.toFixed(2)} MXN</span>
                </div>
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
    </div>
  );
}
