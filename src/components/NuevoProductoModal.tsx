import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ImagePlus,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { DesktopPhotoContextPayload, Producto } from '../types/inventory';
import { GRUPOS_CATEGORIAS, TODAS_LAS_CATEGORIAS } from '../data/categories';
import { ProductThumbnail } from './ProductThumbnail';
import { InlineMobileQrCard } from './InlineMobileQrCard';

export interface UnsavedModalScanNotice {
  scannedCode: string;
  sameCode: boolean;
  existingProductName?: string;
  sourceLabel: string;
  seq: number;
}

interface NuevoProductoModalProps {
  initialCode: string;
  mobilePhotoEvent?: { dataUrl: string; barcode?: string; fileName?: string; seq: number } | null;
  onConsumeMobilePhoto?: () => void;
  onSyncBarcodeToMobile?: (payload: {
    barcode: string;
    nombre?: string;
    found?: boolean;
    hasPhoto?: boolean;
    photoRemoved?: boolean;
    source?: string;
    requestPhoto?: boolean;
  }) => void;
  unsavedScanNotice?: UnsavedModalScanNotice | null;
  onDismissUnsavedScanNotice?: () => void;
  onSwitchToScannedCode?: (scannedCode: string, sourceLabel: string) => void;
  onAddExistingProduct?: (producto: Producto) => void;
  onPhotoContextChange?: (ctx: DesktopPhotoContextPayload) => void;
  onClose: () => void;
  onSave: (
    producto: Omit<Producto, 'id' | 'vendidosTotales'>
  ) => { ok: boolean; message?: string; existingProduct?: Producto } | void;
}

export function NuevoProductoModal({
  initialCode,
  mobilePhotoEvent,
  onConsumeMobilePhoto,
  onSyncBarcodeToMobile,
  unsavedScanNotice,
  onDismissUnsavedScanNotice,
  onSwitchToScannedCode,
  onAddExistingProduct,
  onPhotoContextChange,
  onClose,
  onSave,
}: NuevoProductoModalProps) {
  const [codigoBarras, setCodigoBarras] = useState(initialCode);
  const [nombre, setNombre] = useState('');
  const [categoria, setCategoria] = useState(TODAS_LAS_CATEGORIAS[0]);
  const [categoriaPersonalizada, setCategoriaPersonalizada] = useState(false);
  const [especificacion, setEspecificacion] = useState('');
  const [precioCosto, setPrecioCosto] = useState('0');
  const [precioVenta, setPrecioVenta] = useState('0');
  const [stockActual, setStockActual] = useState('10');
  const [stockMinimo, setStockMinimo] = useState('5');
  const [stockMaximo, setStockMaximo] = useState('50');
  const [rutaFoto, setRutaFoto] = useState<string | null>(null);

  const getEspecInfo = (cat: string) => {
    const lower = (cat || '').toLowerCase();
    if (lower.includes('bolsa') || lower.includes('desechable') || lower.includes('envase') || lower.includes('plástico')) {
      return { label: 'Tamaño / Medidas', placeholder: 'Ej. Chica, Mediana, 9x12 cm' };
    }
    if (lower.includes('aluminio') || lower.includes('papel') || lower.includes('rollo') || lower.includes('película')) {
      return { label: 'Metros del rollo', placeholder: 'Ej. 50 metros, 100m' };
    }
    if (lower.includes('abarrotes') || lower.includes('alimento') || lower.includes('bebida') || lower.includes('lácteo') || lower.includes('limpieza') || lower.includes('dulce')) {
      return { label: 'Contenido (Gramos / Litros)', placeholder: 'Ej. 500g, 1L, 250ml, 1kg' };
    }
    return { label: 'Especificación / Presentación', placeholder: 'Ej. Pieza, Caja con 100' };
  };
  const especInfo = getEspecInfo(categoria);

  const [mensaje, setMensaje] = useState<string | null>(null);
  const [esError, setEsError] = useState(false);
  const [duplicateProductMatch, setDuplicateProductMatch] = useState<Producto | null>(null);

  const nombreInputRef = useRef<HTMLInputElement | null>(null);
  const lastPhotoSeqRef = useRef<number>(0);
  const mobilePhotoCountRef = useRef<number>(0);
  const onConsumeMobilePhotoRef = useRef(onConsumeMobilePhoto);
  onConsumeMobilePhotoRef.current = onConsumeMobilePhoto;
  const onPhotoContextChangeRef = useRef(onPhotoContextChange);
  onPhotoContextChangeRef.current = onPhotoContextChange;

  useEffect(() => {
    setCodigoBarras(initialCode);
    setDuplicateProductMatch(null);
  }, [initialCode]);

  useEffect(() => {
    onPhotoContextChangeRef.current?.({
      canAcceptPhoto: true,
      targetType: 'nuevo-modal',
      targetLabel: 'Producto No Registrado',
      productId: null,
      barcode: codigoBarras.trim(),
      productName: nombre.trim(),
      hasPhoto: Boolean(rutaFoto),
    });
  }, [codigoBarras, nombre, rutaFoto]);

  useEffect(() => {
    if (unsavedScanNotice?.sameCode && !nombre.trim()) {
      nombreInputRef.current?.focus();
    }
  }, [unsavedScanNotice, nombre]);

  useEffect(() => {
    if (!mobilePhotoEvent?.dataUrl) return;
    if (mobilePhotoEvent.seq === lastPhotoSeqRef.current) return;
    lastPhotoSeqRef.current = mobilePhotoEvent.seq;
    mobilePhotoCountRef.current += 1;
    setRutaFoto(mobilePhotoEvent.dataUrl);
    setMensaje(
      mobilePhotoCountRef.current > 1
        ? `Foto actualizada desde el celular (#${mobilePhotoCountRef.current}).`
        : 'Foto tomada desde el celular agregada automáticamente.'
    );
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
    setDuplicateProductMatch(null);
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
      modelo: especificacion.trim() || undefined,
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
      if (res.existingProduct) {
        setDuplicateProductMatch(res.existingProduct);
      }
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
          {/* Aviso no destructivo si el usuario pasa el escáner antes de guardar este producto */}
          {unsavedScanNotice && (
            <div
              key={unsavedScanNotice.seq}
              role="alert"
              className="p-3.5 rounded-lg bg-amber-50 border-2 border-amber-400 text-amber-950 space-y-2.5 shadow-xs"
            >
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div className="text-xs leading-relaxed flex-1">
                  <p className="font-bold">
                    {unsavedScanNotice.sameCode
                      ? `Este producto con código ${unsavedScanNotice.scannedCode} aún no se ha guardado`
                      : `Tienes un producto sin guardar (${codigoBarras || initialCode})`}
                  </p>
                  <p className="text-amber-900 mt-0.5">
                    {unsavedScanNotice.sameCode ? (
                      <>
                        Pasaste el escáner ({unsavedScanNotice.sourceLabel}) con el mismo código{' '}
                        <span className="font-mono font-bold">{unsavedScanNotice.scannedCode}</span>
                        , pero todavía no se ha guardado en el catálogo. Completa el nombre y
                        presiona <strong>Guardar y Agregar</strong>.
                      </>
                    ) : unsavedScanNotice.existingProductName ? (
                      <>
                        Se escaneó el código{' '}
                        <span className="font-mono font-bold">{unsavedScanNotice.scannedCode}</span>{' '}
                        (<strong>&ldquo;{unsavedScanNotice.existingProductName}&rdquo;</strong>),
                        pero el producto actual (
                        <span className="font-mono font-bold">{codigoBarras || initialCode}</span>)
                        aún no se ha guardado.
                      </>
                    ) : (
                      <>
                        Se escaneó otro código nuevo (
                        <span className="font-mono font-bold">{unsavedScanNotice.scannedCode}</span>
                        ), pero el producto actual (
                        <span className="font-mono font-bold">{codigoBarras || initialCode}</span>)
                        aún no se ha guardado.
                      </>
                    )}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onDismissUnsavedScanNotice?.();
                    if (!nombre.trim()) {
                      nombreInputRef.current?.focus();
                    }
                  }}
                  className="px-3 py-1.5 rounded-md bg-white hover:bg-amber-100 border border-amber-300 text-xs font-semibold text-amber-950 transition-colors"
                >
                  {unsavedScanNotice.sameCode ? 'Entendido, seguir guardando' : 'Seguir con este producto'}
                </button>
                {!unsavedScanNotice.sameCode && onSwitchToScannedCode && (
                  <button
                    type="button"
                    onClick={() =>
                      onSwitchToScannedCode(
                        unsavedScanNotice.scannedCode,
                        unsavedScanNotice.sourceLabel
                      )
                    }
                    className="px-3 py-1.5 rounded-md bg-[#0F6CBD] hover:bg-[#0c5aa1] text-xs font-semibold text-white transition-colors"
                  >
                    Descartar y abrir {unsavedScanNotice.scannedCode}
                  </button>
                )}
              </div>
            </div>
          )}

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
              className={`text-xs px-3 py-2.5 rounded-md border space-y-2 ${
                esError
                  ? 'bg-amber-50 border-amber-200 text-amber-900'
                  : 'bg-blue-50 border-blue-200 text-[#0F6CBD]'
              }`}
            >
              <div>{mensaje}</div>
              {duplicateProductMatch && onAddExistingProduct && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-amber-200">
                  <span className="font-medium">
                    ¿Deseas agregar otra unidad de &ldquo;{duplicateProductMatch.nombre}&rdquo;?
                  </span>
                  <button
                    type="button"
                    onClick={() => onAddExistingProduct(duplicateProductMatch)}
                    className="px-3 py-1.5 rounded-md bg-[#0F6CBD] hover:bg-[#0c5aa1] text-white text-xs font-semibold transition-colors"
                  >
                    Sí, agregar mismo producto
                  </button>
                </div>
              )}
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

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {especInfo.label}
            </label>
            <input
              type="text"
              value={especificacion}
              onChange={(e) => setEspecificacion(e.target.value)}
              placeholder={especInfo.placeholder}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0F6CBD]"
            />
            <span className="text-[10px] text-slate-500 block mt-0.5">
              Tamaño, medida, metros de rollo o contenido según la categoría seleccionada.
            </span>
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

          <div className="space-y-3">
            <label className="block text-xs font-medium text-slate-700">
              Imagen del producto (haz clic en el recuadro para agregar o cambiar, o escanea el QR con tu celular)
            </label>
            <div className="flex items-center gap-4">
              <label
                data-no-press-blue="true"
                className={`w-24 h-24 rounded-lg border-2 border-dashed border-slate-300 hover:border-[#0F6CBD] bg-slate-50 hover:bg-blue-50/40 flex flex-col items-center justify-center cursor-pointer transition-colors shrink-0 ${
                  rutaFoto ? 'p-0 border-solid border-transparent bg-transparent' : 'p-1 overflow-hidden'
                }`}
                title={rutaFoto ? undefined : 'Haz clic para agregar imagen'}
              >
                {rutaFoto ? (
                  <ProductThumbnail
                    src={rutaFoto}
                    alt={
                      nombre.trim() ||
                      (codigoBarras.trim() ? `Producto nuevo (${codigoBarras.trim()})` : 'Producto nuevo')
                    }
                    size="lg"
                  />
                ) : (
                  <div className="flex items-center justify-center text-slate-500">
                    <ImagePlus className="w-6 h-6 text-[#0F6CBD]" />
                  </div>
                )}
                <input type="file" accept="image/*" onChange={handleFileUpload} className="hidden" />
              </label>

              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md cursor-pointer transition-colors">
                  <Upload className="w-3.5 h-3.5" />
                  {rutaFoto ? 'Cambiar foto desde PC' : 'Cargar foto desde PC'}
                  <input type="file" accept="image/*" onChange={handleFileUpload} className="hidden" />
                </label>
                {rutaFoto && (
                  <button
                    type="button"
                    onClick={() => {
                      setRutaFoto(null);
                      mobilePhotoCountRef.current = 0;
                      setMensaje('Foto quitada. Puedes tomar una nueva desde tu celular o cargarla desde la PC.');
                      setEsError(false);
                      onSyncBarcodeToMobile?.({
                        barcode: codigoBarras.trim(),
                        nombre: nombre.trim(),
                        found: false,
                        hasPhoto: false,
                        photoRemoved: true,
                        source: 'PC (foto eliminada)',
                      });
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-red-700 bg-white hover:bg-red-50 border border-red-200 rounded-md transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Quitar foto
                  </button>
                )}
              </div>
            </div>

            <InlineMobileQrCard compact />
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
