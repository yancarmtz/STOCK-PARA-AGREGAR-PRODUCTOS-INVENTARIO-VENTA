import { useEffect, useState } from 'react';
import { Building2, Plus, ShoppingCart, CheckCircle2, Phone, Mail, MapPin } from 'lucide-react';
import { Compra, Producto, Proveedor } from '../types/inventory';
import { HelpTooltip } from './HelpTooltip';

interface ProveedoresViewProps {
  proveedores: Proveedor[];
  compras: Compra[];
  productos: Producto[];
  onSaveProveedor: (prov: Omit<Proveedor, 'id'>, editingId?: number) => void;
  onRegistrarCompra: (compra: Omit<Compra, 'id' | 'fechaHora'>) => { ok: boolean; message: string };
}

export function ProveedoresView({
  proveedores,
  compras,
  productos,
  onSaveProveedor,
  onRegistrarCompra,
}: ProveedoresViewProps) {
  const [tab, setTab] = useState<'proveedores' | 'compras' | 'nueva'>('proveedores');

  const [nombreComercial, setNombreComercial] = useState('');
  const [razonSocial, setRazonSocial] = useState('');
  const [rfc, setRfc] = useState('');
  const [telefono, setTelefono] = useState('');
  const [correo, setCorreo] = useState('');
  const [direccion, setDireccion] = useState('');
  const [editingProvId, setEditingProvId] = useState<number | undefined>(undefined);

  // Nueva compra form
  const [compraProveedorId, setCompraProveedorId] = useState<number>(proveedores[0]?.id ?? 0);
  const [compraItems, setCompraItems] = useState<Array<{ productoId: number; cantidad: number; costoUnitario: number }>>([]);
  const [selectedProdId, setSelectedProdId] = useState<number>(productos[0]?.id ?? 0);
  const [cantidadCompra, setCantidadCompra] = useState('10');
  const [costoCompra, setCostoCompra] = useState('0');
  const [msg, setMsg] = useState<{ text: string; isError: boolean } | null>(null);

  useEffect(() => {
    if (proveedores.length > 0 && !proveedores.some((p) => p.id === compraProveedorId)) {
      setCompraProveedorId(proveedores[0].id);
    }
  }, [proveedores, compraProveedorId]);

  useEffect(() => {
    if (productos.length > 0 && !productos.some((p) => p.id === selectedProdId)) {
      setSelectedProdId(productos[0].id);
    }
  }, [productos, selectedProdId]);

  const handleSaveProvSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!nombreComercial.trim()) {
      setMsg({ text: 'El nombre comercial del proveedor es obligatorio.', isError: true });
      return;
    }
    onSaveProveedor(
      {
        nombreComercial: nombreComercial.trim(),
        razonSocial: razonSocial.trim(),
        rfc: rfc.trim().toUpperCase(),
        telefono: telefono.trim(),
        correo: correo.trim(),
        direccion: direccion.trim(),
        activo: true,
      },
      editingProvId
    );
    setNombreComercial('');
    setRazonSocial('');
    setRfc('');
    setTelefono('');
    setCorreo('');
    setDireccion('');
    setEditingProvId(undefined);
    setMsg({ text: 'Proveedor guardado correctamente.', isError: false });
  };

  const handleAddCompraItem = () => {
    if (productos.length === 0) {
      setMsg({ text: 'No hay productos registrados en el catálogo para agregar a la compra.', isError: true });
      return;
    }
    const prod = productos.find((p) => p.id === Number(selectedProdId));
    if (!prod) {
      setMsg({ text: 'Selecciona un producto válido para la orden de compra.', isError: true });
      return;
    }
    const qty = Number(cantidadCompra);
    if (!Number.isFinite(qty) || qty <= 0) {
      setMsg({ text: 'La cantidad de compra debe ser mayor a 0.', isError: true });
      return;
    }
    const costo = costoCompra.trim() === '' ? prod.precioCosto : Number(costoCompra);
    if (!Number.isFinite(costo) || costo < 0) {
      setMsg({ text: 'El costo unitario no puede ser negativo.', isError: true });
      return;
    }

    setMsg(null);
    setCompraItems((prev) => {
      const existing = prev.find((i) => i.productoId === prod.id);
      if (existing) {
        return prev.map((i) =>
          i.productoId === prod.id
            ? { ...i, cantidad: i.cantidad + Math.floor(qty), costoUnitario: costo }
            : i
        );
      }
      return [...prev, { productoId: prod.id, cantidad: Math.floor(qty), costoUnitario: costo }];
    });
  };

  const handleFinalizarCompra = () => {
    if (proveedores.length === 0 || !proveedores.some((p) => p.id === Number(compraProveedorId))) {
      setMsg({ text: 'Registra o selecciona un proveedor válido antes de confirmar la compra.', isError: true });
      return;
    }
    if (compraItems.length === 0) {
      setMsg({ text: 'Agrega al menos un producto a la orden de compra.', isError: true });
      return;
    }
    const res = onRegistrarCompra({
      folio: `OC-${Math.floor(10000 + Math.random() * 90000)}`,
      proveedorId: Number(compraProveedorId),
      total: compraItems.reduce((acc, item) => acc + item.cantidad * item.costoUnitario, 0),
      estado: 'Recibida',
      items: compraItems,
    });
    setMsg({ text: res.message, isError: !res.ok });
    if (res.ok) {
      setCompraItems([]);
      setTab('compras');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
              Proveedores y Compras
            </h1>
            <HelpTooltip
              title="Proveedores y Compras"
              description="Guarda los datos de tus proveedores y registra las compras de mercancía que te llegan para que las existencias de cada producto se sumen automáticamente al inventario."
              example="Llega un pedido de 'Distribuidora López' con 30 paquetes de vasos: registras la compra y al guardarla el stock sube automáticamente en +30."
            />
          </div>
          <p className="text-sm text-slate-500 mt-0.5">
            Administra tus proveedores comerciales y registra órdenes de compra con recepción automática de existencias.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setTab('proveedores')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-md transition-colors ${
              tab === 'proveedores' ? 'bg-[#0F6CBD] text-white' : 'bg-white text-slate-700 border border-slate-300'
            }`}
          >
            Proveedores ({proveedores.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('compras')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-md transition-colors ${
              tab === 'compras' ? 'bg-[#0F6CBD] text-white' : 'bg-white text-slate-700 border border-slate-300'
            }`}
          >
            Historial de Compras ({compras.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('nueva')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors ${
              tab === 'nueva' ? 'bg-[#0F6CBD] text-white' : 'bg-emerald-600 text-white hover:bg-emerald-700'
            }`}
          >
            <Plus className="w-3.5 h-3.5" />
            Registrar Compra
          </button>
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

      {tab === 'proveedores' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Formulario Proveedor */}
          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <h2 className="text-sm font-bold text-slate-900 mb-3">
              {editingProvId ? 'Editar Proveedor' : 'Nuevo Proveedor'}
            </h2>
            <form onSubmit={handleSaveProvSubmit} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Nombre Comercial *</label>
                <input
                  type="text"
                  value={nombreComercial}
                  onChange={(e) => setNombreComercial(e.target.value)}
                  placeholder="Ej. Distribuidora Unicel del Centro"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Razón Social</label>
                <input
                  type="text"
                  value={razonSocial}
                  onChange={(e) => setRazonSocial(e.target.value)}
                  placeholder="Ej. Comercializadora SA de CV"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">RFC</label>
                  <input
                    type="text"
                    value={rfc}
                    onChange={(e) => setRfc(e.target.value)}
                    placeholder="XAXX010101000"
                    className="w-full px-3 py-2 text-xs font-mono uppercase border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Teléfono</label>
                  <input
                    type="text"
                    value={telefono}
                    onChange={(e) => setTelefono(e.target.value)}
                    placeholder="5512345678"
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Correo Electrónico</label>
                <input
                  type="email"
                  value={correo}
                  onChange={(e) => setCorreo(e.target.value)}
                  placeholder="ventas@proveedor.com"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Dirección</label>
                <input
                  type="text"
                  value={direccion}
                  onChange={(e) => setDireccion(e.target.value)}
                  placeholder="Calle, Colonia, Ciudad"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                />
              </div>
              <div className="flex gap-2 pt-2">
                <button
                  type="submit"
                  className="flex-1 py-2 text-xs font-semibold text-white bg-[#0F6CBD] hover:bg-[#0c5aa1] rounded-md"
                >
                  {editingProvId ? 'Actualizar' : 'Guardar Proveedor'}
                </button>
                {editingProvId && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingProvId(undefined);
                      setNombreComercial('');
                      setRazonSocial('');
                      setRfc('');
                      setTelefono('');
                      setCorreo('');
                      setDireccion('');
                    }}
                    className="px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-md"
                  >
                    Cancelar
                  </button>
                )}
              </div>
            </form>
          </div>

          {/* Listado Proveedores */}
          <div className="lg:col-span-2 bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 text-sm font-bold text-slate-900">
              Directorio de Proveedores ({proveedores.length})
            </div>
            <div className="divide-y divide-slate-100 max-h-[500px] overflow-y-auto">
              {proveedores.map((p) => (
                <div key={p.id} className="p-4 flex flex-wrap items-center justify-between gap-3 hover:bg-slate-50">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <Building2 className="w-4 h-4 text-[#0F6CBD]" />
                      <span className="text-sm font-semibold text-slate-900">{p.nombreComercial}</span>
                      <span className="text-xs font-mono bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded">
                        {p.rfc || 'S/RFC'}
                      </span>
                    </div>
                    <div className="text-xs text-slate-600 flex flex-wrap items-center gap-3">
                      {p.telefono && (
                        <span className="inline-flex items-center gap-1">
                          <Phone className="w-3 h-3 text-slate-400" />
                          {p.telefono}
                        </span>
                      )}
                      {p.correo && (
                        <span className="inline-flex items-center gap-1">
                          <Mail className="w-3 h-3 text-slate-400" />
                          {p.correo}
                        </span>
                      )}
                      {p.direccion && (
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="w-3 h-3 text-slate-400" />
                          {p.direccion}
                        </span>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingProvId(p.id);
                      setNombreComercial(p.nombreComercial);
                      setRazonSocial(p.razonSocial);
                      setRfc(p.rfc);
                      setTelefono(p.telefono);
                      setCorreo(p.correo);
                      setDireccion(p.direccion);
                    }}
                    className="px-3 py-1.5 text-xs font-medium text-[#0F6CBD] bg-blue-50 hover:bg-blue-100 rounded"
                  >
                    Editar
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'compras' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 text-sm font-bold text-slate-900">
            Historial de Compras y Recepción de Mercancía ({compras.length})
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-4 font-semibold">Folio</th>
                  <th className="py-2.5 px-4 font-semibold">Fecha y Hora</th>
                  <th className="py-2.5 px-4 font-semibold">Proveedor</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Total (MXN)</th>
                  <th className="py-2.5 px-4 font-semibold text-center">Estado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {compras.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-slate-500">
                      No hay compras registradas aún. Al registrar una compra, el stock se actualiza automáticamente.
                    </td>
                  </tr>
                ) : (
                  compras.map((c) => {
                    const prov = proveedores.find((p) => p.id === c.proveedorId);
                    return (
                      <tr key={c.id} className="hover:bg-slate-50">
                        <td className="py-3 px-4 font-mono font-bold text-[#0F6CBD]">{c.folio}</td>
                        <td className="py-3 px-4 text-slate-600 tabular-nums">
                          {new Date(c.fechaHora).toLocaleString('es-MX')}
                        </td>
                        <td className="py-3 px-4 font-medium text-slate-900">
                          {prov?.nombreComercial || 'Proveedor General'}
                        </td>
                        <td className="py-3 px-4 text-right font-bold text-slate-900 tabular-nums">
                          ${c.total.toFixed(2)}
                        </td>
                        <td className="py-3 px-4 text-center">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-emerald-100 text-emerald-800">
                            {c.estado}
                          </span>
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

      {tab === 'nueva' && (
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4 max-w-3xl mx-auto">
          <div className="flex items-center gap-2 border-b border-slate-200 pb-3">
            <ShoppingCart className="w-5 h-5 text-[#0F6CBD]" />
            <h2 className="text-base font-bold text-slate-900">Registrar Compra y Recepción de Mercancía</h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Seleccionar Proveedor</label>
              <select
                value={compraProveedorId}
                onChange={(e) => setCompraProveedorId(Number(e.target.value))}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
              >
                {proveedores.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nombreComercial} ({p.rfc || 'S/RFC'})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-3">
            <h3 className="text-xs font-bold text-slate-800">Agregar productos a la orden</h3>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <div className="md:col-span-2">
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Producto</label>
                <select
                  value={selectedProdId}
                  onChange={(e) => setSelectedProdId(Number(e.target.value))}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white font-mono"
                >
                  {productos.map((prod) => (
                    <option key={prod.id} value={prod.id}>
                      {prod.codigoBarras} · {prod.nombre} (Stock: {prod.stockActual})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Cantidad</label>
                <input
                  type="number"
                  min="1"
                  value={cantidadCompra}
                  onChange={(e) => setCantidadCompra(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md tabular-nums"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Costo Unitario</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={costoCompra}
                  onChange={(e) => setCostoCompra(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md tabular-nums"
                />
              </div>
            </div>
            <button
              type="button"
              onClick={handleAddCompraItem}
              className="px-3.5 py-2 text-xs font-semibold text-white bg-[#0F6CBD] hover:bg-[#0c5aa1] rounded-md"
            >
              Agregar a la Orden
            </button>
          </div>

          {compraItems.length > 0 && (
            <div className="border border-slate-200 rounded-lg overflow-hidden">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-100 text-slate-700">
                  <tr>
                    <th className="py-2 px-3">Producto</th>
                    <th className="py-2 px-3 text-right">Cantidad</th>
                    <th className="py-2 px-3 text-right">Costo Unit.</th>
                    <th className="py-2 px-3 text-right">Subtotal</th>
                    <th className="py-2 px-3 text-right"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {compraItems.map((item) => {
                    const prod = productos.find((p) => p.id === item.productoId);
                    return (
                      <tr key={item.productoId}>
                        <td className="py-2 px-3 font-medium text-slate-900">{prod?.nombre}</td>
                        <td className="py-2 px-3 text-right tabular-nums">{item.cantidad}</td>
                        <td className="py-2 px-3 text-right tabular-nums">${item.costoUnitario.toFixed(2)}</td>
                        <td className="py-2 px-3 text-right tabular-nums font-bold">
                          ${(item.cantidad * item.costoUnitario).toFixed(2)}
                        </td>
                        <td className="py-2 px-3 text-right">
                          <button
                            type="button"
                            onClick={() =>
                              setCompraItems((prev) => prev.filter((x) => x.productoId !== item.productoId))
                            }
                            className="text-[11px] font-semibold text-red-600 hover:underline"
                          >
                            Quitar
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <div className="p-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between">
                <span className="text-xs font-bold text-slate-800">
                  Total Compra: $
                  {compraItems.reduce((acc, i) => acc + i.cantidad * i.costoUnitario, 0).toFixed(2)} MXN
                </span>
                <button
                  type="button"
                  onClick={handleFinalizarCompra}
                  className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-md"
                >
                  Confirmar y Actualizar Stock Automáticamente
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
