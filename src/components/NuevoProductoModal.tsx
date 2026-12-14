import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ImagePlus,
  Upload,
  X,
} from 'lucide-react';
import { Producto } from '../types/inventory';
import { GRUPOS_CATEGORIAS, TODAS_LAS_CATEGORIAS } from '../data/categories';

interface NuevoProductoModalProps {
  initialCode: string;
  mobilePhotoEvent?: { dataUrl: string; barcode?: string; fileName?: string; seq: number } | null;
  onConsumeMobilePhoto?: () => void;
  onClose: () => void;
  onSave: (
    producto: Omit<Producto, 'id' | 'vendidosTotales'>
  ) => { ok: boolean; message?: string } | void;
}

export function NuevoProductoModal({
  initialCode,
  mobilePhotoEvent,
  onConsumeMobilePhoto,
  onClose,
  onSave,
}: NuevoProductoModalProps) {
  const [codigoBarras, setCodigoBarras] = useState(initialCode);
  const [nombre, setNombre] = useState('');
  const [categoria, setCategoria] = useState(TODAS_LAS_CATEGORIAS[0]);
  const [categoriaPersonalizada, setCategoriaPersonalizada] = useState(false);
  const [precioCosto, setPrecioCosto] = useState('0');
  const [precioVenta, setPrecioVenta] = useState('0');
  const [stockActual, setStockActual] = useState('10');
  const [stockMinimo, setStockMinimo] = useState('5');
  const [stockMaximo, setStockMaximo] = useState('50');
  const [rutaFoto, setRutaFoto] = useState<string | null>(null);

  const [mensaje, setMensaje] = useState<string | null>(null);
  const [esError, setEsError] = useState(false);

  const nombreInputRef = useRef<HTMLInputElement | null>(null);
  const lastPhotoSeqRef = useRef<number>(0);
  const onConsumeMobilePhotoRef = useRef(onConsumeMobilePhoto);
  onConsumeMobilePhotoRef.current = onConsumeMobilePhoto;

  useEffect(() => {
    if (!mobilePhotoEvent?.dataUrl) return;
    if (mobilePhotoEvent.seq === lastPhotoSeqRef.current) return;
    lastPhotoSeqRef.current = mobilePhotoEvent.seq;
    setRutaFoto(mobilePhotoEvent.dataUrl);
    setMensaje('Foto tomada desde el celular agregada automáticamente.');
    setEsError(false);
    onConsumeMobilePhotoRef.current?.();
  }, [mobilePhotoEvent]);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setRutaFoto(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!codigoBarras.trim() || !nombre.trim()) {
      setMensaje('El código de barras y el nombre son obligatorios.');
      setEsError(true);
      return;
    }

    const minVal = Math.max(0, Math.floor(Number(stockMinimo) || 0));
    const maxVal = Math.max(minVal, Math.floor(Number(stockMaximo) || 0));

    const res = onSave({
      codigoBarras: codigoBarras.trim(),
      nombre: nombre.trim(),
      categoria: categoria.trim() || 'Abarrotes y General',
      precioCosto: Math.max(0, Number(precioCosto) || 0),
      precioVenta: Math.max(0, Number(precioVenta) || 0),
      stockActual: Math.max(0, Math.floor(Number(stockActual) || 0)),
      stockMinimo: minVal,
      stockMaximo: maxVal,
      rutaFoto,
    });
    if (res && !res.ok) {
      setMensaje(res.message || 'No se pudo guardar el producto.');
      setEsError(true);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-xl shadow-xl overflow-hidden my-auto">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Producto No Registrado</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              El código escaneado no existe en la base de datos local
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900"
            aria-label="Cerrar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4 max-h-[82vh] overflow-y-auto">
          {/* Mensaje explícito de producto no existente */}
          <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-red-900">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <div className="text-xs leading-relaxed">
                <p className="font-semibold">
                  El producto con código{' '}
                  <span className="font-mono underline">{codigoBarras || '(vacío)'}</span> no
                  existe en la base de datos.
                </p>
                <p className="text-red-700 mt-0.5">
                  Completa los datos manualmente abajo para registrarlo de forma 100% local.
                </p>
              </div>
            </div>
          </div>

          {mensaje && (
            <div
              className={`text-xs px-3 py-2 rounded-md border flex items-center gap-2 ${
                esError
                  ? 'bg-amber-50 border-amber-200 text-amber-800'
                  : 'bg-blue-50 border-blue-200 text-[#0F6CBD]'
              }`}
            >
              <span>{mensaje}</span>
            </div>
          )}

          {/* Formulario completamente editable */}
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Código de barras (editable)
            </label>
            <input
              type="text"
              value={codigoBarras}
              onChange={(e) => setCodigoBarras(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0F6CBD]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Nombre *</label>
              <input
                ref={nombreInputRef}
                type="text"
                required
                value={nombre}
                onChange={(e) => setNombre(e.target.value)}
                placeholder="Ej. Vasos desechables #8"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0F6CBD]"
              />
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-medium text-slate-700">Categoría</label>
                <button
                  type="button"
                  onClick={() => setCategoriaPersonalizada((prev) => !prev)}
                  className="text-[11px] font-medium text-[#0F6CBD] hover:underline"
                >
                  {categoriaPersonalizada ? 'Usar lista' : 'Escribir otra categoría'}
                </button>
              </div>
              {categoriaPersonalizada ? (
                <input
                  type="text"
                  value={categoria}
                  onChange={(e) => setCategoria(e.target.value)}
                  placeholder="Ej. Artículos de temporada"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0F6CBD]"
                />
              ) : (
                <select
                  value={TODAS_LAS_CATEGORIAS.includes(categoria) ? categoria : TODAS_LAS_CATEGORIAS[0]}
                  onChange={(e) => setCategoria(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0F6CBD]"
                >
                  {GRUPOS_CATEGORIAS.map((grp) => (
                    <optgroup key={grp.grupo} label={grp.grupo}>
                      {grp.items.map((item) => (
                        <option key={item} value={item}>
                          {item}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              )}
            </div>
          </div>

          <div className="space-y-2">
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Costo (MXN)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={precioCosto}
                  onChange={(e) => setPrecioCosto(e.target.value)}
                  className="w-full px-3 py-2 text-sm tabular-nums border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0F6CBD]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Venta (MXN)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={precioVenta}
                  onChange={(e) => setPrecioVenta(e.target.value)}
                  className="w-full px-3 py-2 text-sm tabular-nums border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0F6CBD]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Stock Inicial</label>
                <input
                  type="number"
                  min="0"
                  value={stockActual}
                  onChange={(e) => setStockActual(e.target.value)}
                  className="w-full px-3 py-2 text-sm tabular-nums border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0F6CBD]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Stock Mín.</label>
                <input
                  type="number"
                  min="0"
                  value={stockMinimo}
                  onChange={(e) => setStockMinimo(e.target.value)}
                  className="w-full px-3 py-2 text-sm tabular-nums border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0F6CBD]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Stock Máx.</label>
                <input
                  type="number"
                  min="0"
                  value={stockMaximo}
                  onChange={(e) => setStockMaximo(e.target.value)}
                  className="w-full px-3 py-2 text-sm tabular-nums border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0F6CBD]"
                />
              </div>
            </div>
            <p className="text-[11px] text-slate-500">
              Todos los campos se pueden editar antes de guardar o después en Inventario o Excel.
            </p>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Imagen del producto (haz clic en el recuadro para agregar o cambiar)
            </label>
            <div className="flex items-center gap-4">
              <label
                className="w-24 h-24 rounded-lg border-2 border-dashed border-slate-300 hover:border-[#0F6CBD] bg-slate-50 hover:bg-blue-50/40 flex flex-col items-center justify-center cursor-pointer overflow-hidden transition-colors shrink-0 p-1"
                title="Haz clic para agregar o cambiar la imagen"
              >
                {rutaFoto ? (
                  <img
                    src={rutaFoto}
                    alt={nombre || 'Producto nuevo'}
                    className="w-full h-full object-contain"
                  />
                ) : (
                  <div className="flex items-center justify-center text-slate-500">
                    <ImagePlus className="w-6 h-6 text-[#0F6CBD]" />
                  </div>
                )}
                <input type="file" accept="image/*" onChange={handleFileUpload} className="hidden" />
              </label>

              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  {rutaFoto ? 'Cambiar foto desde PC' : 'Cargar foto desde PC'}
                  <input type="file" accept="image/*" onChange={handleFileUpload} className="hidden" />
                </label>
                {rutaFoto && (
                  <button
                    type="button"
                    onClick={() => setRutaFoto(null)}
                    className="px-2.5 py-2 text-xs text-slate-600 hover:text-red-600 hover:bg-red-50 border border-slate-200 rounded-md"
                  >
                    Quitar foto
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-sm font-medium text-white bg-[#0F6CBD] rounded-md hover:bg-[#0c5aa1]"
            >
              Guardar y Agregar
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
