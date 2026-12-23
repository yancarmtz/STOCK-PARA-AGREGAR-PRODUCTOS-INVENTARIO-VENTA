import { useEffect, useState } from 'react';
import { ArrowLeftRight, CheckCircle2, History, Plus } from 'lucide-react';
import { MovimientoStock, Producto, TipoMovimientoStock } from '../types/inventory';
import { HelpTooltip } from './HelpTooltip';

interface MovimientosStockViewProps {
  productos: Producto[];
  movimientosStock: MovimientoStock[];
  onRegistrarMovimiento: (data: {
    productoId: number;
    tipo: TipoMovimientoStock;
    cantidad: number;
    motivo: string;
    almacenOrigen?: string;
    almacenDestino?: string;
  }) => { ok: boolean; message: string };
}

export function MovimientosStockView({
  productos,
  movimientosStock,
  onRegistrarMovimiento,
}: MovimientosStockViewProps) {
  const [productoId, setProductoId] = useState<number>(productos[0]?.id ?? 0);
  const [tipo, setTipo] = useState<TipoMovimientoStock>('Ajuste');
  const [cantidad, setCantidad] = useState('1');
  const [motivo, setMotivo] = useState('');
  const [almacenOrigen, setAlmacenOrigen] = useState('Almacén Principal');
  const [almacenDestino, setAlmacenDestino] = useState('Tienda Sucursal');
  const [msg, setMsg] = useState<{ text: string; isError: boolean } | null>(null);

  useEffect(() => {
    if (productos.length > 0 && !productos.some((p) => p.id === productoId)) {
      setProductoId(productos[0].id);
    }
  }, [productos, productoId]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (productos.length === 0) {
      setMsg({ text: 'No hay productos en el catálogo para registrar movimientos.', isError: true });
      return;
    }
    if (!motivo.trim()) {
      setMsg({ text: 'El motivo del movimiento es obligatorio.', isError: true });
      return;
    }
    const qty = Number(cantidad);
    if (!Number.isFinite(qty) || qty < 0 || (tipo !== 'Ajuste' && qty <= 0)) {
      setMsg({
        text:
          tipo === 'Ajuste'
            ? 'Ingresa una cantidad válida mayor o igual a 0.'
            : 'Ingresa una cantidad válida mayor a 0.',
        isError: true,
      });
      return;
    }

    const res = onRegistrarMovimiento({
      productoId: Number(productoId),
      tipo,
      cantidad: Math.floor(qty),
      motivo: motivo.trim(),
      almacenOrigen: tipo === 'Traspaso' ? almacenOrigen : undefined,
      almacenDestino: tipo === 'Traspaso' ? almacenDestino : undefined,
    });

    setMsg({ text: res.message, isError: !res.ok });
    if (res.ok) {
      setMotivo('');
      setCantidad('1');
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <div className="flex items-center gap-2">
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
            Control de Existencias y Kardex
          </h1>
          <HelpTooltip
            title="Movimientos / Kardex"
            description="Lleva la bitácora detallada de cada entrada, salida, ajuste, devolución o traspaso que modifica tus existencias sin pasar por una venta normal."
            example="Si se dañan 2 piezas de un producto, registras una 'Salida' por merma con el motivo y el stock se descuenta dejando rastro de quién y cuándo lo hizo."
          />
        </div>
        <p className="text-sm text-slate-500 mt-0.5">
          Registra entradas, salidas, ajustes de inventario, devoluciones y traspasos entre almacenes con bitácora auditable.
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

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Formulario */}
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h2 className="text-sm font-bold text-slate-900 mb-3 flex items-center gap-2">
            <ArrowLeftRight className="w-4 h-4 text-[#0F6CBD]" />
            <span>Registrar Movimiento de Stock</span>
          </h2>
          <form onSubmit={handleSubmit} className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Producto</label>
              <select
                value={productoId}
                onChange={(e) => setProductoId(Number(e.target.value))}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white font-mono"
              >
                {productos.map((prod) => (
                  <option key={prod.id} value={prod.id}>
                    {prod.codigoBarras} · {prod.nombre} (Dispo: {prod.stockActual})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Tipo de Movimiento</label>
              <select
                value={tipo}
                onChange={(e) => setTipo(e.target.value as TipoMovimientoStock)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white font-semibold"
              >
                <option value="Entrada">Entrada de mercancía</option>
                <option value="Salida">Salida / Merma / Consumo</option>
                <option value="Ajuste">Ajuste de inventario físico</option>
                <option value="Devolucion">Devolución de cliente</option>
                <option value="Traspaso">Traspaso entre almacenes</option>
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Cantidad</label>
                <input
                  type="number"
                  min="1"
                  value={cantidad}
                  onChange={(e) => setCantidad(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md tabular-nums"
                />
              </div>
            </div>

            {tipo === 'Traspaso' && (
              <div className="grid grid-cols-2 gap-2 bg-slate-50 p-2.5 rounded-md border border-slate-200">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Almacén Origen</label>
                  <input
                    type="text"
                    value={almacenOrigen}
                    onChange={(e) => setAlmacenOrigen(e.target.value)}
                    className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Almacén Destino</label>
                  <input
                    type="text"
                    value={almacenDestino}
                    onChange={(e) => setAlmacenDestino(e.target.value)}
                    className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Motivo / Justificación *</label>
              <input
                type="text"
                value={motivo}
                onChange={(e) => setMotivo(e.target.value)}
                placeholder="Ej. Conteo físico mensual, mercancía dañada, etc."
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
              />
            </div>

            <button
              type="submit"
              className="w-full mt-2 inline-flex items-center justify-center gap-1.5 py-2.5 text-xs font-semibold text-white bg-[#0F6CBD] hover:bg-[#0c5aa1] rounded-md transition-colors"
            >
              <Plus className="w-4 h-4" />
              Aplicar Movimiento de Stock
            </button>
          </form>
        </div>

        {/* Historial / Kardex */}
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-lg overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <History className="w-4 h-4 text-[#0F6CBD]" />
              <span>Historial de Movimientos de Inventario ({movimientosStock.length})</span>
            </h2>
          </div>
          <div className="overflow-x-auto flex-1 max-h-[520px]">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">Fecha y Hora</th>
                  <th className="py-2.5 px-3 font-semibold">Tipo</th>
                  <th className="py-2.5 px-3 font-semibold">Producto</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Cant.</th>
                  <th className="py-2.5 px-3 font-semibold">Motivo / Detalle</th>
                  <th className="py-2.5 px-3 font-semibold">Responsable</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {movimientosStock.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      No hay movimientos registrados aún.
                    </td>
                  </tr>
                ) : (
                  movimientosStock.map((m) => {
                    const prod = productos.find((p) => p.id === m.productoId);
                    const isEntrada = m.tipo === 'Entrada' || m.tipo === 'Devolucion';
                    return (
                      <tr key={m.id} className="hover:bg-slate-50">
                        <td className="py-3 px-3 text-slate-600 tabular-nums">
                          {new Date(m.fechaHora).toLocaleString('es-MX')}
                        </td>
                        <td className="py-3 px-3 font-semibold">
                          <span
                            className={`px-2 py-0.5 rounded text-[11px] ${
                              isEntrada ? 'bg-emerald-100 text-emerald-800' : 'bg-blue-100 text-[#0F6CBD]'
                            }`}
                          >
                            {m.tipo}
                          </span>
                        </td>
                        <td className="py-3 px-3 font-medium text-slate-900">
                          {prod?.nombre || `Producto #${m.productoId}`}
                        </td>
                        <td className={`py-3 px-3 text-right font-bold tabular-nums ${isEntrada ? 'text-emerald-700' : 'text-slate-800'}`}>
                          {isEntrada ? `+${m.cantidad}` : `-${m.cantidad}`}
                        </td>
                        <td className="py-3 px-3 text-slate-700">
                          {m.motivo}
                          {m.almacenOrigen && (
                            <div className="text-[11px] text-slate-400">
                              {m.almacenOrigen} → {m.almacenDestino}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3 text-slate-600">{m.usuario}</td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
