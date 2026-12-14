import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bluetooth,
  CheckCircle2,
  ImagePlus,
  Pencil,
  Search,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { Producto } from '../types/inventory';
import { GRUPOS_CATEGORIAS, TODAS_LAS_CATEGORIAS } from '../data/categories';
import { generateInternalEan13, playScannerBeep } from '../utils/barcode';
import { ProductThumbnail } from './ProductThumbnail';

interface InventarioViewProps {
  productos: Producto[];
  onSaveProducto: (data: Omit<Producto, 'id' | 'vendidosTotales'>, editingId?: number) => { ok: boolean; message: string };
  onDeleteProducto: (id: number) => void;
  onUpdateFoto?: (productId: number, rutaFoto: string | null) => void;
  externalScanEvent?: { code: string; seq: number } | null;
  onConsumeExternalScan?: () => void;
  locatedProductEvent?: { productId: number; seq: number } | null;
  onConsumeLocatedProduct?: () => void;
  mobilePhotoEvent?: { dataUrl: string; barcode?: string; fileName?: string; seq: number } | null;
  onConsumeMobilePhoto?: () => void;
}

export function InventarioView({
  productos,
  onSaveProducto,
  onDeleteProducto,
  onUpdateFoto,
  externalScanEvent,
  onConsumeExternalScan,
  locatedProductEvent,
  onConsumeLocatedProduct,
  mobilePhotoEvent,
  onConsumeMobilePhoto,
}: InventarioViewProps) {
  const [editingId, setEditingId] = useState<number | undefined>(undefined);
  const [highlightedProductId, setHighlightedProductId] = useState<number | null>(null);
  const [highlightMode, setHighlightMode] = useState<'duplicate' | 'locate' | null>(null);
  const [codigoBarras, setCodigoBarras] = useState('');
  const [nombre, setNombre] = useState('');
  const [categoria, setCategoria] = useState(TODAS_LAS_CATEGORIAS[0]);
  const [categoriaPersonalizada, setCategoriaPersonalizada] = useState('');
  const [usarCategoriaPersonalizada, setUsarCategoriaPersonalizada] = useState(false);
  const [precioCosto, setPrecioCosto] = useState('0');
  const [precioVenta, setPrecioVenta] = useState('0');
  const [stockActual, setStockActual] = useState('10');
  const [stockMinimo, setStockMinimo] = useState('5');
  const [stockMaximo, setStockMaximo] = useState('50');
  const [rutaFoto, setRutaFoto] = useState<string | null>(null);

  const [busqueda, setBusqueda] = useState('');
  const [filtroEstado, setFiltroEstado] = useState<'todos' | 'existencia' | 'bajo' | 'agotados'>('todos');
  const [ordenarPor, setOrdenarPor] = useState<'nombre' | 'costo' | 'venta' | 'stock'>('nombre');

  const [estadoMsg, setEstadoMsg] = useState<string | null>(null);
  const [esError, setEsError] = useState(false);

  const rowRefs = useRef<Map<number, HTMLTableRowElement>>(new Map());
  const formCardRef = useRef<HTMLDivElement | null>(null);
  const nombreInputRef = useRef<HTMLInputElement | null>(null);
  const inputLastKeyTimeRef = useRef<number>(0);
  const inputBurstCountRef = useRef<number>(0);
  const inputFlushTimerRef = useRef<number | null>(null);

  const limpiarFormulario = useCallback((clearStatus = true) => {
    setEditingId(undefined);
    setHighlightedProductId(null);
    setHighlightMode(null);
    setCodigoBarras('');
    setNombre('');
    setCategoria(TODAS_LAS_CATEGORIAS[0]);
    setCategoriaPersonalizada('');
    setUsarCategoriaPersonalizada(false);
    setPrecioCosto('0');
    setPrecioVenta('0');
    setStockActual('10');
    setStockMinimo('5');
    setStockMaximo('50');
    setRutaFoto(null);
    if (clearStatus) {
      setEstadoMsg(null);
      setEsError(false);
    }
  }, []);

  const cargarParaEditar = (prod: Producto) => {
    setEditingId(prod.id);
    setHighlightedProductId(null);
    setHighlightMode(null);
    setCodigoBarras(prod.codigoBarras);
    setNombre(prod.nombre);
    if (TODAS_LAS_CATEGORIAS.includes(prod.categoria)) {
      setCategoria(prod.categoria);
      setUsarCategoriaPersonalizada(false);
      setCategoriaPersonalizada('');
    } else {
      setUsarCategoriaPersonalizada(true);
      setCategoriaPersonalizada(prod.categoria);
    }
    setPrecioCosto(String(prod.precioCosto));
    setPrecioVenta(String(prod.precioVenta));
    setStockActual(String(prod.stockActual));
    setStockMinimo(String(prod.stockMinimo));
    setStockMaximo(String(prod.stockMaximo ?? 50));
    setRutaFoto(prod.rutaFoto);
    setEstadoMsg(`Editando: ${prod.nombre}`);
    setEsError(false);
    window.setTimeout(() => {
      formCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      nombreInputRef.current?.focus({ preventScroll: true });
    }, 30);
  };

  const verificarCodigoLocal = useCallback(
    (codeOverride?: string) => {
      const code = (codeOverride ?? codigoBarras).trim();
      if (!code) {
        setEstadoMsg('Ingresa o escanea un código de barras primero.');
        setEsError(true);
        return;
      }

      const existente = productos.find((p) => p.codigoBarras === code);
      if (existente) {
        if (editingId === undefined) {
          playScannerBeep();
          setCodigoBarras(existente.codigoBarras);
          setHighlightedProductId(existente.id);
          setHighlightMode('duplicate');
          setEstadoMsg(
            `El producto "${existente.nombre}" (código ${existente.codigoBarras}) ya está registrado. Se marcó en el catálogo.`
          );
          setEsError(false);
          window.setTimeout(() => {
            rowRefs.current.get(existente.id)?.scrollIntoView({
              behavior: 'smooth',
              block: 'center',
            });
          }, 40);
          return;
        }
        if (existente.id !== editingId) {
          setHighlightedProductId(null);
          setHighlightMode(null);
          setEstadoMsg(`Otro producto ("${existente.nombre}") ya utiliza el código ${code}.`);
          setEsError(true);
          return;
        }
      }

      setHighlightedProductId(null);
      setHighlightMode(null);
      setCodigoBarras(code);
      setEsError(false);
      setEstadoMsg(`Código '${code}' verificado. Completa los datos para guardar.`);
      window.setTimeout(() => nombreInputRef.current?.focus({ preventScroll: true }), 20);
    },
    [codigoBarras, productos, editingId]
  );

  const verificarCodigoLocalRef = useRef(verificarCodigoLocal);
  useEffect(() => {
    verificarCodigoLocalRef.current = verificarCodigoLocal;
  }, [verificarCodigoLocal]);

  const onConsumeExternalScanRef = useRef(onConsumeExternalScan);
  useEffect(() => {
    onConsumeExternalScanRef.current = onConsumeExternalScan;
  }, [onConsumeExternalScan]);

  const onConsumeLocatedProductRef = useRef(onConsumeLocatedProduct);
  useEffect(() => {
    onConsumeLocatedProductRef.current = onConsumeLocatedProduct;
  }, [onConsumeLocatedProduct]);

  const onConsumeMobilePhotoRef = useRef(onConsumeMobilePhoto);
  useEffect(() => {
    onConsumeMobilePhotoRef.current = onConsumeMobilePhoto;
  }, [onConsumeMobilePhoto]);

  const codigoBarrasRef = useRef(codigoBarras);
  codigoBarrasRef.current = codigoBarras;

  const editingIdRef = useRef(editingId);
  editingIdRef.current = editingId;

  const lastHandledScanSeqRef = useRef<number>(0);
  const lastHandledLocateSeqRef = useRef<number>(0);
  const lastHandledPhotoSeqRef = useRef<number>(0);

  useEffect(() => {
    if (!externalScanEvent?.code) return;
    if (externalScanEvent.seq === lastHandledScanSeqRef.current) return;
    lastHandledScanSeqRef.current = externalScanEvent.seq;
    const code = externalScanEvent.code;
    onConsumeExternalScanRef.current?.();
    verificarCodigoLocalRef.current(code);
  }, [externalScanEvent]);

  useEffect(() => {
    if (!locatedProductEvent) return;
    if (locatedProductEvent.seq === lastHandledLocateSeqRef.current) return;
    lastHandledLocateSeqRef.current = locatedProductEvent.seq;
    const targetId = locatedProductEvent.productId;
    onConsumeLocatedProductRef.current?.();
    limpiarFormulario(true);
    setHighlightedProductId(targetId);
    setHighlightMode('locate');
    window.setTimeout(() => {
      rowRefs.current.get(targetId)?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
    }, 60);
  }, [locatedProductEvent, limpiarFormulario]);

  useEffect(() => {
    if (!mobilePhotoEvent?.dataUrl) return;
    if (mobilePhotoEvent.seq === lastHandledPhotoSeqRef.current) return;
    lastHandledPhotoSeqRef.current = mobilePhotoEvent.seq;
    setRutaFoto(mobilePhotoEvent.dataUrl);
    if (!codigoBarrasRef.current.trim() && mobilePhotoEvent.barcode && editingIdRef.current === undefined) {
      setCodigoBarras(mobilePhotoEvent.barcode);
    }
    setEstadoMsg('Foto tomada desde el celular agregada automáticamente.');
    setEsError(false);
    onConsumeMobilePhotoRef.current?.();
  }, [mobilePhotoEvent]);

  useEffect(() => {
    return () => {
      if (inputFlushTimerRef.current !== null) {
        window.clearTimeout(inputFlushTimerRef.current);
      }
    };
  }, []);

  const handleGenerarCodigoInterno = () => {
    const code = generateInternalEan13();
    setHighlightedProductId(null);
    setHighlightMode(null);
    setCodigoBarras(code);
    setEstadoMsg(`Código interno generado: ${code}`);
    setEsError(false);
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setRutaFoto(reader.result);
        setEstadoMsg('Fotografía cargada correctamente.');
        setEsError(false);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleRowFotoUpload = (prod: Producto, e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onUpdateFoto?.(prod.id, reader.result);
        if (editingId === prod.id) {
          setRutaFoto(reader.result);
        }
        setEstadoMsg(`Imagen actualizada para '${prod.nombre}'.`);
        setEsError(false);
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleDeleteProducto = (id: number) => {
    if (window.confirm('¿Estás seguro de eliminar este producto? Esta acción no se puede deshacer.')) {
      onDeleteProducto(id);
      limpiarFormulario(false);
      setEstadoMsg('Producto eliminado correctamente.');
      setEsError(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!codigoBarras.trim() || !nombre.trim()) {
      setEstadoMsg('El código de barras y el nombre son obligatorios.');
      setEsError(true);
      return;
    }

    const finalCat = usarCategoriaPersonalizada
      ? categoriaPersonalizada.trim() || 'Abarrotes y General'
      : categoria;

    const minVal = Math.max(0, Math.floor(Number(stockMinimo) || 0));
    const maxVal = Math.max(minVal, Math.floor(Number(stockMaximo) || 0));

    const res = onSaveProducto(
      {
        codigoBarras: codigoBarras.trim(),
        nombre: nombre.trim(),
        categoria: finalCat,
        precioCosto: Math.max(0, Number(precioCosto) || 0),
        precioVenta: Math.max(0, Number(precioVenta) || 0),
        stockActual: Math.max(0, Math.floor(Number(stockActual) || 0)),
        stockMinimo: minVal,
        stockMaximo: maxVal,
        rutaFoto,
      },
      editingId
    );

    setEstadoMsg(res.message);
    setEsError(!res.ok);
    if (res.ok) {
      limpiarFormulario(false);
    }
  };

  const productosFiltradosYOrdenados = useMemo(() => {
    let list = [...productos];
    if (busqueda.trim()) {
      const q = busqueda.toLowerCase().trim();
      list = list.filter(
        (p) =>
          p.nombre.toLowerCase().includes(q) ||
          p.codigoBarras.toLowerCase().includes(q) ||
          p.categoria.toLowerCase().includes(q)
      );
    }
    if (filtroEstado === 'existencia') {
      list = list.filter((p) => p.stockActual > p.stockMinimo);
    } else if (filtroEstado === 'bajo') {
      list = list.filter((p) => p.stockActual > 0 && p.stockActual <= p.stockMinimo);
    } else if (filtroEstado === 'agotados') {
      list = list.filter((p) => p.stockActual <= 0);
    }

    list.sort((a, b) => {
      if (ordenarPor === 'costo') return a.precioCosto - b.precioCosto;
      if (ordenarPor === 'venta') return a.precioVenta - b.precioVenta;
      if (ordenarPor === 'stock') return b.stockActual - a.stockActual;
      return a.nombre.localeCompare(b.nombre, 'es-MX', { sensitivity: 'base', numeric: true });
    });

    return list;
  }, [productos, busqueda, filtroEstado, ordenarPor]);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[380px_minmax(0,1fr)] xl:grid-cols-[400px_minmax(0,1fr)] gap-4 items-start">
      {/* Formulario con Grupos Visuales */}
      <div
        ref={formCardRef}
        className={`scroll-mt-4 bg-white rounded-lg p-5 shadow-xs transition-shadow ${
          editingId !== undefined
            ? 'border border-[#0F6CBD] ring-2 ring-[#0F6CBD]/20'
            : 'border border-slate-200'
        }`}
      >
        <div className="flex items-center justify-between mb-4 pb-2 border-b border-slate-100">
          <h2 className="text-base font-bold text-slate-900">
            {editingId ? 'Editar Producto' : 'Registrar Producto'}
          </h2>
          {editingId && (
            <button
              type="button"
              onClick={() => limpiarFormulario(true)}
              className="text-xs font-semibold text-[#0F6CBD] hover:underline"
            >
              Nuevo registro
            </button>
          )}
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 text-xs">
          {/* Grupo 1: Información del producto */}
          <div className="space-y-3 p-3.5 rounded-lg bg-slate-50 border border-slate-200">
            <div className="font-bold text-slate-800 text-xs uppercase tracking-wider mb-2">
              1. Información del Producto
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">
                Código de barras <span className="text-red-500">*</span>
              </label>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={codigoBarras}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setCodigoBarras(nextVal);
                    if (highlightedProductId !== null) {
                      setHighlightedProductId(null);
                      setHighlightMode(null);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === 'Tab') {
                      e.preventDefault();
                      verificarCodigoLocal();
                    }
                  }}
                  placeholder="Escanea o escribe el código..."
                  className="flex-1 px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0F6CBD]"
                />
                <button
                  type="button"
                  onClick={handleGenerarCodigoInterno}
                  className="px-2.5 py-2 bg-white hover:bg-slate-100 border border-slate-300 rounded-md text-slate-700 font-medium transition-colors"
                  title="Generar código EAN-13 interno"
                >
                  <Sparkles className="w-3.5 h-3.5 text-[#0F6CBD]" />
                </button>
              </div>
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">
                Nombre del producto <span className="text-red-500">*</span>
              </label>
              <input
                ref={nombreInputRef}
                type="text"
                value={nombre}
                onChange={(e) => setNombre(e.target.value)}
                placeholder="Ej. Refresco Cola 600ml"
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0F6CBD]"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block font-medium text-slate-700">Categoría</label>
                <button
                  type="button"
                  onClick={() => setUsarCategoriaPersonalizada((prev) => !prev)}
                  className="text-[11px] font-semibold text-[#0F6CBD] hover:underline"
                >
                  {usarCategoriaPersonalizada ? 'Elegir de lista' : 'Otra categoría'}
                </button>
              </div>
              {usarCategoriaPersonalizada ? (
                <input
                  type="text"
                  value={categoriaPersonalizada}
                  onChange={(e) => setCategoriaPersonalizada(e.target.value)}
                  placeholder="Nombre de la categoría..."
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0F6CBD]"
                />
              ) : (
                <select
                  value={categoria}
                  onChange={(e) => setCategoria(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0F6CBD]"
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

          {/* Grupo 2: Precios */}
          <div className="space-y-3 p-3.5 rounded-lg bg-slate-50 border border-slate-200">
            <div className="font-bold text-slate-800 text-xs uppercase tracking-wider mb-2">
              2. Precios (MXN)
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Costo de compra</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={precioCosto}
                  onChange={(e) => setPrecioCosto(e.target.value)}
                  className="w-full px-3 py-2 text-xs tabular-nums bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0F6CBD]"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Precio de venta</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={precioVenta}
                  onChange={(e) => setPrecioVenta(e.target.value)}
                  className="w-full px-3 py-2 text-xs tabular-nums bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0F6CBD]"
                />
              </div>
            </div>
          </div>

          {/* Grupo 3: Existencias */}
          <div className="space-y-3 p-3.5 rounded-lg bg-slate-50 border border-slate-200">
            <div className="font-bold text-slate-800 text-xs uppercase tracking-wider mb-2">
              3. Control de Existencias
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Stock Inicial</label>
                <input
                  type="number"
                  min="0"
                  value={stockActual}
                  onChange={(e) => setStockActual(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs tabular-nums bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0F6CBD]"
                />
                <span className="text-[10px] text-slate-500 block mt-0.5">Disp. actual</span>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Stock Mín.</label>
                <input
                  type="number"
                  min="0"
                  value={stockMinimo}
                  onChange={(e) => setStockMinimo(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs tabular-nums bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0F6CBD]"
                />
                <span className="text-[10px] text-slate-500 block mt-0.5">Alerta roja</span>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Stock Máx.</label>
                <input
                  type="number"
                  min="0"
                  value={stockMaximo}
                  onChange={(e) => setStockMaximo(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs tabular-nums bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0F6CBD]"
                />
                <span className="text-[10px] text-slate-500 block mt-0.5">Tope reabast.</span>
              </div>
            </div>
          </div>

          {/* Grupo 4: Fotografía */}
          <div className="space-y-3 p-3.5 rounded-lg bg-slate-50 border border-slate-200">
            <div className="font-bold text-slate-800 text-xs uppercase tracking-wider mb-2">
              4. Fotografía del Producto
            </div>
            <div className="flex items-center gap-3">
              <div className="w-16 h-16 rounded-md border border-slate-300 bg-white flex items-center justify-center overflow-hidden shrink-0">
                {rutaFoto ? (
                  <img src={rutaFoto} alt="Foto" className="w-full h-full object-contain" />
                ) : (
                  <ImagePlus className="w-6 h-6 text-slate-400" />
                )}
              </div>
              <div className="space-y-1.5 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-md cursor-pointer transition-colors">
                    <Upload className="w-3.5 h-3.5 text-[#0F6CBD]" />
                    {rutaFoto ? 'Cambiar imagen' : 'Cargar imagen'}
                    <input type="file" accept="image/*" onChange={handleFileUpload} className="hidden" />
                  </label>
                  <label
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-[#0F6CBD] bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md cursor-pointer transition-colors"
                    title="Selecciona una foto recibida en la PC por Bluetooth clásico"
                  >
                    <Bluetooth className="w-3.5 h-3.5" />
                    Importar de Bluetooth
                    <input type="file" accept="image/*" onChange={handleFileUpload} className="hidden" />
                  </label>
                </div>
                {rutaFoto && (
                  <button
                    type="button"
                    onClick={() => setRutaFoto(null)}
                    className="block text-[11px] text-red-600 hover:underline"
                  >
                    Quitar foto
                  </button>
                )}
                <span className="block text-[10px] text-slate-500">
                  Wi-Fi o Red Bluetooth la agregan sola al tomar foto; en Windows (.exe) también puedes recibir por Bluetooth clásico automáticamente.
                </span>
              </div>
            </div>
          </div>

          {estadoMsg && (
            <div
              className={`text-xs px-3 py-2.5 rounded-md border ${
                esError
                  ? 'bg-red-50 border-red-200 text-red-800'
                  : 'bg-blue-50 border-blue-200 text-[#0F6CBD]'
              }`}
            >
              <span>{estadoMsg}</span>
            </div>
          )}

          <div className="flex gap-2 pt-2">
            <button
              type="submit"
              className="flex-1 py-2.5 px-4 text-xs font-bold text-white bg-[#0F6CBD] hover:bg-[#0c5aa1] rounded-md transition-colors"
            >
              {editingId ? 'Actualizar Producto' : 'Guardar Producto'}
            </button>
            <button
              type="button"
              onClick={() => limpiarFormulario(true)}
              className="px-3.5 py-2.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors"
            >
              {editingId ? 'Cancelar' : 'Limpiar'}
            </button>
          </div>
        </form>
      </div>

      {/* Catálogo de Productos con Búsqueda, Filtros y Orden */}
      <div className="min-w-0 bg-white border border-slate-200 rounded-lg overflow-hidden flex flex-col">
        <div className="p-4 border-b border-slate-200 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">Catálogo de Productos (MXN)</h2>
              <p className="text-xs text-slate-500 tabular-nums">
                Mostrando {productosFiltradosYOrdenados.length} de {productos.length} productos
              </p>
            </div>

            {/* Ordenar Por */}
            <div className="flex items-center gap-2 text-xs">
              <span className="text-slate-500 font-medium">Ordenar:</span>
              <select
                value={ordenarPor}
                onChange={(e) => setOrdenarPor(e.target.value as any)}
                className="px-2.5 py-1.5 bg-slate-50 border border-slate-300 rounded-md text-slate-700 font-medium focus:outline-none focus:ring-1 focus:ring-[#0F6CBD]"
              >
                <option value="nombre">Nombre (A–Z)</option>
                <option value="costo">Costo (Menor a Mayor)</option>
                <option value="venta">Precio Venta (Menor a Mayor)</option>
                <option value="stock">Existencias (Mayor a Menor)</option>
              </select>
            </div>
          </div>

          {/* Barra de Búsqueda y Filtros de Estado */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={busqueda}
                onChange={(e) => setBusqueda(e.target.value)}
                placeholder="Buscar por nombre, código de barras o categoría..."
                className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0F6CBD]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {(
                [
                  { key: 'todos', label: 'Todos' },
                  { key: 'existencia', label: 'En existencia' },
                  { key: 'bajo', label: 'Stock bajo' },
                  { key: 'agotados', label: 'Agotados' },
                ] as const
              ).map((f) => (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => setFiltroEstado(f.key)}
                  className={`px-3 py-1.5 rounded-md font-medium transition-colors ${
                    filtroEstado === f.key
                      ? 'bg-[#0F6CBD] text-white shadow-xs'
                      : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="overflow-x-auto flex-1">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-2.5 px-3 w-12">Foto</th>
                <th className="py-2.5 px-3">Código y Nombre</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Costo (MXN)</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Precio Venta</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Stock</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {productosFiltradosYOrdenados.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-slate-500">
                    No se encontraron productos con los filtros o búsqueda seleccionados.
                  </td>
                </tr>
              ) : (
                productosFiltradosYOrdenados.map((prod) => {
                  const isLow = prod.stockActual > 0 && prod.stockActual <= prod.stockMinimo;
                  const isOut = prod.stockActual <= 0;
                  const isHighlighted = highlightedProductId === prod.id;
                  return (
                    <tr
                      key={prod.id}
                      ref={(el) => {
                        if (el) rowRefs.current.set(prod.id, el);
                        else rowRefs.current.delete(prod.id);
                      }}
                      className={
                        isHighlighted
                          ? 'bg-blue-50 ring-2 ring-inset ring-[#0F6CBD]'
                          : isOut
                            ? 'bg-slate-100/70 hover:bg-slate-100 border-l-4 border-l-slate-400'
                            : isLow
                              ? 'bg-red-50/90 hover:bg-red-100/80 border-l-4 border-l-red-500'
                              : 'bg-emerald-50/50 hover:bg-emerald-100/60 border-l-4 border-l-emerald-500'
                      }
                    >
                      <td className="py-2.5 px-3 align-middle">
                        <label className="group relative inline-flex cursor-pointer" title="Cambiar foto">
                          <ProductThumbnail src={prod.rutaFoto} alt={prod.nombre} size="sm" />
                          <span className="absolute -bottom-1 -right-1 w-4 h-4 rounded-full bg-[#0F6CBD] text-white flex items-center justify-center opacity-90 group-hover:scale-110 transition-transform">
                            <ImagePlus className="w-2.5 h-2.5" />
                          </span>
                          <input
                            type="file"
                            accept="image/*"
                            onChange={(e) => handleRowFotoUpload(prod, e)}
                            className="hidden"
                          />
                        </label>
                      </td>
                      <td className="py-2.5 px-3 align-middle">
                        <div className="font-semibold text-slate-900 text-sm">{prod.nombre}</div>
                        <div className="text-[11px] text-slate-500 font-mono flex items-center gap-1.5 mt-0.5">
                          <span>{prod.codigoBarras}</span>
                          <span>·</span>
                          <span>{prod.categoria}</span>
                          <span>·</span>
                          <span
                            className={`font-semibold px-1.5 py-0.5 rounded text-[10px] ${
                              isOut
                                ? 'bg-slate-200 text-slate-700'
                                : isLow
                                  ? 'bg-red-100 text-red-800'
                                  : 'bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            {isOut ? 'Agotado' : isLow ? 'Stock bajo' : 'En existencia'}
                          </span>
                        </div>
                      </td>
                      <td className="py-2.5 px-3 align-middle text-right tabular-nums text-slate-600">
                        ${prod.precioCosto.toFixed(2)}
                      </td>
                      <td className="py-2.5 px-3 align-middle text-right tabular-nums font-bold text-slate-900">
                        ${prod.precioVenta.toFixed(2)}
                      </td>
                      <td className="py-2.5 px-3 align-middle text-right tabular-nums">
                        <div className={`font-extrabold text-sm ${isOut ? 'text-slate-500' : isLow ? 'text-red-700' : 'text-emerald-700'}`}>
                          {prod.stockActual}
                        </div>
                        <div className="text-[10px] text-slate-500">
                          Mín: {prod.stockMinimo} · Máx: {prod.stockMaximo}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 align-middle text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => cargarParaEditar(prod)}
                            className="p-1.5 text-slate-600 hover:text-[#0F6CBD] hover:bg-blue-50 rounded"
                            title="Editar producto"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteProducto(prod.id)}
                            className="p-1.5 text-slate-600 hover:text-red-700 hover:bg-red-50 rounded"
                            title="Eliminar producto"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
