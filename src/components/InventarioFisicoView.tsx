import { useState } from 'react';
import { CheckCircle2, ClipboardCheck, FileSpreadsheet, Plus, Search } from 'lucide-react';
import { InventarioFisicoSesion, Producto } from '../types/inventory';
import { HelpTooltip } from './HelpTooltip';

interface InventarioFisicoViewProps {
  productos: Producto[];
  sesiones: InventarioFisicoSesion[];
  onAplicarAjustesFisicos: (sesion: Omit<InventarioFisicoSesion, 'id' | 'fechaHora'>) => { ok: boolean; message: string };
}

export function InventarioFisicoView({
  productos,
  sesiones,
  onAplicarAjustesFisicos,
}: InventarioFisicoViewProps) {
  const [responsable, setResponsable] = useState('Encargado de Inventarios');
  const [conteoMap, setConteoMap] = useState<Record<number, number>>(() => {
    const initial: Record<number, number> = {};
    productos.forEach((p) => {
      initial[p.id] = p.stockActual;
    });
    return initial;
  });
  const [filtro, setFiltro] = useState('');
  const [msg, setMsg] = useState<{ text: string; isError: boolean } | null>(null);

  const productosFiltrados = productos.filter(
    (p) =>
      p.nombre.toLowerCase().includes(filtro.toLowerCase()) ||
      p.codigoBarras.toLowerCase().includes(filtro.toLowerCase())
  );

  const handleCantidadChange = (prodId: number, val: string) => {
    const num = Math.max(0, parseInt(val, 10) || 0);
    setConteoMap((prev) => ({ ...prev, [prodId]: num }));
  };

  const handleGuardarYAplicar = () => {
    if (productos.length === 0) {
      setMsg({
        text: 'No hay productos registrados en el catálogo para realizar un inventario físico.',
        isError: true,
      });
      return;
    }

    const items = productos.map((p) => ({
      productoId: p.id,
      stockSistema: p.stockActual,
      stockFisico: conteoMap[p.id] ?? p.stockActual,
    }));

    const res = onAplicarAjustesFisicos({
      responsable: responsable.trim() || 'Encargado',
      estado: 'Aplicada',
      items,
    });

    setMsg({ text: res.message, isError: !res.ok });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
              Inventarios Físicos y Conteos
            </h1>
            <HelpTooltip
              title="Inventario Físico"
              description="Sirve para comparar lo que dice el sistema contra lo que realmente cuentas en tu tienda o bodega, detectar sobrantes o faltantes y ajustar el stock en un solo paso."
              example="El sistema marca 20 bolsas pero al contar encuentras 18: capturas 18 en la sesión, ves el faltante (-2) y al aplicarlo el inventario queda cuadrado."
            />
          </div>
          <p className="text-sm text-slate-500 mt-0.5">
            Crea sesiones de conteo físico, compara contra el stock del sistema, detecta sobrantes y faltantes y aplica ajustes autorizados.
          </p>
        </div>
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

      {/* Nueva sesión de conteo */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
          <div className="flex items-center gap-2">
            <ClipboardCheck className="w-5 h-5 text-[#0F6CBD]" />
            <h2 className="text-base font-bold text-slate-900">Sesión de Conteo Físico Activa</h2>
          </div>
          <div className="flex items-center gap-3">
            <label className="text-xs font-medium text-slate-700">Responsable:</label>
            <input
              type="text"
              value={responsable}
              onChange={(e) => setResponsable(e.target.value)}
              className="px-3 py-1.5 text-xs border border-slate-300 rounded-md"
            />
            <button
              type="button"
              onClick={handleGuardarYAplicar}
              className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-md transition-colors"
            >
              Autorizar y Aplicar Ajustes de Conteo
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative flex-1 max-w-sm">
            <Search className="absolute left-3 top-2.5 w-4 h-4 text-slate-400" />
            <input
              type="text"
              value={filtro}
              onChange={(e) => setFiltro(e.target.value)}
              placeholder="Filtrar productos por nombre o código..."
              className="w-full pl-9 pr-3 py-2 text-xs border border-slate-300 rounded-md"
            />
          </div>
        </div>

        <div className="border border-slate-200 rounded-lg overflow-hidden">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="py-2.5 px-3 font-semibold">Código</th>
                <th className="py-2.5 px-3 font-semibold">Producto</th>
                <th className="py-2.5 px-3 font-semibold">Categoría</th>
                <th className="py-2.5 px-3 text-right font-semibold">Stock Sistema</th>
                <th className="py-2.5 px-3 text-right font-semibold">Conteo Físico</th>
                <th className="py-2.5 px-3 text-right font-semibold">Diferencia</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {productosFiltrados.map((prod) => {
                const fisico = conteoMap[prod.id] ?? prod.stockActual;
                const diff = fisico - prod.stockActual;
                return (
                  <tr key={prod.id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-3 font-mono text-slate-700">{prod.codigoBarras}</td>
                    <td className="py-2.5 px-3 font-medium text-slate-900">{prod.nombre}</td>
                    <td className="py-2.5 px-3 text-slate-600">{prod.categoria}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums font-semibold">{prod.stockActual}</td>
                    <td className="py-2.5 px-3 text-right">
                      <input
                        type="number"
                        min="0"
                        value={fisico}
                        onChange={(e) => handleCantidadChange(prod.id, e.target.value)}
                        className="w-20 px-2.5 py-1 text-xs text-right font-bold tabular-nums border border-slate-300 rounded focus:ring-2 focus:ring-[#0F6CBD]"
                      />
                    </td>
                    <td
                      className={`py-2.5 px-3 text-right tabular-nums font-bold ${
                        diff > 0
                          ? 'text-emerald-700'
                          : diff < 0
                            ? 'text-red-700'
                            : 'text-slate-500'
                      }`}
                    >
                      {diff > 0 ? `+${diff} (Sobrante)` : diff < 0 ? `${diff} (Faltante)` : '0 (Exacto)'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Historial de sesiones */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
        <h2 className="text-sm font-bold text-slate-900">Historial de Inventarios Físicos Aplicados ({sesiones.length})</h2>
        <div className="space-y-2">
          {sesiones.length === 0 ? (
            <p className="text-xs text-slate-500">No hay sesiones de inventario físico aplicadas todavía.</p>
          ) : (
            sesiones.map((s) => (
              <div key={s.id} className="p-3 bg-slate-50 border border-slate-200 rounded-md flex items-center justify-between">
                <div>
                  <div className="text-xs font-bold text-slate-900">
                    Sesión #{s.id} · {new Date(s.fechaHora).toLocaleString('es-MX')}
                  </div>
                  <div className="text-[11px] text-slate-600">
                    Responsable: {s.responsable} · {s.items.length} productos auditados
                  </div>
                </div>
                <span className="px-2 py-1 text-[11px] font-semibold bg-emerald-100 text-emerald-800 rounded">
                  {s.estado}
                </span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
