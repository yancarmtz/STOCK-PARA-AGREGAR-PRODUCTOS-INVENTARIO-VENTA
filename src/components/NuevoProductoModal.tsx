import { useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Edit3,
  Globe,
  ImagePlus,
  Loader2,
  Upload,
  X,
} from 'lucide-react';
import { BarcodeLookupResponse, Producto } from '../types/inventory';
import { GRUPOS_CATEGORIAS, TODAS_LAS_CATEGORIAS, mapInternetCategory } from '../data/categories';
import { ProductThumbnail } from './ProductThumbnail';

interface NuevoProductoModalProps {
  initialCode: string;
  onClose: () => void;
  onSave: (producto: Omit<Producto, 'id' | 'vendidosTotales'>) => void;
}

interface InternetPreviewMatch {
  source: string;
  nombre: string;
  categoriaSugerida: string;
  categoriaOriginal: string;
  imageDataUrl: string | null;
}

export function NuevoProductoModal({ initialCode, onClose, onSave }: NuevoProductoModalProps) {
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

  const [buscando, setBuscando] = useState(false);
  const [previewMatch, setPreviewMatch] = useState<InternetPreviewMatch | null>(null);
  const [modoSeleccionado, setModoSeleccionado] = useState<'ninguno' | 'manual' | 'internet'>('ninguno');
  const [mensaje, setMensaje] = useState(
    'Elige "Agregar de forma manual" o presiona "Buscar en internet" para verificar si el producto existe en línea.'
  );
  const [esError, setEsError] = useState(false);

  const nombreInputRef = useRef<HTMLInputElement | null>(null);

  const elegirModoManual = () => {
    setModoSeleccionado('manual');
    setPreviewMatch(null);
    setEsError(false);
    setMensaje('Modo manual activo. Llena o modifica libremente los datos del producto.');
    window.setTimeout(() => nombreInputRef.current?.focus(), 20);
  };

  const buscarEnInternet = async (code: string) => {
    const cleanCode = code.trim();
    if (!cleanCode) {
      setEsError(true);
      setMensaje('Ingresa primero un código de barras válido para buscar.');
      return;
    }

    setModoSeleccionado('internet');
    setBuscando(true);
    setPreviewMatch(null);
    setEsError(false);
    setMensaje(`Buscando código "${cleanCode}" en UPCitemdb y OpenFoodFacts...`);

    try {
      const res = await fetch(`/api/barcode-lookup/${encodeURIComponent(cleanCode)}`);
      const data = (await res.json()) as BarcodeLookupResponse;
      if (data.found) {
        setPreviewMatch({
          source: data.source,
          nombre: data.nombre,
          categoriaSugerida: mapInternetCategory(data.categoria),
          categoriaOriginal: data.categoria,
          imageDataUrl: data.imageDataUrl,
        });
        setMensaje(
          `Producto encontrado en ${data.source}. Confirma si es el correcto para cargarlo al formulario (podrás editar todos sus datos).`
        );
        setEsError(false);
      } else {
        setMensaje(
          `No se encontró "${cleanCode}" en internet. Agrégalo de forma manual llenando el formulario.`
        );
        setEsError(true);
      }
    } catch {
      setMensaje(
        'No se pudo consultar internet en este momento. Agrega el producto de forma manual abajo.'
      );
      setEsError(true);
    } finally {
      setBuscando(false);
    }
  };

  const confirmarDatosInternet = () => {
    if (!previewMatch) return;
    setNombre(previewMatch.nombre);
    setCategoria(previewMatch.categoriaSugerida);
    setCategoriaPersonalizada(!TODAS_LAS_CATEGORIAS.includes(previewMatch.categoriaSugerida));
    if (previewMatch.imageDataUrl) {
      setRutaFoto(previewMatch.imageDataUrl);
    }
    setPreviewMatch(null);
    setModoSeleccionado('manual');
    setEsError(false);
    setMensaje(
      'Datos cargados desde internet. Puedes modificar cualquier campo (nombre, categoría, precios, stock o foto) antes de guardar.'
    );
  };

  const descartarDatosInternet = () => {
    setPreviewMatch(null);
    setModoSeleccionado('manual');
    setEsError(false);
    setMensaje('Resultado descartado. Captura los datos de forma manual abajo.');
    window.setTimeout(() => nombreInputRef.current?.focus(), 20);
  };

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

    onSave({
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
          <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-red-900 space-y-2.5">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <div className="text-xs leading-relaxed">
                <p className="font-semibold">
                  El producto con código{' '}
                  <span className="font-mono underline">{codigoBarras || '(vacío)'}</span> no
                  existe en la base de datos.
                </p>
                <p className="text-red-700 mt-0.5">
                  ¿Cómo deseas agregarlo? Puedes capturarlo de forma manual o buscarlo en internet y
                  editar sus datos si es correcto.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={elegirModoManual}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md border transition-colors ${
                  modoSeleccionado === 'manual'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-100'
                }`}
              >
                <Edit3 className="w-3.5 h-3.5" />
                Agregar de forma manual
              </button>
              <button
                type="button"
                onClick={() => buscarEnInternet(codigoBarras)}
                disabled={buscando}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-[#0F6CBD] hover:bg-[#0c5aa1] text-white transition-colors disabled:opacity-60"
              >
                {buscando ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Globe className="w-3.5 h-3.5" />
                )}
                Buscar en internet
              </button>
            </div>
          </div>

          {/* Estado informativo / búsqueda */}
          <div
            className={`text-xs px-3 py-2 rounded-md border flex items-center gap-2 ${
              esError
                ? 'bg-amber-50 border-amber-200 text-amber-800'
                : 'bg-blue-50 border-blue-200 text-[#0F6CBD]'
            }`}
          >
            {buscando && <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />}
            <span>{mensaje}</span>
          </div>

          {/* Tarjeta de verificación cuando internet encuentra coincidencia */}
          {previewMatch && (
            <div className="p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 space-y-3">
              <div className="flex items-start gap-3">
                <ProductThumbnail
                  src={previewMatch.imageDataUrl}
                  alt={previewMatch.nombre}
                  size="md"
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700">
                    Encontrado en {previewMatch.source} · Verifica si es correcto
                  </p>
                  <p className="text-sm font-semibold text-slate-900">{previewMatch.nombre}</p>
                  <p className="text-xs text-slate-600">
                    Categoría sugerida: <span className="font-medium">{previewMatch.categoriaSugerida}</span>
                    {previewMatch.categoriaOriginal &&
                      previewMatch.categoriaOriginal !== previewMatch.categoriaSugerida && (
                        <span className="text-slate-400"> ({previewMatch.categoriaOriginal})</span>
                      )}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={confirmarDatosInternet}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-md transition-colors"
                >
                  <Check className="w-3.5 h-3.5" />
                  Sí es correcto — Cargar datos (editables)
                </button>
                <button
                  type="button"
                  onClick={descartarDatosInternet}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-md transition-colors"
                >
                  No es este — Capturar manual
                </button>
              </div>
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
                  <div className="flex flex-col items-center justify-center text-center px-1 text-slate-500">
                    <ImagePlus className="w-5 h-5 text-[#0F6CBD] mb-1" />
                    <span className="text-[10px] font-semibold leading-tight">
                      Agregar imagen
                    </span>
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
