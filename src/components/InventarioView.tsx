import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { HelpTooltip } from './HelpTooltip';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Copy,
  ImagePlus,
  Pencil,
  Search,
  Smartphone,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { BrowserQRCodeSvgWriter } from '@zxing/library';
import { DesktopPhotoContextPayload, Producto } from '../types/inventory';
import { GRUPOS_CATEGORIAS, TODAS_LAS_CATEGORIAS } from '../data/categories';
import { generateInternalEan13, playScannerBeep } from '../utils/barcode';
import { findByEquivalentBarcode } from '../utils/barcodeMatch';
import { ProductThumbnail } from './ProductThumbnail';
import { InlineMobileQrCard } from './InlineMobileQrCard';

interface InventarioViewProps {
  productos: Producto[];
  onSaveProducto: (data: Omit<Producto, 'id' | 'vendidosTotales'>, editingId?: number) => { ok: boolean; message: string };
  onDeleteProducto: (id: number) => void;
  onUpdateFoto?: (productId: number, rutaFoto: string | null) => void;
  externalScanEvent?: { code: string; seq: number } | null;
  onConsumeExternalScan?: () => void;
  locatedProductEvent?: { productId: number; seq: number } | null;
  onConsumeLocatedProduct?: () => void;
  editProductEvent?: { productId: number; seq: number } | null;
  onConsumeEditProduct?: () => void;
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
  onPhotoContextChange?: (ctx: DesktopPhotoContextPayload) => void;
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
  editProductEvent,
  onConsumeEditProduct,
  mobilePhotoEvent,
  onConsumeMobilePhoto,
  onSyncBarcodeToMobile,
  onPhotoContextChange,
}: InventarioViewProps) {
  const [editingId, setEditingId] = useState<number | undefined>(undefined);
  const [highlightedProductId, setHighlightedProductId] = useState<number | null>(null);
  const [highlightMode, setHighlightMode] = useState<'duplicate' | 'locate' | null>(null);
  const [codigoBarras, setCodigoBarras] = useState('');
  const [nombre, setNombre] = useState('');
  const [categoria, setCategoria] = useState('');
  const [categoriaPersonalizada, setCategoriaPersonalizada] = useState('');
  const [usarCategoriaPersonalizada, setUsarCategoriaPersonalizada] = useState(false);
  const [precioCosto, setPrecioCosto] = useState('');
  const [precioVenta, setPrecioVenta] = useState('');
  const [stockActual, setStockActual] = useState('');
  const [stockMinimo, setStockMinimo] = useState('');
  const [stockMaximo, setStockMaximo] = useState('');
  const [rutaFoto, setRutaFoto] = useState<string | null>(null);
  const [erroresFormulario, setErroresFormulario] = useState<Record<string, string>>({});

  const codigoContainerRef = useRef<HTMLDivElement | null>(null);
  const nombreContainerRef = useRef<HTMLDivElement | null>(null);
  const categoriaContainerRef = useRef<HTMLDivElement | null>(null);
  const preciosContainerRef = useRef<HTMLDivElement | null>(null);
  const existenciasContainerRef = useRef<HTMLDivElement | null>(null);

  const [busqueda, setBusqueda] = useState('');
  const [filtroEstado, setFiltroEstado] = useState<'todos' | 'existencia' | 'bajo' | 'agotados'>('todos');
  const [ordenarPor, setOrdenarPor] = useState<'nombre' | 'costo' | 'venta' | 'stock'>('nombre');

  const [estadoMsg, setEstadoMsg] = useState<string | null>(null);
  const [esError, setEsError] = useState(false);
  const [pendingUpdateProduct, setPendingUpdateProduct] = useState<Producto | null>(null);
  const [pendingDeleteProduct, setPendingDeleteProduct] = useState<Producto | null>(null);
  const [mobilePhotoModal, setMobilePhotoModal] = useState<{
    productId?: number;
    codigoBarras: string;
    nombre: string;
    currentPhoto: string | null;
    receivedPhoto: string | null;
    receivedSource?: 'mobile' | 'pc' | null;
  } | null>(null);
  const [mobileScannerUrl, setMobileScannerUrl] = useState<string>(
    `${window.location.origin}/mobile-scanner`
  );
  const mobilePhotoUrl = useMemo(() => {
    if (!mobileScannerUrl) return '';
    if (/[?&]mode=photo(&|$)/.test(mobileScannerUrl)) return mobileScannerUrl;
    return `${mobileScannerUrl}${mobileScannerUrl.includes('?') ? '&' : '?'}mode=photo`;
  }, [mobileScannerUrl]);
  const [copiedMobileUrl, setCopiedMobileUrl] = useState(false);

  const rowRefs = useRef<Map<number, HTMLTableRowElement>>(new Map());
  const formCardRef = useRef<HTMLDivElement | null>(null);
  const codigoInputRef = useRef<HTMLInputElement | null>(null);
  const nombreInputRef = useRef<HTMLInputElement | null>(null);
  const categoriaSelectRef = useRef<HTMLSelectElement | null>(null);
  const categoriaInputRef = useRef<HTMLInputElement | null>(null);
  const precioCostoInputRef = useRef<HTMLInputElement | null>(null);
  const precioVentaInputRef = useRef<HTMLInputElement | null>(null);
  const stockActualInputRef = useRef<HTMLInputElement | null>(null);
  const stockMinimoInputRef = useRef<HTMLInputElement | null>(null);
  const stockMaximoInputRef = useRef<HTMLInputElement | null>(null);
  const mobileQrHostRef = useRef<HTMLDivElement | null>(null);
  const mobilePhotoModalRef = useRef(mobilePhotoModal);
  mobilePhotoModalRef.current = mobilePhotoModal;
  const inputLastKeyTimeRef = useRef<number>(0);
  const inputBurstCountRef = useRef<number>(0);
  const inputFlushTimerRef = useRef<number | null>(null);

  const limpiarFormulario = useCallback((clearStatus = true) => {
    setEditingId(undefined);
    setHighlightedProductId(null);
    setHighlightMode(null);
    setCodigoBarras('');
    setNombre('');
    setCategoria('');
    setCategoriaPersonalizada('');
    setUsarCategoriaPersonalizada(false);
    setPrecioCosto('');
    setPrecioVenta('');
    setStockActual('');
    setStockMinimo('');
    setStockMaximo('');
    setRutaFoto(null);
    setErroresFormulario({});
    if (clearStatus) {
      setEstadoMsg(null);
      setEsError(false);
    }
  }, []);

  const cargarParaEditar = useCallback(
    (prod: Producto) => {
      setEditingId(prod.id);
      setHighlightedProductId(prod.id);
      setHighlightMode('locate');
      setCodigoBarras(prod.codigoBarras);
      setNombre(prod.nombre);
      setErroresFormulario({});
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
      setEstadoMsg(
        `Editando: ${prod.nombre} (código ${prod.codigoBarras} enviado también al escáner del celular por si deseas actualizar su foto).`
      );
      setEsError(false);
      onSyncBarcodeToMobile?.({
        barcode: prod.codigoBarras,
        nombre: prod.nombre,
        found: true,
        hasPhoto: Boolean(prod.rutaFoto),
        source: 'Inventario PC',
      });
      window.setTimeout(() => {
        formCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        nombreInputRef.current?.focus({ preventScroll: true });
      }, 30);
    },
    [onSyncBarcodeToMobile]
  );

  const verificarCodigoLocal = useCallback(
    (codeOverride?: string) => {
      const code = (codeOverride ?? codigoBarras).trim();
      if (!code) {
        setEstadoMsg('Ingresa o escanea un código de barras primero.');
        setEsError(true);
        return;
      }

      const existente = findByEquivalentBarcode(productos, (p) => p.codigoBarras, code);
      if (existente) {
        if (editingId === undefined || existente.id !== editingId) {
          playScannerBeep();
          setHighlightedProductId(existente.id);
          setHighlightMode('duplicate');
          setEstadoMsg(
            `El producto "${existente.nombre}" (código ${existente.codigoBarras}) ya está registrado. Confirma si deseas actualizar su información.`
          );
          setEsError(false);
          setPendingUpdateProduct(existente);
          window.setTimeout(() => {
            rowRefs.current.get(existente.id)?.scrollIntoView({
              behavior: 'smooth',
              block: 'center',
            });
          }, 40);
          return;
        }
        setEstadoMsg(`Editando actualmente "${existente.nombre}" (${code}).`);
        setEsError(false);
        return;
      }

      setHighlightedProductId(null);
      setHighlightMode(null);
      setCodigoBarras(code);
      setEsError(false);
      setEstadoMsg(
        `Código nuevo '${code}' listo (enviado al celular por si deseas tomar su foto). Completa los datos para guardar.`
      );
      onSyncBarcodeToMobile?.({
        barcode: code,
        nombre: '',
        found: false,
        hasPhoto: false,
        source: 'Inventario PC',
      });
      window.setTimeout(() => nombreInputRef.current?.focus({ preventScroll: true }), 20);
    },
    [codigoBarras, productos, editingId, onSyncBarcodeToMobile]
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

  const onConsumeEditProductRef = useRef(onConsumeEditProduct);
  useEffect(() => {
    onConsumeEditProductRef.current = onConsumeEditProduct;
  }, [onConsumeEditProduct]);

  const onConsumeMobilePhotoRef = useRef(onConsumeMobilePhoto);
  useEffect(() => {
    onConsumeMobilePhotoRef.current = onConsumeMobilePhoto;
  }, [onConsumeMobilePhoto]);

  const onPhotoContextChangeRef = useRef(onPhotoContextChange);
  onPhotoContextChangeRef.current = onPhotoContextChange;

  const codigoBarrasRef = useRef(codigoBarras);
  codigoBarrasRef.current = codigoBarras;

  const editingIdRef = useRef(editingId);
  editingIdRef.current = editingId;

  useEffect(() => {
    if (mobilePhotoModal) {
      onPhotoContextChangeRef.current?.({
        canAcceptPhoto: true,
        targetType: 'inventario-modal',
        targetLabel: 'Sacar foto con celular (Productos e Inventario)',
        productId: mobilePhotoModal.productId ?? null,
        barcode: mobilePhotoModal.codigoBarras.trim(),
        productName: mobilePhotoModal.nombre.trim(),
        hasPhoto: Boolean(mobilePhotoModal.receivedPhoto || mobilePhotoModal.currentPhoto),
      });
    } else {
      onPhotoContextChangeRef.current?.({
        canAcceptPhoto: true,
        targetType: 'inventario-form',
        targetLabel:
          editingId !== undefined
            ? 'Editar Producto (Productos e Inventario)'
            : 'Registrar Producto (Productos e Inventario)',
        productId: editingId ?? null,
        barcode: codigoBarras.trim(),
        productName: nombre.trim(),
        hasPhoto: Boolean(rutaFoto),
      });
    }
  }, [mobilePhotoModal, editingId, codigoBarras, nombre, rutaFoto]);

  const lastHandledScanSeqRef = useRef<number>(0);
  const lastHandledLocateSeqRef = useRef<number>(0);
  const lastHandledEditSeqRef = useRef<number>(0);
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
    if (!editProductEvent) return;
    if (editProductEvent.seq === lastHandledEditSeqRef.current) return;
    lastHandledEditSeqRef.current = editProductEvent.seq;
    const target = productos.find((p) => p.id === editProductEvent.productId);
    onConsumeEditProductRef.current?.();
    if (target) {
      cargarParaEditar(target);
    }
  }, [editProductEvent, productos, cargarParaEditar]);

  useEffect(() => {
    let active = true;
    fetch('/api/scanner/network-info')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { primaryUrl?: string } | null) => {
        if (!active || !data) return;
        const isLocal =
          window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
        if (isLocal && data.primaryUrl) {
          setMobileScannerUrl(data.primaryUrl);
        } else {
          setMobileScannerUrl(`${window.location.origin}/mobile-scanner`);
        }
      })
      .catch(() => {
        setMobileScannerUrl(`${window.location.origin}/mobile-scanner`);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const container = mobileQrHostRef.current;
    if (!mobilePhotoModal || !container || !mobilePhotoUrl) return;
    container.innerHTML = '';
    try {
      const writer = new BrowserQRCodeSvgWriter();
      const svg = writer.write(mobilePhotoUrl, 152, 152);
      container.appendChild(svg);
    } catch {
      // Ignorar si falla renderizado SVG
    }
  }, [mobilePhotoModal, mobilePhotoUrl]);

  useEffect(() => {
    if (!mobilePhotoEvent?.dataUrl) return;
    if (mobilePhotoEvent.seq === lastHandledPhotoSeqRef.current) return;
    lastHandledPhotoSeqRef.current = mobilePhotoEvent.seq;
    const formCode = codigoBarrasRef.current.trim();
    const photoCode = mobilePhotoEvent.barcode?.trim() || '';
    const activeModal = mobilePhotoModalRef.current;

    if (activeModal) {
      if (activeModal.productId === undefined || editingIdRef.current === activeModal.productId) {
        setRutaFoto(mobilePhotoEvent.dataUrl);
      }
      setMobilePhotoModal((prev) =>
        prev
          ? {
              ...prev,
              currentPhoto: mobilePhotoEvent.dataUrl,
              receivedPhoto: mobilePhotoEvent.dataUrl,
              receivedSource: 'mobile',
            }
          : prev
      );
    } else {
      setRutaFoto(mobilePhotoEvent.dataUrl);
      if (!formCode && photoCode && editingIdRef.current === undefined) {
        setCodigoBarras(photoCode);
      }
    }

    setEstadoMsg(
      photoCode
        ? `Foto agregada desde el celular para el código ${photoCode}.`
        : 'Foto agregada desde el celular correctamente.'
    );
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
    setEstadoMsg(`Código interno generado: ${code} (enviado también al escáner del celular).`);
    setEsError(false);
    onSyncBarcodeToMobile?.({
      barcode: code,
      nombre: nombre.trim(),
      found: false,
      hasPhoto: Boolean(rutaFoto),
      source: 'Código interno PC',
    });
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

  const openMobilePhotoModal = (targetProd?: Producto) => {
    const code = targetProd ? targetProd.codigoBarras.trim() : codigoBarras.trim();
    const prodName = targetProd ? targetProd.nombre : nombre.trim();
    const existingProd =
      targetProd ??
      (editingId !== undefined
        ? productos.find((p) => p.id === editingId)
        : code
          ? productos.find((p) => p.codigoBarras.trim().toLowerCase() === code.toLowerCase())
          : undefined);
    const currentPhoto = targetProd ? targetProd.rutaFoto : rutaFoto;

    setCopiedMobileUrl(false);
    setMobilePhotoModal({
      productId: existingProd?.id,
      codigoBarras: code,
      nombre: prodName || existingProd?.nombre || 'Producto en registro',
      currentPhoto,
      receivedPhoto: null,
      receivedSource: null,
    });

    onSyncBarcodeToMobile?.({
      barcode: code,
      nombre: prodName || existingProd?.nombre || '',
      found: Boolean(existingProd),
      hasPhoto: Boolean(currentPhoto),
      source: 'Sacar foto desde Inventario',
      requestPhoto: true,
    });
  };

  const handleModalPcPhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const activeModal = mobilePhotoModalRef.current;
    if (!file || !activeModal) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') return;
      const dataUrl = reader.result;
      if (activeModal.productId !== undefined) {
        onUpdateFoto?.(activeModal.productId, dataUrl);
        if (editingIdRef.current === activeModal.productId) {
          setRutaFoto(dataUrl);
        }
      } else {
        setRutaFoto(dataUrl);
      }
      setMobilePhotoModal((prev) =>
        prev
          ? {
              ...prev,
              currentPhoto: dataUrl,
              receivedPhoto: dataUrl,
              receivedSource: 'pc',
            }
          : prev
      );
      setEstadoMsg(`Imagen cargada desde la PC para '${activeModal.nombre}'.`);
      setEsError(false);
      onSyncBarcodeToMobile?.({
        barcode: activeModal.codigoBarras,
        nombre: activeModal.nombre,
        found: activeModal.productId !== undefined,
        hasPhoto: true,
        source: 'PC (archivo local)',
      });
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleModalRemovePhoto = () => {
    const activeModal = mobilePhotoModalRef.current;
    if (!activeModal) return;
    if (activeModal.productId !== undefined) {
      onUpdateFoto?.(activeModal.productId, null);
      if (editingIdRef.current === activeModal.productId) {
        setRutaFoto(null);
      }
    } else {
      setRutaFoto(null);
    }
    setMobilePhotoModal((prev) =>
      prev
        ? {
            ...prev,
            currentPhoto: null,
            receivedPhoto: null,
            receivedSource: null,
          }
        : prev
    );
    setEstadoMsg(`Imagen quitada de '${activeModal.nombre}'.`);
    setEsError(false);
    onSyncBarcodeToMobile?.({
      barcode: activeModal.codigoBarras,
      nombre: activeModal.nombre,
      found: activeModal.productId !== undefined,
      hasPhoto: false,
      photoRemoved: true,
      source: 'PC (foto eliminada)',
    });
  };

  const handleDeleteProducto = (prod: Producto) => {
    setPendingDeleteProduct(prod);
  };

  const confirmDeleteProducto = () => {
    if (!pendingDeleteProduct) return;
    const deletedName = pendingDeleteProduct.nombre;
    onDeleteProducto(pendingDeleteProduct.id);
    setPendingDeleteProduct(null);
    limpiarFormulario(false);
    setEstadoMsg(`Producto '${deletedName}' eliminado correctamente.`);
    setEsError(false);
  };

  const limpiarErrorCampo = useCallback((campo: string) => {
    setErroresFormulario((prev) => {
      if (!prev[campo]) return prev;
      const { [campo]: _, ...rest } = prev;
      return rest;
    });
  }, []);

  const desplazarYEnfocar = (
    container: HTMLElement | null,
    input: HTMLElement | null
  ) => {
    setTimeout(() => {
      if (container) {
        container.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } else if (input) {
        input.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      input?.focus({ preventScroll: true });
    }, 40);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setEstadoMsg(null);
    setEsError(false);

    if (!codigoBarras.trim()) {
      setErroresFormulario({
        codigoBarras: 'El código de barras es obligatorio. Escanéalo o genera uno interno.',
      });
      desplazarYEnfocar(codigoContainerRef.current, codigoInputRef.current);
      return;
    }

    if (!nombre.trim()) {
      setErroresFormulario({
        nombre: 'El nombre del producto es obligatorio. Ingresa el nombre comercial o descripción.',
      });
      desplazarYEnfocar(nombreContainerRef.current, nombreInputRef.current);
      return;
    }

    const catFinal = usarCategoriaPersonalizada
      ? categoriaPersonalizada.trim()
      : categoria.trim();
    if (!catFinal) {
      setErroresFormulario({
        categoria: 'Debes seleccionar o escribir una categoría para clasificar el producto.',
      });
      desplazarYEnfocar(
        categoriaContainerRef.current,
        usarCategoriaPersonalizada ? categoriaInputRef.current : categoriaSelectRef.current
      );
      return;
    }

    const costoTrim = precioCosto.trim();
    const costoNum = Number(costoTrim);
    if (!costoTrim || !Number.isFinite(costoNum) || costoNum <= 0) {
      setErroresFormulario({
        precioCosto: 'El costo de compra no puede estar en ceros ni vacío (debe ser mayor a $0.00 MXN).',
      });
      desplazarYEnfocar(preciosContainerRef.current, precioCostoInputRef.current);
      return;
    }

    const ventaTrim = precioVenta.trim();
    const ventaNum = Number(ventaTrim);
    if (!ventaTrim || !Number.isFinite(ventaNum) || ventaNum <= 0) {
      setErroresFormulario({
        precioVenta: 'El precio de venta no puede estar en ceros ni vacío (debe ser mayor a $0.00 MXN).',
      });
      desplazarYEnfocar(preciosContainerRef.current, precioVentaInputRef.current);
      return;
    }

    const stockTrim = stockActual.trim();
    const stockNum = Number(stockTrim);
    if (!stockTrim || !Number.isFinite(stockNum) || stockNum <= 0) {
      setErroresFormulario({
        stockActual: 'El stock inicial no puede estar en ceros ni vacío (debe ser mayor a 0 unidades).',
      });
      desplazarYEnfocar(existenciasContainerRef.current, stockActualInputRef.current);
      return;
    }

    const minTrim = stockMinimo.trim();
    const minNum = Number(minTrim);
    if (!minTrim || !Number.isFinite(minNum) || minNum < 0) {
      setErroresFormulario({
        stockMinimo: 'El stock mínimo no puede estar vacío ni ser negativo (usa 0 o más unidades).',
      });
      desplazarYEnfocar(existenciasContainerRef.current, stockMinimoInputRef.current);
      return;
    }

    const maxTrim = stockMaximo.trim();
    const maxNum = Number(maxTrim);
    if (!maxTrim || !Number.isFinite(maxNum) || maxNum <= 0) {
      setErroresFormulario({
        stockMaximo: 'El stock máximo no puede estar en ceros ni vacío (debe ser mayor a 0 unidades).',
      });
      desplazarYEnfocar(existenciasContainerRef.current, stockMaximoInputRef.current);
      return;
    }
    if (maxNum < minNum) {
      setErroresFormulario({
        stockMaximo: `El stock máximo (${maxNum}) no puede ser menor al stock mínimo (${minNum}).`,
      });
      desplazarYEnfocar(existenciasContainerRef.current, stockMaximoInputRef.current);
      return;
    }

    setErroresFormulario({});

    const minVal = Math.floor(minNum);
    const maxVal = Math.max(minVal, Math.floor(maxNum));

    const res = onSaveProducto(
      {
        codigoBarras: codigoBarras.trim(),
        nombre: nombre.trim(),
        categoria: catFinal,
        precioCosto: costoNum,
        precioVenta: ventaNum,
        stockActual: Math.floor(stockNum),
        stockMinimo: minVal,
        stockMaximo: maxVal,
        rutaFoto,
      },
      editingId
    );

    if (!res.ok) {
      setErroresFormulario({ codigoBarras: res.message });
      desplazarYEnfocar(codigoContainerRef.current, codigoInputRef.current);
      return;
    }

    onSyncBarcodeToMobile?.({
      barcode: codigoBarras.trim(),
      nombre: nombre.trim(),
      found: true,
      hasPhoto: Boolean(rutaFoto),
      source: 'Inventario PC',
    });
    limpiarFormulario(false);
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

        <form onSubmit={handleSubmit} noValidate className="space-y-4 text-xs">
          {/* Grupo 1: Información del producto */}
          <div className="space-y-3 p-3.5 rounded-lg bg-slate-50 border border-slate-200">
            <div className="font-bold text-slate-800 text-xs uppercase tracking-wider mb-2">
              1. Información del Producto
            </div>

            <div ref={codigoContainerRef}>
              <label className="block font-medium text-slate-700 mb-1">
                Código de barras <span className="text-red-500">*</span>
              </label>
              <div className="flex gap-1.5">
                <input
                  ref={codigoInputRef}
                  type="text"
                  value={codigoBarras}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setCodigoBarras(nextVal);
                    if (highlightedProductId !== null) {
                      setHighlightedProductId(null);
                      setHighlightMode(null);
                    }
                    limpiarErrorCampo('codigoBarras');
                  }}
                  onInput={() => limpiarErrorCampo('codigoBarras')}
                  onKeyDown={(e) => {
                    limpiarErrorCampo('codigoBarras');
                    if (e.key === 'Enter' || e.key === 'Tab') {
                      e.preventDefault();
                      verificarCodigoLocal();
                    }
                  }}
                  placeholder="Escanea o escribe el código..."
                  className={`flex-1 px-3 py-2 text-xs font-mono rounded-md focus:outline-none focus:ring-2 ${
                    erroresFormulario.codigoBarras
                      ? 'border border-red-400 bg-red-50/50 focus:ring-red-400'
                      : 'border border-slate-300 bg-white focus:ring-[#0F6CBD]'
                  }`}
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
              {erroresFormulario.codigoBarras && (
                <div
                  role="alert"
                  className="animate-slide-down-msg mt-1.5 p-2 rounded-md bg-red-50 border border-red-200 text-red-700 text-xs font-medium flex items-start gap-1.5 shadow-xs"
                >
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <span className="leading-snug">{erroresFormulario.codigoBarras}</span>
                </div>
              )}
            </div>

            <div ref={nombreContainerRef}>
              <label className="block font-medium text-slate-700 mb-1">
                Nombre del producto <span className="text-red-500">*</span>
              </label>
              <input
                ref={nombreInputRef}
                type="text"
                value={nombre}
                onChange={(e) => {
                  setNombre(e.target.value);
                  limpiarErrorCampo('nombre');
                }}
                onInput={() => limpiarErrorCampo('nombre')}
                onKeyDown={() => limpiarErrorCampo('nombre')}
                placeholder="Ej. Refresco Cola 600ml"
                className={`w-full px-3 py-2 text-xs rounded-md focus:outline-none focus:ring-2 ${
                  erroresFormulario.nombre
                    ? 'border border-red-400 bg-red-50/50 focus:ring-red-400'
                    : 'border border-slate-300 bg-white focus:ring-[#0F6CBD]'
                }`}
              />
              {erroresFormulario.nombre && (
                <div
                  role="alert"
                  className="animate-slide-down-msg mt-1.5 p-2 rounded-md bg-red-50 border border-red-200 text-red-700 text-xs font-medium flex items-start gap-1.5 shadow-xs"
                >
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <span className="leading-snug">{erroresFormulario.nombre}</span>
                </div>
              )}
            </div>

            <div ref={categoriaContainerRef}>
              <div className="flex items-center justify-between mb-1">
                <label className="block font-medium text-slate-700">
                  Categoría <span className="text-red-500">*</span>
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setUsarCategoriaPersonalizada((prev) => !prev);
                    limpiarErrorCampo('categoria');
                  }}
                  className="text-[11px] font-semibold text-[#0F6CBD] hover:underline"
                >
                  {usarCategoriaPersonalizada ? 'Elegir de lista' : 'Otra categoría'}
                </button>
              </div>
              {usarCategoriaPersonalizada ? (
                <input
                  ref={categoriaInputRef}
                  type="text"
                  value={categoriaPersonalizada}
                  onChange={(e) => {
                    setCategoriaPersonalizada(e.target.value);
                    limpiarErrorCampo('categoria');
                  }}
                  onInput={() => limpiarErrorCampo('categoria')}
                  onKeyDown={() => limpiarErrorCampo('categoria')}
                  placeholder="Escribe el nombre de la categoría..."
                  className={`w-full px-3 py-2 text-xs rounded-md focus:outline-none focus:ring-2 ${
                    erroresFormulario.categoria
                      ? 'border border-red-400 bg-red-50/50 focus:ring-red-400'
                      : 'border border-slate-300 bg-white focus:ring-[#0F6CBD]'
                  }`}
                />
              ) : (
                <select
                  ref={categoriaSelectRef}
                  value={categoria}
                  onChange={(e) => {
                    setCategoria(e.target.value);
                    limpiarErrorCampo('categoria');
                  }}
                  className={`w-full px-3 py-2 text-xs rounded-md focus:outline-none focus:ring-2 ${
                    erroresFormulario.categoria
                      ? 'border border-red-400 bg-red-50/50 focus:ring-red-400 text-slate-900'
                      : 'border border-slate-300 bg-white focus:ring-[#0F6CBD] text-slate-700'
                  }`}
                >
                  <option value="" disabled className="text-slate-400">
                    -- Selecciona una categoría obligatoria --
                  </option>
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
              {erroresFormulario.categoria && (
                <div
                  role="alert"
                  className="animate-slide-down-msg mt-1.5 p-2 rounded-md bg-red-50 border border-red-200 text-red-700 text-xs font-medium flex items-start gap-1.5 shadow-xs"
                >
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <span className="leading-snug">{erroresFormulario.categoria}</span>
                </div>
              )}
            </div>
          </div>

          {/* Grupo 2: Precios */}
          <div ref={preciosContainerRef} className="space-y-3 p-3.5 rounded-lg bg-slate-50 border border-slate-200">
            <div className="font-bold text-slate-800 text-xs uppercase tracking-wider mb-2">
              2. Precios (MXN)
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Costo de compra <span className="text-red-500">*</span>
                </label>
                <input
                  ref={precioCostoInputRef}
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="0.00"
                  value={precioCosto}
                  onChange={(e) => {
                    setPrecioCosto(e.target.value);
                    limpiarErrorCampo('precioCosto');
                  }}
                  onInput={() => limpiarErrorCampo('precioCosto')}
                  onKeyDown={() => limpiarErrorCampo('precioCosto')}
                  className={`w-full px-3 py-2 text-xs tabular-nums rounded-md focus:outline-none focus:ring-2 ${
                    erroresFormulario.precioCosto
                      ? 'border border-red-400 bg-red-50/50 focus:ring-red-400'
                      : 'border border-slate-300 bg-white focus:ring-[#0F6CBD]'
                  }`}
                />
                {erroresFormulario.precioCosto && (
                  <div
                    role="alert"
                    className="animate-slide-down-msg mt-1.5 p-2 rounded-md bg-red-50 border border-red-200 text-red-700 text-xs font-medium flex items-start gap-1.5 shadow-xs"
                  >
                    <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    <span className="leading-snug">{erroresFormulario.precioCosto}</span>
                  </div>
                )}
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Precio de venta <span className="text-red-500">*</span>
                </label>
                <input
                  ref={precioVentaInputRef}
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="0.00"
                  value={precioVenta}
                  onChange={(e) => {
                    setPrecioVenta(e.target.value);
                    limpiarErrorCampo('precioVenta');
                  }}
                  onInput={() => limpiarErrorCampo('precioVenta')}
                  onKeyDown={() => limpiarErrorCampo('precioVenta')}
                  className={`w-full px-3 py-2 text-xs tabular-nums rounded-md focus:outline-none focus:ring-2 ${
                    erroresFormulario.precioVenta
                      ? 'border border-red-400 bg-red-50/50 focus:ring-red-400'
                      : 'border border-slate-300 bg-white focus:ring-[#0F6CBD]'
                  }`}
                />
                {erroresFormulario.precioVenta && (
                  <div
                    role="alert"
                    className="animate-slide-down-msg mt-1.5 p-2 rounded-md bg-red-50 border border-red-200 text-red-700 text-xs font-medium flex items-start gap-1.5 shadow-xs"
                  >
                    <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    <span className="leading-snug">{erroresFormulario.precioVenta}</span>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Grupo 3: Existencias */}
          <div ref={existenciasContainerRef} className="space-y-3 p-3.5 rounded-lg bg-slate-50 border border-slate-200">
            <div className="font-bold text-slate-800 text-xs uppercase tracking-wider mb-2">
              3. Control de Existencias
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Stock Inicial <span className="text-red-500">*</span>
                </label>
                <input
                  ref={stockActualInputRef}
                  type="number"
                  min="0"
                  placeholder="0"
                  value={stockActual}
                  onChange={(e) => {
                    setStockActual(e.target.value);
                    limpiarErrorCampo('stockActual');
                  }}
                  onInput={() => limpiarErrorCampo('stockActual')}
                  onKeyDown={() => limpiarErrorCampo('stockActual')}
                  className={`w-full px-2.5 py-2 text-xs tabular-nums rounded-md focus:outline-none focus:ring-2 ${
                    erroresFormulario.stockActual
                      ? 'border border-red-400 bg-red-50/50 focus:ring-red-400'
                      : 'border border-slate-300 bg-white focus:ring-[#0F6CBD]'
                  }`}
                />
                <span className="text-[10px] text-slate-500 block mt-0.5">Disp. actual</span>
                {erroresFormulario.stockActual && (
                  <div
                    role="alert"
                    className="animate-slide-down-msg mt-1.5 p-2 rounded-md bg-red-50 border border-red-200 text-red-700 text-xs font-medium flex items-start gap-1.5 shadow-xs"
                  >
                    <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    <span className="leading-snug">{erroresFormulario.stockActual}</span>
                  </div>
                )}
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Stock Mín. <span className="text-red-500">*</span>
                </label>
                <input
                  ref={stockMinimoInputRef}
                  type="number"
                  min="0"
                  placeholder="0"
                  value={stockMinimo}
                  onChange={(e) => {
                    setStockMinimo(e.target.value);
                    limpiarErrorCampo('stockMinimo');
                  }}
                  onInput={() => limpiarErrorCampo('stockMinimo')}
                  onKeyDown={() => limpiarErrorCampo('stockMinimo')}
                  className={`w-full px-2.5 py-2 text-xs tabular-nums rounded-md focus:outline-none focus:ring-2 ${
                    erroresFormulario.stockMinimo
                      ? 'border border-red-400 bg-red-50/50 focus:ring-red-400'
                      : 'border border-slate-300 bg-white focus:ring-[#0F6CBD]'
                  }`}
                />
                <span className="text-[10px] text-slate-500 block mt-0.5">0 = vender todo sin alerta</span>
                {erroresFormulario.stockMinimo && (
                  <div
                    role="alert"
                    className="animate-slide-down-msg mt-1.5 p-2 rounded-md bg-red-50 border border-red-200 text-red-700 text-xs font-medium flex items-start gap-1.5 shadow-xs"
                  >
                    <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    <span className="leading-snug">{erroresFormulario.stockMinimo}</span>
                  </div>
                )}
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Stock Máx. <span className="text-red-500">*</span>
                </label>
                <input
                  ref={stockMaximoInputRef}
                  type="number"
                  min="0"
                  placeholder="0"
                  value={stockMaximo}
                  onChange={(e) => {
                    setStockMaximo(e.target.value);
                    limpiarErrorCampo('stockMaximo');
                  }}
                  onInput={() => limpiarErrorCampo('stockMaximo')}
                  onKeyDown={() => limpiarErrorCampo('stockMaximo')}
                  className={`w-full px-2.5 py-2 text-xs tabular-nums rounded-md focus:outline-none focus:ring-2 ${
                    erroresFormulario.stockMaximo
                      ? 'border border-red-400 bg-red-50/50 focus:ring-red-400'
                      : 'border border-slate-300 bg-white focus:ring-[#0F6CBD]'
                  }`}
                />
                <span className="text-[10px] text-slate-500 block mt-0.5">Tope reabast.</span>
                {erroresFormulario.stockMaximo && (
                  <div
                    role="alert"
                    className="animate-slide-down-msg mt-1.5 p-2 rounded-md bg-red-50 border border-red-200 text-red-700 text-xs font-medium flex items-start gap-1.5 shadow-xs"
                  >
                    <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    <span className="leading-snug">{erroresFormulario.stockMaximo}</span>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Grupo 4: Fotografía */}
          <div className="space-y-3 p-3.5 rounded-lg bg-slate-50 border border-slate-200">
            <div className="font-bold text-slate-800 text-xs uppercase tracking-wider mb-2">
              4. Fotografía del Producto (Opcional)
            </div>
            <div className="flex items-center gap-3">
              {rutaFoto ? (
                <ProductThumbnail
                  src={rutaFoto}
                  alt={
                    nombre.trim() ||
                    (codigoBarras.trim() ? `Producto nuevo (${codigoBarras.trim()})` : 'Producto nuevo')
                  }
                  size="md"
                />
              ) : (
                <div className="w-14 h-14 rounded-lg border border-slate-300 bg-white flex items-center justify-center overflow-hidden shrink-0">
                  <ImagePlus className="w-6 h-6 text-slate-400" />
                </div>
              )}
              <div className="space-y-1.5 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-md cursor-pointer transition-colors">
                    <Upload className="w-3.5 h-3.5 text-[#0F6CBD]" />
                    {rutaFoto ? 'Cambiar imagen' : 'Cargar imagen'}
                    <input type="file" accept="image/*" onChange={handleFileUpload} className="hidden" />
                  </label>
                  <button
                    type="button"
                    onClick={() => openMobilePhotoModal()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-[#0F6CBD] bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md transition-colors"
                    title="Envía este producto al celular para sacar o actualizar su fotografía"
                  >
                    <Smartphone className="w-3.5 h-3.5" />
                    Sacar foto con celular
                  </button>
                  {rutaFoto && (
                    <button
                      type="button"
                      onClick={() => {
                        setRutaFoto(null);
                        setEstadoMsg(null);
                        setEsError(false);
                        onSyncBarcodeToMobile?.({
                          barcode: codigoBarras.trim(),
                          nombre: nombre.trim(),
                          found: editingId !== undefined,
                          hasPhoto: false,
                          photoRemoved: true,
                          source: 'PC (foto eliminada)',
                        });
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-red-700 bg-white hover:bg-red-50 border border-red-200 rounded-md transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Quitar foto
                    </button>
                  )}
                </div>
                <span className="block text-[10px] text-slate-500">
                  Opcional: la foto puede quedar vacía. Escanea el QR con tu teléfono o carga desde PC si deseas agregarla.
                </span>
              </div>
            </div>
            <InlineMobileQrCard url={mobileScannerUrl} compact photoOnly />
          </div>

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
              <div className="flex items-center gap-2">
                <h2 className="text-base font-bold text-slate-900">Catálogo de Productos (MXN)</h2>
                <HelpTooltip
                  title="Catálogo de Productos"
                  description="Permite dar de alta, editar o eliminar productos con su código de barras, foto, precios y sus límites de stock mínimo y máximo. Cuando un producto llega a su stock mínimo (mayor a 0), el sistema avisa que ya se tiene poco producto."
                  example="Si registras 'Vaso #8' con stock mínimo 5 y máximo 50, al vender y quedar 5 piezas verás el aviso de poco producto. Si pones mínimo 0, puedes vender todo sin alertas hasta agotarse."
                />
              </div>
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
                        <label
                          className="group relative inline-flex cursor-pointer"
                          title={prod.rutaFoto ? undefined : 'Agregar foto'}
                          aria-label={`Cambiar foto de ${prod.nombre}`}
                        >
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
                            onClick={() => openMobilePhotoModal(prod)}
                            className="p-1.5 text-slate-600 hover:text-[#0F6CBD] hover:bg-blue-50 rounded"
                            title="Cargar imagen desde PC o tomar foto con celular"
                          >
                            <Camera className="w-4 h-4" />
                          </button>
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
                            onClick={() => handleDeleteProducto(prod)}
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

      {pendingUpdateProduct && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md shadow-xl p-5 space-y-4">
            <div className="space-y-1.5">
              <h3 className="text-base font-bold text-slate-900">
                Producto ya registrado
              </h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                El producto <span className="font-bold text-slate-900">&quot;{pendingUpdateProduct.nombre}&quot;</span>{' '}
                (código <span className="font-mono font-semibold text-slate-800">{pendingUpdateProduct.codigoBarras}</span>)
                ya existe en el inventario. ¿Deseas actualizar su información o modificar su fotografía desde el celular?
              </p>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-center gap-3">
              <ProductThumbnail src={pendingUpdateProduct.rutaFoto} alt={pendingUpdateProduct.nombre} size="sm" />
              <div className="min-w-0 text-xs">
                <div className="font-bold text-slate-900 truncate">{pendingUpdateProduct.nombre}</div>
                <div className="text-slate-500 font-mono">
                  Precio: ${pendingUpdateProduct.precioVenta.toFixed(2)} MXN · Stock: {pendingUpdateProduct.stockActual}
                </div>
              </div>
            </div>
            <div className="flex gap-2 justify-end">
              <button
                type="button"
                onClick={() => setPendingUpdateProduct(null)}
                className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md"
              >
                No, solo consultar
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = pendingUpdateProduct;
                  setPendingUpdateProduct(null);
                  cargarParaEditar(target);
                }}
                className="px-4 py-2 text-xs font-bold text-white bg-[#0F6CBD] hover:bg-[#0c5aa1] rounded-md"
              >
                Sí, actualizar información
              </button>
            </div>
          </div>
        </div>
      )}
      {pendingDeleteProduct && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md shadow-xl p-5 space-y-4">
            <div className="space-y-1.5">
              <h3 className="text-base font-bold text-slate-900">
                Confirmar eliminación de producto
              </h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                ¿Estás seguro de eliminar <span className="font-bold text-slate-900">&quot;{pendingDeleteProduct.nombre}&quot;</span>{' '}
                (código <span className="font-mono font-semibold text-slate-800">{pendingDeleteProduct.codigoBarras}</span>)? Esta acción también elimina su historial de ventas en la sesión y no se puede deshacer.
              </p>
            </div>
            <div className="flex gap-2 justify-end">
              <button
                type="button"
                onClick={() => setPendingDeleteProduct(null)}
                className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={confirmDeleteProducto}
                className="px-4 py-2 text-xs font-bold text-white bg-red-600 hover:bg-red-700 rounded-md"
              >
                Sí, eliminar producto
              </button>
            </div>
          </div>
        </div>
      )}
      {mobilePhotoModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-xl shadow-xl p-5 space-y-4">
            <div className="space-y-1">
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Camera className="w-4 h-4 text-[#0F6CBD]" />
                <span>Fotografía del producto (PC o celular)</span>
              </h3>
              <p className="text-xs text-slate-600">
                Producto: <span className="font-bold text-slate-900">{mobilePhotoModal.nombre}</span>
                {mobilePhotoModal.codigoBarras ? (
                  <>
                    {' '}
                    · Código:{' '}
                    <span className="font-mono font-semibold text-slate-800">
                      {mobilePhotoModal.codigoBarras}
                    </span>
                  </>
                ) : (
                  ' (sin código ingresado aún: la foto se cargará en el formulario)'
                )}
              </p>
            </div>

            {mobilePhotoModal.receivedPhoto ? (
              <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-center gap-2 font-semibold">
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>
                  {mobilePhotoModal.receivedSource === 'pc'
                    ? mobilePhotoModal.productId !== undefined
                      ? '¡Imagen cargada desde la PC y actualizada directamente en el producto!'
                      : '¡Imagen cargada desde la PC y agregada al formulario! Guarda el producto para conservarla.'
                    : mobilePhotoModal.productId !== undefined
                      ? '¡Foto recibida desde el celular y actualizada directamente en el producto!'
                      : '¡Foto recibida desde el celular y agregada al formulario! Guarda el producto para conservarla.'}
                </span>
              </div>
            ) : (
              <div className="p-3 rounded-lg bg-blue-50 border border-blue-200 text-xs text-[#0F6CBD] font-medium">
                El aviso se envió automáticamente a tu celular: si la app ya está abierta se refrescará sola en modo Cámara y Galería; si aún no está abierta, escanea el QR para abrirla o carga una imagen desde tu PC.
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-stretch">
              <div className="border border-slate-200 rounded-lg p-3.5 bg-slate-50 flex flex-col items-center justify-between gap-3">
                <span className="text-[11px] font-semibold text-slate-700">
                  {mobilePhotoModal.receivedPhoto ? 'Foto actualizada' : 'Vista previa actual'}
                </span>
                {mobilePhotoModal.receivedPhoto || mobilePhotoModal.currentPhoto ? (
                  <ProductThumbnail
                    src={mobilePhotoModal.receivedPhoto || mobilePhotoModal.currentPhoto || ''}
                    alt={
                      mobilePhotoModal.productId !== undefined
                        ? mobilePhotoModal.nombre
                        : nombre.trim() || mobilePhotoModal.nombre
                    }
                    size="lg"
                  />
                ) : (
                  <div className="w-24 h-24 rounded-lg border border-slate-200 bg-white flex items-center justify-center overflow-hidden">
                    <ImagePlus className="w-8 h-8 text-slate-300" />
                  </div>
                )}
                <div className="w-full space-y-1.5">
                  <label className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-bold text-white bg-[#0F6CBD] hover:bg-[#0c5aa1] rounded-md cursor-pointer transition-colors">
                    <Upload className="w-3.5 h-3.5" />
                    {mobilePhotoModal.receivedPhoto || mobilePhotoModal.currentPhoto
                      ? 'Cambiar imagen desde PC'
                      : 'Cargar imagen desde PC'}
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handleModalPcPhotoUpload}
                      className="hidden"
                    />
                  </label>
                  {(mobilePhotoModal.receivedPhoto || mobilePhotoModal.currentPhoto) && (
                    <button
                      type="button"
                      onClick={handleModalRemovePhoto}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-red-700 bg-white hover:bg-red-50 border border-red-200 rounded-md transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Quitar foto
                    </button>
                  )}
                </div>
              </div>

              <div className="border border-slate-200 rounded-lg p-3.5 bg-slate-50 flex flex-col items-center justify-between gap-2 text-center">
                <div className="space-y-0.5">
                  <span className="text-[11px] font-bold text-slate-800 block">
                    Usar celular como cámara (QR)
                  </span>
                  <span className="text-[10px] text-slate-500 block">
                    Escanea este QR para abrir solo Cámara y Galería en tu teléfono
                  </span>
                </div>
                <div
                  ref={mobileQrHostRef}
                  className="bg-white p-2 rounded-md border border-slate-200 min-h-[168px] flex items-center justify-center"
                />
                <div className="w-full flex items-center gap-1.5">
                  <input
                    type="text"
                    readOnly
                    value={mobilePhotoUrl}
                    className="flex-1 px-2 py-1 text-[10px] font-mono bg-white border border-slate-300 rounded text-slate-700"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(mobilePhotoUrl);
                        setCopiedMobileUrl(true);
                      } catch {
                        setCopiedMobileUrl(false);
                      }
                    }}
                    className="px-2 py-1 text-[10px] font-semibold bg-white border border-slate-300 rounded hover:bg-slate-100 inline-flex items-center gap-1"
                  >
                    <Copy className="w-3 h-3" />
                    {copiedMobileUrl ? 'Copiado' : 'Copiar'}
                  </button>
                </div>
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setMobilePhotoModal(null)}
                className="px-4 py-2 text-xs font-bold text-white bg-[#0F6CBD] hover:bg-[#0c5aa1] rounded-md"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
