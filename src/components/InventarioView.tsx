import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ImagePlus,
  Loader2,
  Pencil,
  Search,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { BarcodeLookupResponse, Producto } from '../types/inventory';
import { GRUPOS_CATEGORIAS, TODAS_LAS_CATEGORIAS, mapInternetCategory } from '../data/categories';
import { generateInternalEan13 } from '../utils/barcode';
import { playScannerBeep } from '../utils/barcode';
import { ProductThumbnail } from './ProductThumbnail';
import { WindowsScannerDetector } from './WindowsScannerDetector';

interface InventarioViewProps {
  productos: Producto[];
  onSaveProducto: (data: Omit<Producto, 'id' | 'vendidosTotales'>, editingId?: number) => { ok: boolean; message: string };
  onDeleteProducto: (id: number) => void;
  onUpdateFoto?: (productId: number, rutaFoto: string | null) => void;
  externalScanEvent?: { code: string; seq: number } | null;
  onConsumeExternalScan?: () => void;
}

export function InventarioView({
  productos,
  onSaveProducto,
  onDeleteProducto,
  onUpdateFoto,
  externalScanEvent,
  onConsumeExternalScan,
}: InventarioViewProps) {
  const [editingId, setEditingId] = useState<number | undefined>(undefined);
  const [highlightedProductId, setHighlightedProductId] = useState<number | null>(null);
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

  const [buscandoInternet, setBuscandoInternet] = useState(false);
  const [estadoMsg, setEstadoMsg] = useState<string | null>(null);
  const [esError, setEsError] = useState(false);

  const rowRefs = useRef<Map<number, HTMLTableRowElement>>(new Map());
  const formCardRef = useRef<HTMLDivElement | null>(null);
  const nombreInputRef = useRef<HTMLInputElement | null>(null);
  const inputLastKeyTimeRef = useRef<number>(0);
  const inputBurstCountRef = useRef<number>(0);
  const inputFlushTimerRef = useRef<number | null>(null);

  const limpiarFormulario = (clearStatus = true) => {
    setEditingId(undefined);
    setHighlightedProductId(null);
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
  };

  const cargarParaEditar = (prod: Producto) => {
    setEditingId(prod.id);
    setHighlightedProductId(null);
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

  const buscarEnInternet = useCallback(
    async (codeOverride?: string) => {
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
          setEstadoMsg(
            `El producto "${existente.nombre}" (código ${existente.codigoBarras}) ya está registrado. Se marcó con un recuadro en el Catálogo Local.`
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
          setEstadoMsg(`Otro producto ("${existente.nombre}") ya utiliza el código ${code}.`);
          setEsError(true);
          return;
        }
      }

      setHighlightedProductId(null);
      setCodigoBarras(code);
      setBuscandoInternet(true);
      setEsError(false);
      setEstadoMsg('Código nuevo. Consultando UPCitemdb y OpenFoodFacts...');

      try {
        const res = await fetch(`/api/barcode-lookup/${encodeURIComponent(code)}`);
        const data = (await res.json()) as BarcodeLookupResponse;
        if (data.found) {
          setNombre(data.nombre);
          setCategoria(mapInternetCategory(data.categoria));
          setUsarCategoriaPersonalizada(false);
          if (data.imageDataUrl) {
            setRutaFoto(data.imageDataUrl);
          }
          setEstadoMsg(`Encontrado en ${data.source}. Completa precios en MXN y guarda.`);
          setEsError(false);
        } else {
          setEstadoMsg('Producto nuevo no encontrado en internet, ingrésalo manualmente.');
          setEsError(true);
        }
      } catch {
        setEstadoMsg('Producto nuevo no encontrado en internet, ingrésalo manualmente.');
        setEsError(true);
      } finally {
        setBuscandoInternet(false);
      }
    },
    [codigoBarras, productos, editingId]
  );

  const buscarEnInternetRef = useRef(buscarEnInternet);
  useEffect(() => {
    buscarEnInternetRef.current = buscarEnInternet;
  }, [buscarEnInternet]);

  const onConsumeExternalScanRef = useRef(onConsumeExternalScan);
  useEffect(() => {
    onConsumeExternalScanRef.current = onConsumeExternalScan;
  }, [onConsumeExternalScan]);

  const lastHandledScanSeqRef = useRef<number>(0);

  useEffect(() => {
    if (!externalScanEvent?.code) return;
    if (externalScanEvent.seq === lastHandledScanSeqRef.current) return;
    lastHandledScanSeqRef.current = externalScanEvent.seq;
    const code = externalScanEvent.code;
    onConsumeExternalScanRef.current?.();
    buscarEnInternetRef.current(code);
  }, [externalScanEvent]);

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
    setCodigoBarras(code);
    setEstadoMsg(`Código interno EAN-13 generado: ${code}`);
    setEsError(false);
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setRutaFoto(reader.result);
        setEstadoMsg('Fotografía cargada y ajustada desde el equipo.');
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
        setEstadoMsg(`Imagen agregada a '${prod.nombre}'.`);
        setEsError(false);
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleDeleteProducto = (id: number) => {
    onDeleteProducto(id);
    limpiarFormulario(false);
    setEstadoMsg('Producto eliminado.');
    setEsError(false);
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

  const productosOrdenados = useMemo(() => {
    return [...productos].sort((a, b) =>
      a.nombre.localeCompare(b.nombre, 'es-MX', { sensitivity: 'base', numeric: true })
    );
  }, [productos]);

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      {/* Formulario de Registro / Edición + Autocompletado */}
      <div
        ref={formCardRef}
        className={`xl:col-span-5 scroll-mt-4 bg-white rounded-lg p-6 transition-shadow ${
          editingId !== undefined
            ? 'border border-[#0F6CBD] ring-2 ring-[#0F6CBD]/20'
            : 'border border-slate-200'
        }`}
      >
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-bold text-slate-900">
            {editingId ? 'Editar Producto' : 'Registrar Producto'}
          </h2>
          {editingId && (
            <button
              type="button"
              onClick={() => limpiarFormulario(true)}
              className="text-xs font-medium text-[#0F6CBD] hover:underline"
            >
              Nuevo registro
            </button>
          )}
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Código de barras (Lector USB / COM Windows)
            </label>
            <input
              type="text"
              value={codigoBarras}
              onChange={(e) => {
                const nextVal = e.target.value;
                setCodigoBarras(nextVal);
                if (highlightedProductId !== null) {
                  setHighlightedProductId(null);
                  if (!esError && estadoMsg?.includes('ya está registrado')) {
                    setEstadoMsg(null);
                  }
                }
                const now = performance.now();
                const delta = inputLastKeyTimeRef.current
                  ? now - inputLastKeyTimeRef.current
                  : Infinity;
                inputLastKeyTimeRef.current = now;

                if (delta <= 95) {
                  inputBurstCountRef.current += 1;
                } else {
                  inputBurstCountRef.current = 1;
                }

                if (inputFlushTimerRef.current !== null) {
                  window.clearTimeout(inputFlushTimerRef.current);
                  inputFlushTimerRef.current = null;
                }

                if (inputBurstCountRef.current >= 6 && nextVal.trim().length >= 6) {
                  const captured = nextVal.trim();
                  inputFlushTimerRef.current = window.setTimeout(() => {
                    inputFlushTimerRef.current = null;
                    inputBurstCountRef.current = 0;
                    buscarEnInternet(captured);
                  }, 150);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || (e.key === 'Tab' && codigoBarras.trim().length >= 4)) {
                  e.preventDefault();
                  if (inputFlushTimerRef.current !== null) {
                    window.clearTimeout(inputFlushTimerRef.current);
                    inputFlushTimerRef.current = null;
                  }
                  inputBurstCountRef.current = 0;
                  buscarEnInternet();
                }
              }}
              placeholder="Escanea con tu lector o escribe el código (ej. 3017620422003)"
              className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0F6CBD]"
            />
            <div className="grid grid-cols-2 gap-2 mt-2">
              <button
                type="button"
                onClick={() => buscarEnInternet()}
                disabled={buscandoInternet}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-[#0F6CBD] hover:bg-[#0c5aa1] rounded-md transition-colors disabled:opacity-60"
              >
                {buscandoInternet ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Search className="w-3.5 h-3.5" />
                )}
                Buscar en Internet
              </button>
              <button
                type="button"
                onClick={handleGenerarCodigoInterno}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-md transition-colors"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Generar código interno
              </button>
            </div>
          </div>

          <div className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Nombre</label>
              <input
                ref={nombreInputRef}
                type="text"
                value={nombre}
                onChange={(e) => setNombre(e.target.value)}
                placeholder="Ej. Vaso Térmico Unicel #12 Paq. 25 pzas"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0F6CBD]"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-medium text-slate-700">Categoría</label>
                <button
                  type="button"
                  onClick={() => setUsarCategoriaPersonalizada((prev) => !prev)}
                  className="text-[11px] font-medium text-[#0F6CBD] hover:underline"
                >
                  {usarCategoriaPersonalizada ? 'Elegir de la lista' : 'Escribir otra categoría'}
                </button>
              </div>
              {usarCategoriaPersonalizada ? (
                <input
                  type="text"
                  value={categoriaPersonalizada}
                  onChange={(e) => setCategoriaPersonalizada(e.target.value)}
                  placeholder="Escribe el nombre de la categoría..."
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0F6CBD]"
                />
              ) : (
                <select
                  value={categoria}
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

          <div className="space-y-2.5">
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
                <label className="block text-xs font-medium text-slate-700 mb-1">Stock Mínimo</label>
                <input
                  type="number"
                  min="0"
                  value={stockMinimo}
                  onChange={(e) => setStockMinimo(e.target.value)}
                  className="w-full px-3 py-2 text-sm tabular-nums border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0F6CBD]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Stock Máximo</label>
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
              Configura manualmente el <strong>Stock Mínimo</strong> (alerta roja) y <strong>Stock Máximo</strong>. Puedes modificarlos después editando el producto aquí en Inventario o desde Excel.
            </p>
          </div>

          {/* Imagen desde PC + Detector de Escáner Windows */}
          <div className="pt-2 border-t border-slate-200 space-y-4">
            <div className="flex items-center gap-4">
              <label
                className="w-24 h-24 rounded-lg border-2 border-dashed border-slate-300 hover:border-[#0F6CBD] bg-white flex flex-col items-center justify-center cursor-pointer overflow-hidden transition-colors shrink-0 p-1"
                title="Haz clic aquí para agregar o cambiar la imagen"
              >
                {rutaFoto ? (
                  <img
                    src={rutaFoto}
                    alt={nombre || 'Vista previa'}
                    className="w-full h-full object-contain"
                  />
                ) : (
                  <div className="flex items-center justify-center text-slate-500">
                    <ImagePlus className="w-6 h-6 text-[#0F6CBD]" />
                  </div>
                )}
                <input type="file" accept="image/*" onChange={handleFileUpload} className="hidden" />
              </label>
              <div className="space-y-2 flex-1">
                <p className="text-xs font-medium text-slate-700">
                  Foto del producto
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-50 hover:bg-slate-100 text-slate-800 border border-slate-200 rounded-md cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    {rutaFoto ? 'Cambiar foto' : 'Cargar desde PC'}
                    <input type="file" accept="image/*" onChange={handleFileUpload} className="hidden" />
                  </label>
                  {rutaFoto && (
                    <button
                      type="button"
                      onClick={() => setRutaFoto(null)}
                      className="px-2.5 py-1.5 text-xs text-slate-600 hover:text-red-700 hover:bg-red-50 border border-slate-200 rounded-md"
                    >
                      Quitar
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-200">
              <WindowsScannerDetector
                listenGlobalHid={false}
                onBarcodeDetected={(code) => {
                  setCodigoBarras(code);
                  buscarEnInternet(code);
                }}
              />
            </div>
          </div>

          {estadoMsg && (
            <div
              className={`text-xs px-3 py-2.5 rounded-md border ${
                esError
                  ? 'bg-red-50 border-red-200 text-red-800'
                  : highlightedProductId !== null
                    ? 'bg-blue-50 border-[#0F6CBD] text-[#0F6CBD] font-medium'
                    : 'bg-blue-50 border-blue-200 text-[#0F6CBD]'
              }`}
            >
              <span>{estadoMsg}</span>
            </div>
          )}

          <div className="flex gap-2 pt-1">
            <button
              type="submit"
              className="flex-1 py-2.5 px-4 text-sm font-medium text-white bg-[#0F6CBD] hover:bg-[#0c5aa1] rounded-md transition-colors"
            >
              {editingId ? 'Actualizar Producto' : 'Guardar Producto'}
            </button>
            <button
              type="button"
              onClick={() => limpiarFormulario(true)}
              className="px-4 py-2.5 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors"
            >
              {editingId ? 'Cancelar' : 'Limpiar'}
            </button>
          </div>
        </form>
      </div>

      {/* Catálogo Local */}
      <div className="xl:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">Catálogo Local (MXN)</h2>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              {productos.length} productos registrados
            </p>
          </div>
          <div className="flex items-center gap-4 text-xs">
            <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700">
              <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500 inline-block" />
              En existencia
            </span>
            <span className="inline-flex items-center gap-1.5 font-medium text-red-700">
              <span className="w-2.5 h-2.5 rounded-xs bg-red-500 inline-block" />
              Stock bajo
            </span>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4 w-14">Foto</th>
                <th className="py-3 px-4">Código / Producto</th>
                <th className="py-3 px-4 text-right">Costo (MXN)</th>
                <th className="py-3 px-4 text-right">Venta (MXN)</th>
                <th className="py-3 px-4 text-right">Stock</th>
                <th className="py-3 px-4 text-right">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-sm">
              {productosOrdenados.map((prod) => {
                const isLow = prod.stockActual <= prod.stockMinimo;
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
                        ? 'bg-blue-50 ring-3 ring-inset ring-[#0F6CBD] transition-all'
                        : isLow
                          ? 'bg-red-50/90 hover:bg-red-100/80 border-l-4 border-l-red-500 transition-colors'
                          : 'bg-emerald-50/55 hover:bg-emerald-100/60 border-l-4 border-l-emerald-500 transition-colors'
                    }
                  >
                    <td className="py-2.5 px-4 align-middle">
                      <label
                        className="group relative inline-flex cursor-pointer"
                        title="Haz clic para agregar o cambiar la imagen de este producto"
                      >
                        <ProductThumbnail src={prod.rutaFoto} alt={prod.nombre} size="sm" />
                        <span className="absolute -bottom-1 -right-1 w-4 h-4 rounded-full bg-[#0F6CBD] text-white flex items-center justify-center shadow-xs opacity-90 group-hover:scale-110 transition-transform">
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
                    <td className="py-2.5 px-4 align-middle">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-[15px] text-slate-900">{prod.nombre}</span>
                        {isHighlighted && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-bold bg-[#0F6CBD] text-white rounded">
                            <CheckCircle2 className="w-3 h-3" />
                            Ya registrado
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-600 font-mono mt-0.5 flex flex-wrap items-center gap-1.5">
                        <span>{prod.codigoBarras} · {prod.categoria}</span>
                        <span>·</span>
                        <span
                          className={`font-sans font-semibold ${
                            isLow ? 'text-red-700' : 'text-emerald-700'
                          }`}
                        >
                          {isOut
                            ? 'Sin existencia'
                            : isLow
                              ? `Stock bajo (mín. ${prod.stockMinimo})`
                              : 'En existencia'}
                        </span>
                      </div>
                    </td>
                    <td className="py-2.5 px-4 align-middle text-right tabular-nums text-slate-600">
                      ${prod.precioCosto.toFixed(2)}
                    </td>
                    <td className="py-2.5 px-4 align-middle text-right tabular-nums font-medium text-slate-900">
                      ${prod.precioVenta.toFixed(2)}
                    </td>
                    <td
                      className={`py-2.5 px-4 align-middle text-right tabular-nums font-bold ${
                        isLow ? 'text-red-700' : 'text-emerald-700'
                      }`}
                    >
                      <div className="text-base leading-tight">{prod.stockActual}</div>
                      <div className="text-xs font-normal text-slate-500">
                        Mín {prod.stockMinimo} · Máx {prod.stockMaximo}
                      </div>
                    </td>
                    <td className="py-2.5 px-4 align-middle text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => cargarParaEditar(prod)}
                          className="p-1.5 text-slate-600 hover:text-[#0F6CBD] hover:bg-blue-50 rounded"
                          title="Editar"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteProducto(prod.id)}
                          className="p-1.5 text-slate-600 hover:text-red-700 hover:bg-red-50 rounded"
                          title="Eliminar"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
