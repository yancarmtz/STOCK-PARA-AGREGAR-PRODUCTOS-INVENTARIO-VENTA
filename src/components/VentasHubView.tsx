import { useState } from 'react';
import { Barcode, History, Wallet } from 'lucide-react';
import { CartItem, CajaSesion, GastoCaja, MovimientoVenta, Producto, SalePaymentDetails } from '../types/inventory';
import { PosView } from './PosView';
import { CajaView } from './CajaView';
import { ScannerDeviceInfo } from '../types/scanner';

interface VentasHubViewProps {
  productos: Producto[];
  movimientos: MovimientoVenta[];
  carrito: CartItem[];
  scannerDevices?: ScannerDeviceInfo[];
  abrirPantallaAlEscanear: boolean;
  cajaSesion: CajaSesion;
  gastosCaja: GastoCaja[];
  onToggleAbrirPantalla: () => void;
  onScanCode: (code: string, isHardwareBurst?: boolean) => void;
  onUpdateCartQuantity: (productId: number, delta: number) => string | null;
  onRemoveFromCart: (id: number) => void;
  onClearCart: () => void;
  onCompletarVenta: (items: CartItem[], payment: SalePaymentDetails) => { ok: boolean; message: string };
  onAbrirCaja: (fondo: number) => void;
  onRegistrarGasto: (descripcion: string, monto: number) => void;
  onCerrarCaja: (obs: string) => void;
}

export function VentasHubView({
  productos,
  movimientos,
  carrito,
  scannerDevices = [],
  abrirPantallaAlEscanear,
  cajaSesion,
  gastosCaja,
  onToggleAbrirPantalla,
  onScanCode,
  onUpdateCartQuantity,
  onRemoveFromCart,
  onClearCart,
  onCompletarVenta,
  onAbrirCaja,
  onRegistrarGasto,
  onCerrarCaja,
}: VentasHubViewProps) {
  const [subTab, setSubTab] = useState<'pos' | 'caja' | 'historial'>('pos');

  return (
    <div className="space-y-4">
      {/* Sub-pestañas superiores amigables */}
      <div className="bg-white border border-slate-200 rounded-lg p-2 flex items-center gap-2">
        <button
          type="button"
          onClick={() => setSubTab('pos')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md transition-colors ${
            subTab === 'pos' ? 'bg-[#0F6CBD] text-white' : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <Barcode className="w-4 h-4" />
          <span>Punto de Venta</span>
        </button>
        <button
          type="button"
          onClick={() => setSubTab('caja')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md transition-colors ${
            subTab === 'caja' ? 'bg-[#0F6CBD] text-white' : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <Wallet className="w-4 h-4" />
          <span>Control de Caja</span>
        </button>
        <button
          type="button"
          onClick={() => setSubTab('historial')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md transition-colors ${
            subTab === 'historial' ? 'bg-[#0F6CBD] text-white' : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <History className="w-4 h-4" />
          <span>Historial de Ventas</span>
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
          movimientosVentas={movimientos}
          onAbrirCaja={onAbrirCaja}
          onRegistrarGasto={onRegistrarGasto}
          onCerrarCaja={onCerrarCaja}
        />
      )}

      {subTab === 'historial' && (
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <h2 className="text-base font-bold text-slate-900">Historial de Ventas Registradas</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">Folio</th>
                  <th className="py-2.5 px-3 font-semibold">Fecha y Hora</th>
                  <th className="py-2.5 px-3 font-semibold">Método de Pago</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Total (MXN)</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Efectivo / Cambio</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Ganancia</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {movimientos.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      No hay ventas registradas aún.
                    </td>
                  </tr>
                ) : (
                  movimientos.map((m) => {
                    const metodo = m.metodoPago || 'Efectivo';
                    return (
                      <tr key={m.id} className="hover:bg-slate-50">
                        <td className="py-3 px-3 font-mono font-bold text-[#0F6CBD]">{m.folioVenta || `V-${m.id}`}</td>
                        <td className="py-3 px-3 text-slate-600 tabular-nums">
                          {new Date(m.fechaHora).toLocaleString('es-MX')}
                        </td>
                        <td className="py-3 px-3 font-medium">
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
                        <td className="py-3 px-3 text-right font-bold text-slate-900 tabular-nums">
                          ${(m.cantidadVendida * m.precioUnitario).toFixed(2)}
                        </td>
                        <td className="py-3 px-3 text-right tabular-nums text-slate-600">
                          {metodo !== 'Efectivo'
                            ? 'Pago exacto'
                            : `Pagó: $${montoForm(m.montoRecibido)} · Cambio: $${montoForm(m.cambioEntregado)}`}
                        </td>
                        <td className="py-3 px-3 text-right font-bold text-emerald-700 tabular-nums">
                          ${m.ganancia.toFixed(2)}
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
  );
}

function montoForm(n?: number) {
  return typeof n === 'number' && Number.isFinite(n) ? n.toFixed(2) : '0.00';
}
