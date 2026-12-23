/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Clock,
  Home,
  Package,
  Settings,
  ShoppingCart,
  TrendingUp,
} from 'lucide-react';
import {
  INITIAL_CAJA_SESION,
  INITIAL_COMPRAS,
  INITIAL_GASTOS_CAJA,
  INITIAL_MOVIMIENTOS,
  INITIAL_MOVIMIENTOS_STOCK,
  INITIAL_PRODUCTOS,
  INITIAL_PROVEEDORES,
} from './data/seedData';
import { getNextEffectiveFolio } from './utils/folio';
import {
  CajaSesion,
  Compra,
  ConfiguracionNegocio,
  DesktopPhotoContextPayload,
  GastoCaja,
  InventarioFisicoSesion,
  MovimientoStock,
  MovimientoVenta,
  Producto,
  Proveedor,
  TipoMovimientoStock,
  Usuario,
  CartItem,
  MetodoPago,
  SalePaymentDetails,
} from './types/inventory';
import { DashboardView } from './components/DashboardView';
import { VentasHubView } from './components/VentasHubView';
import { InventarioHubView } from './components/InventarioHubView';
import { ProveedoresView } from './components/ProveedoresView';
import { ReportesView } from './components/ReportesView';
import { AdministracionHubView, AdminSubTab } from './components/AdministracionHubView';
import { MobileScannerPage } from './components/MobileScannerPage';
import { VentaRapidaModal } from './components/VentaRapidaModal';
import { NuevoProductoModal } from './components/NuevoProductoModal';
import { SplashScreen } from './components/SplashScreen';
import {
  DEFAULT_SCANNER_CONFIG,
  normalizeBarcodePreserveZeros,
  UniversalScannerHub,
} from './services/universalScannerHub';
import { findByEquivalentBarcode } from './utils/barcodeMatch';
import {
  ScannerConfig,
  ScannerDeviceInfo,
  ScannerLogEntry,
  ScanReading,
} from './types/scanner';
import {
  ExcelImportResult,
  exportInventoryToExcel,
  importInventoryFromExcel,
} from './utils/excelExport';
import { playScannerBeep } from './utils/barcode';
import { evaluateStockAlert, evaluateMinQuantityAlert, StockAlertPayload } from './utils/stockAlerts';

type SectionKey =
  | 'inicio'
  | 'ventas'
  | 'inventario'
  | 'compras'
  | 'reportes'
  | 'administracion';

const STORAGE_KEYS = {
  productos: 'stockpro_windows_productos_mxn_v3',
  movimientos: 'stockpro_windows_movimientos_mxn_v3',
  scannerConfig: 'stockpro_scanner_config_v1',
  proveedores: 'stockpro_proveedores_v1',
  compras: 'stockpro_compras_v1',
  movimientosStock: 'stockpro_movimientos_stock_v1',
  sesionesFisicas: 'stockpro_sesiones_fisicas_v1',
  cajaSesion: 'stockpro_caja_sesion_v1',
  gastosCaja: 'stockpro_gastos_caja_v1',
  historialCaja: 'stockpro_historial_caja_v1',
  configNegocio: 'stockpro_config_negocio_v1',
  usuarios: 'stockpro_usuarios_v1',
  demoSeeded: 'stockpro_web_demo_seeded_v1',
};

const sortProductosByName = (list: Producto[]) =>
  [...list].sort((a, b) =>
    a.nombre.localeCompare(b.nombre, 'es-MX', { sensitivity: 'base', numeric: true })
  );

export default function App() {
  useEffect(() => {
    const handleButtonClickFlash = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      const btn = target.closest(
        'button:not(:disabled), label.cursor-pointer:not([data-no-press-blue="true"])'
      ) as HTMLElement | null;
      if (!btn) return;
      btn.setAttribute('data-btn-clicked', 'true');
      window.setTimeout(() => {
        btn.removeAttribute('data-btn-clicked');
      }, 220);
    };
    document.addEventListener('click', handleButtonClickFlash, true);
    return () => document.removeEventListener('click', handleButtonClickFlash, true);
  }, []);

  if (
    typeof window !== 'undefined' &&
    window.location.pathname.startsWith('/mobile-scanner')
  ) {
    return <MobileScannerPage />;
  }

  return <DesktopApp />;
}

function DesktopApp() {
  const [showSplash, setShowSplash] = useState(true);
  const [section, setSection] = useState<SectionKey>('inicio');
  const [adminRequestedSubTab, setAdminRequestedSubTab] = useState<{
    tab: AdminSubTab;
    seq: number;
  } | null>(null);
  const [abrirPantallaAlEscanear, setAbrirPantallaAlEscanear] = useState(false);
  const [carrito, setCarrito] = useState<CartItem[]>([]);
  const [globalBanner, setGlobalBanner] = useState<{ text: string; isError: boolean } | null>(
    null
  );
  const [ventaRapidaProductoId, setVentaRapidaProductoId] = useState<number | null>(null);
  const ventaRapidaProductoIdRef = useRef<number | null>(ventaRapidaProductoId);
  ventaRapidaProductoIdRef.current = ventaRapidaProductoId;
  const [codigoModalDesconocido, setCodigoModalDesconocido] = useState<string | null>(null);
  const codigoModalDesconocidoRef = useRef<string | null>(codigoModalDesconocido);
  codigoModalDesconocidoRef.current = codigoModalDesconocido;
  const [unsavedModalScanNotice, setUnsavedModalScanNotice] = useState<{
    scannedCode: string;
    sameCode: boolean;
    existingProductName?: string;
    sourceLabel: string;
    seq: number;
  } | null>(null);
  const [pendingRegisteredScanPrompt, setPendingRegisteredScanPrompt] = useState<{
    product: Producto;
    sourceLabel: string;
  } | null>(null);
  const [pendingRepeatPosScanPrompt, setPendingRepeatPosScanPrompt] = useState<{
    product: Producto;
    currentQty: number;
    sourceLabel: string;
  } | null>(null);
  const [stockAlertModal, setStockAlertModal] = useState<StockAlertPayload | null>(null);
  const confirmedRepeatProductIdsRef = useRef<Set<number>>(new Set());
  const carritoRef = useRef<CartItem[]>(carrito);
  carritoRef.current = carrito;
  const eventSeqRef = useRef(0);
  const nextEventSeq = useCallback(() => {
    eventSeqRef.current += 1;
    return eventSeqRef.current;
  }, []);
  const [inventoryScanEvent, setInventoryScanEvent] = useState<{ code: string; seq: number } | null>(null);
  const [editProductEvent, setEditProductEvent] = useState<{ productId: number; seq: number } | null>(null);
  const [locatedProductEvent, setLocatedProductEvent] = useState<{ productId: number; seq: number } | null>(null);
  const [mobilePhotoEvent, setMobilePhotoEvent] = useState<{
    dataUrl: string;
    barcode?: string;
    fileName?: string;
    seq: number;
  } | null>(null);
  const [nuevoModalPhotoCtx, setNuevoModalPhotoCtx] =
    useState<DesktopPhotoContextPayload | null>(null);
  const [inventarioPhotoCtx, setInventarioPhotoCtx] =
    useState<DesktopPhotoContextPayload | null>(null);
  const [ahora, setAhora] = useState<Date>(() => new Date());
  const handleSplashFinish = useCallback(() => setShowSplash(false), []);

  const scannerHubRef = useRef<UniversalScannerHub | null>(null);
  if (!scannerHubRef.current) {
    let initialCfg = DEFAULT_SCANNER_CONFIG;
    try {
      const savedCfg = localStorage.getItem(STORAGE_KEYS.scannerConfig);
      if (savedCfg) {
        initialCfg = { ...DEFAULT_SCANNER_CONFIG, ...(JSON.parse(savedCfg) as Partial<ScannerConfig>) };
      }
    } catch {
      // fallback
    }
    const hub = new UniversalScannerHub(initialCfg);
    hub.upsertDevice({
      id: 'HID-UNIVERSAL',
      type: 'usb-hid',
      name: 'Receptor Universal HID (USB / Bluetooth Teclado)',
      connectionMethod: 'HID Plug & Play',
      status: 'Conectado',
      detail: 'Captura automática en cualquier pantalla',
      canToggleConnection: true,
    });
    scannerHubRef.current = hub;
  }
  const scannerHub = scannerHubRef.current;

  const [scannerDevices, setScannerDevices] = useState<ScannerDeviceInfo[]>(() =>
    scannerHub.getDevices()
  );
  const [scannerLogs, setScannerLogs] = useState<ScannerLogEntry[]>(() =>
    scannerHub.getLogs()
  );
  const [scannerConfig, setScannerConfig] = useState<ScannerConfig>(() =>
    scannerHub.getConfig()
  );

  useEffect(() => {
    const sync = () => {
      setScannerDevices(scannerHub.getDevices());
      setScannerLogs(scannerHub.getLogs());
      setScannerConfig(scannerHub.getConfig());
    };
    sync();
    return scannerHub.subscribeState(sync);
  }, [scannerHub]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setAhora(new Date());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const hidLastKeyTimeRef = useRef<number>(0);
  const hidFlushTimerRef = useRef<number | null>(null);

  const shouldSeedWebDemo = useMemo(() => {
    try {
      const alreadySeeded = localStorage.getItem(STORAGE_KEYS.demoSeeded) === 'true';
      const savedProds = localStorage.getItem(STORAGE_KEYS.productos);
      if (!savedProds) return true;
      const parsed = JSON.parse(savedProds);
      if (Array.isArray(parsed) && parsed.length === 0 && !alreadySeeded) {
        return true;
      }
      return false;
    } catch {
      return true;
    }
  }, []);

  useEffect(() => {
    if (!shouldSeedWebDemo) return;
    try {
      localStorage.setItem(STORAGE_KEYS.demoSeeded, 'true');
    } catch {
      // ignore
    }
  }, [shouldSeedWebDemo]);

  const [productos, setProductos] = useState<Producto[]>(() => {
    if (shouldSeedWebDemo) {
      return sortProductosByName(INITIAL_PRODUCTOS);
    }
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.productos);
      if (saved) {
        const parsed = JSON.parse(saved) as Array<Partial<Producto> & Omit<Producto, 'stockMaximo'>>;
        return sortProductosByName(
          parsed.map((p) => ({
            ...p,
            stockMaximo:
              typeof p.stockMaximo === 'number' && Number.isFinite(p.stockMaximo)
                ? p.stockMaximo
                : Math.max(p.stockActual ?? 0, (p.stockMinimo ?? 5) * 4, 40),
          }))
        );
      }
    } catch {
      // fallback
    }
    return sortProductosByName(INITIAL_PRODUCTOS);
  });

  const [movimientos, setMovimientos] = useState<MovimientoVenta[]>(() => {
    if (shouldSeedWebDemo) {
      return INITIAL_MOVIMIENTOS;
    }
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.movimientos);
      if (saved) return JSON.parse(saved) as MovimientoVenta[];
    } catch {
      // fallback
    }
    return INITIAL_MOVIMIENTOS;
  });

  const [proveedores, setProveedores] = useState<Proveedor[]>(() => {
    if (shouldSeedWebDemo) {
      return INITIAL_PROVEEDORES;
    }
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.proveedores);
      if (saved) {
        const parsed = JSON.parse(saved) as Proveedor[];
        if (parsed.length > 0) return parsed;
      }
    } catch {
      // ignore
    }
    return INITIAL_PROVEEDORES;
  });

  const [compras, setCompras] = useState<Compra[]>(() => {
    if (shouldSeedWebDemo) {
      return INITIAL_COMPRAS;
    }
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.compras);
      if (saved) return JSON.parse(saved) as Compra[];
    } catch {
      // ignore
    }
    return INITIAL_COMPRAS;
  });

  const [movimientosStock, setMovimientosStock] = useState<MovimientoStock[]>(() => {
    if (shouldSeedWebDemo) {
      return INITIAL_MOVIMIENTOS_STOCK;
    }
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.movimientosStock);
      if (saved) return JSON.parse(saved) as MovimientoStock[];
    } catch {
      // ignore
    }
    return INITIAL_MOVIMIENTOS_STOCK;
  });

  const [sesionesFisicas, setSesionesFisicas] = useState<InventarioFisicoSesion[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.sesionesFisicas);
      if (saved) return JSON.parse(saved) as InventarioFisicoSesion[];
    } catch {
      // ignore
    }
    return [];
  });

  const [cajaSesion, setCajaSesion] = useState<CajaSesion>(() => {
    if (shouldSeedWebDemo) {
      return INITIAL_CAJA_SESION;
    }
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.cajaSesion);
      if (saved) return JSON.parse(saved) as CajaSesion;
    } catch {
      // ignore
    }
    return INITIAL_CAJA_SESION;
  });

  const [gastosCaja, setGastosCaja] = useState<GastoCaja[]>(() => {
    if (shouldSeedWebDemo) {
      return INITIAL_GASTOS_CAJA;
    }
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.gastosCaja);
      if (saved) return JSON.parse(saved) as GastoCaja[];
    } catch {
      // ignore
    }
    return INITIAL_GASTOS_CAJA;
  });

  const [historialCaja, setHistorialCaja] = useState<CajaSesion[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.historialCaja);
      if (saved) return JSON.parse(saved) as CajaSesion[];
    } catch {
      // ignore
    }
    return [];
  });

  const [configNegocio, setConfigNegocio] = useState<ConfiguracionNegocio>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.configNegocio);
      if (saved) return JSON.parse(saved) as ConfiguracionNegocio;
    } catch {
      // ignore
    }
    return {
      nombreEmpresa: 'StockPro Windows Sucursal Principal',
      rfc: 'STK240101ABC',
      direccion: 'Av. Principal #500, Col. Centro, CP 01000',
      telefono: '5555123456',
      mensajeTicket: '¡Gracias por su compra! Conserve su ticket para cualquier cambio.',
      ivaPorcentaje: 16,
    };
  });

  const [usuarios, setUsuarios] = useState<Usuario[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.usuarios);
      if (saved) return JSON.parse(saved) as Usuario[];
    } catch {
      // ignore
    }
    return [
      { id: 1, nombre: 'Administrador General', usuario: 'admin', rol: 'Administrador', activo: true },
      { id: 2, nombre: 'Cajero Turno 1', usuario: 'cajero1', rol: 'Cajero', activo: true },
      { id: 3, nombre: 'Almacenista', usuario: 'almacen', rol: 'Almacenista', activo: true },
    ];
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.productos, JSON.stringify(productos));
      localStorage.setItem(STORAGE_KEYS.movimientos, JSON.stringify(movimientos));
      localStorage.setItem(STORAGE_KEYS.proveedores, JSON.stringify(proveedores));
      localStorage.setItem(STORAGE_KEYS.compras, JSON.stringify(compras));
      localStorage.setItem(STORAGE_KEYS.movimientosStock, JSON.stringify(movimientosStock));
      localStorage.setItem(STORAGE_KEYS.sesionesFisicas, JSON.stringify(sesionesFisicas));
      localStorage.setItem(STORAGE_KEYS.cajaSesion, JSON.stringify(cajaSesion));
      localStorage.setItem(STORAGE_KEYS.gastosCaja, JSON.stringify(gastosCaja));
      localStorage.setItem(STORAGE_KEYS.historialCaja, JSON.stringify(historialCaja));
      localStorage.setItem(STORAGE_KEYS.configNegocio, JSON.stringify(configNegocio));
      localStorage.setItem(STORAGE_KEYS.usuarios, JSON.stringify(usuarios));
    } catch {
      // ignore
    }
  }, [productos, movimientos, proveedores, compras, movimientosStock, sesionesFisicas, cajaSesion, gastosCaja, historialCaja, configNegocio, usuarios]);

  const showBanner = useCallback((text: string, isError = false) => {
    setGlobalBanner({ text, isError });
  }, []);

  const notifyStockAlert = useCallback(
    (alert: StockAlertPayload) => {
      setStockAlertModal(alert);
      showBanner(alert.message, alert.severity === 'danger');
      if (scannerConfig.wifiServerEnabled) {
        fetch('/api/scanner/stock-alert', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(alert),
        }).catch(() => {});
      }
    },
    [showBanner, scannerConfig.wifiServerEnabled]
  );

  const handleSaveProveedor = (data: Omit<Proveedor, 'id'>, editingId?: number) => {
    if (editingId !== undefined) {
      setProveedores((prev) => prev.map((p) => (p.id === editingId ? { ...p, ...data } : p)));
    } else {
      const nextId = proveedores.reduce((m, p) => Math.max(m, p.id), 0) + 1;
      setProveedores((prev) => [...prev, { id: nextId, ...data }]);
    }
  };

  const handleRegistrarCompra = (data: Omit<Compra, 'id' | 'fechaHora'>): { ok: boolean; message: string } => {
    if (!data.items || data.items.length === 0) {
      return { ok: false, message: 'Agrega al menos un producto a la orden de compra.' };
    }
    if (data.items.some((i) => i.cantidad <= 0 || i.costoUnitario < 0 || !Number.isFinite(i.cantidad) || !Number.isFinite(i.costoUnitario))) {
      return { ok: false, message: 'Las cantidades de compra deben ser mayores a 0 y los costos no pueden ser negativos.' };
    }
    const provExists = proveedores.some((p) => p.id === data.proveedorId);
    if (!provExists) {
      return { ok: false, message: 'Selecciona un proveedor válido antes de confirmar la compra.' };
    }

    const nextId = compras.reduce((m, c) => Math.max(m, c.id), 0) + 1;
    const nowIso = new Date().toISOString();
    const nuevaCompra: Compra = {
      id: nextId,
      fechaHora: nowIso,
      ...data,
    };

    setProductos((prev) =>
      prev.map((p) => {
        const match = data.items.find((i) => i.productoId === p.id);
        if (!match) return p;
        return {
          ...p,
          stockActual: p.stockActual + match.cantidad,
          precioCosto: match.costoUnitario > 0 ? match.costoUnitario : p.precioCosto,
        };
      })
    );

    const baseKardexId = movimientosStock.reduce((m, x) => Math.max(m, x.id), 0) + 1;
    const nuevosKardex: MovimientoStock[] = data.items.map((item, idx) => ({
      id: baseKardexId + idx,
      productoId: item.productoId,
      tipo: 'Entrada',
      cantidad: item.cantidad,
      motivo: `Recepción de Compra ${data.folio}`,
      usuario: 'Administrador',
      fechaHora: nowIso,
    }));

    setMovimientosStock((prev) => [...nuevosKardex, ...prev]);
    setCompras((prev) => [nuevaCompra, ...prev]);
    return { ok: true, message: `Compra ${data.folio} registrada y stock actualizado automáticamente.` };
  };

  const handleRegistrarMovimientoStock = (data: {
    productoId: number;
    tipo: TipoMovimientoStock;
    cantidad: number;
    motivo: string;
    almacenOrigen?: string;
    almacenDestino?: string;
  }): { ok: boolean; message: string } => {
    const prod = productos.find((p) => p.id === data.productoId);
    if (!prod) return { ok: false, message: 'No hay producto seleccionado o no existe en inventario.' };
    if (!data.motivo.trim()) return { ok: false, message: 'El motivo del movimiento es obligatorio.' };
    if (!Number.isFinite(data.cantidad) || data.cantidad < 0 || (data.tipo !== 'Ajuste' && data.cantidad <= 0)) {
      return {
        ok: false,
        message:
          data.tipo === 'Ajuste'
            ? 'Ingresa una cantidad válida mayor o igual a 0.'
            : 'Ingresa una cantidad válida mayor a 0.',
      };
    }

    if ((data.tipo === 'Salida' || data.tipo === 'Traspaso') && data.cantidad > prod.stockActual) {
      return {
        ok: false,
        message: `Stock insuficiente para ${data.tipo.toLowerCase()}. Disponible: ${prod.stockActual}.`,
      };
    }

    if (
      data.tipo === 'Traspaso' &&
      data.almacenOrigen?.trim().toLowerCase() === data.almacenDestino?.trim().toLowerCase()
    ) {
      return {
        ok: false,
        message: 'El almacén de origen y destino deben ser distintos en un traspaso.',
      };
    }

    const nextStock =
      data.tipo === 'Entrada' || data.tipo === 'Devolucion'
        ? prod.stockActual + data.cantidad
        : data.tipo === 'Salida'
          ? prod.stockActual - data.cantidad
          : data.tipo === 'Ajuste'
            ? data.cantidad
            : prod.stockActual;

    setProductos((prev) =>
      prev.map((p) => (p.id === prod.id ? { ...p, stockActual: nextStock } : p))
    );

    const nextMovId = movimientosStock.reduce((m, x) => Math.max(m, x.id), 0) + 1;
    const nowIso = new Date().toISOString();
    const nuevoMov: MovimientoStock = {
      id: nextMovId,
      fechaHora: nowIso,
      usuario: 'Administrador',
      ...data,
    };

    setMovimientosStock((prev) => [nuevoMov, ...prev]);
    return { ok: true, message: `Movimiento de ${data.tipo} registrado. Stock actual de '${prod.nombre}': ${nextStock}.` };
  };

  const handleAplicarAjustesFisicos = (sesionData: Omit<InventarioFisicoSesion, 'id' | 'fechaHora'>): { ok: boolean; message: string } => {
    if (!sesionData.items || sesionData.items.length === 0) {
      return { ok: false, message: 'No hay productos en el catálogo para auditar.' };
    }
    const nextId = sesionesFisicas.reduce((m, s) => Math.max(m, s.id), 0) + 1;
    const nowIso = new Date().toISOString();
    const nuevaSesion: InventarioFisicoSesion = {
      id: nextId,
      fechaHora: nowIso,
      ...sesionData,
    };

    setProductos((prev) =>
      prev.map((p) => {
        const match = sesionData.items.find((i) => i.productoId === p.id);
        if (!match) return p;
        return { ...p, stockActual: match.stockFisico };
      })
    );

    setSesionesFisicas((prev) => [nuevaSesion, ...prev]);
    return { ok: true, message: `Inventario físico #${nextId} aplicado correctamente. Stock actualizado contra conteo físico.` };
  };

  const handleAbrirCaja = (fondo: number) => {
    setCajaSesion({
      id: cajaSesion.id + 1,
      fechaApertura: new Date().toISOString(),
      fondoInicial: fondo,
      retirosTotal: 0,
      gastosTotal: 0,
      ventasEfectivoTotal: 0,
      ventasTarjetaTotal: 0,
      ventasTransferenciaTotal: 0,
      ventasMixtoTotal: 0,
      estado: 'Abierta',
    });
    setGastosCaja([]);
  };

  const handleRegistrarGasto = (descripcion: string, monto: number) => {
    const nextGastoId = gastosCaja.reduce((m, g) => Math.max(m, g.id), 0) + 1;
    const nuevoGasto: GastoCaja = {
      id: nextGastoId,
      descripcion,
      monto,
      fechaHora: new Date().toISOString(),
      usuario: 'Administrador',
    };
    setGastosCaja((prev) => [...prev, nuevoGasto]);
    setCajaSesion((prev) => ({ ...prev, gastosTotal: prev.gastosTotal + monto }));
  };

  const handleCerrarCaja = (
    observaciones: string,
    cierreResumen?: {
      efectivoEsperado?: number;
      efectivoContado?: number;
      ventasEfectivoTotal?: number;
      ventasTarjetaTotal?: number;
      ventasTransferenciaTotal?: number;
      ventasMixtoTotal?: number;
    }
  ) => {
    const fechaCierre = new Date().toISOString();
    const esperado =
      cierreResumen?.efectivoEsperado !== undefined
        ? Number(cierreResumen.efectivoEsperado.toFixed(2))
        : Math.max(0, Number((cajaSesion.fondoInicial + cajaSesion.ventasEfectivoTotal - cajaSesion.gastosTotal).toFixed(2)));
    const contado =
      cierreResumen?.efectivoContado !== undefined
        ? Number(cierreResumen.efectivoContado.toFixed(2))
        : undefined;
    const diferencia =
      contado !== undefined ? Number((contado - esperado).toFixed(2)) : undefined;

    const sesionCerrada: CajaSesion = {
      ...cajaSesion,
      ventasEfectivoTotal: cierreResumen?.ventasEfectivoTotal ?? cajaSesion.ventasEfectivoTotal,
      ventasTarjetaTotal: cierreResumen?.ventasTarjetaTotal ?? cajaSesion.ventasTarjetaTotal,
      ventasTransferenciaTotal: cierreResumen?.ventasTransferenciaTotal ?? cajaSesion.ventasTransferenciaTotal ?? 0,
      ventasMixtoTotal: cierreResumen?.ventasMixtoTotal ?? cajaSesion.ventasMixtoTotal ?? 0,
      efectivoEsperado: esperado,
      efectivoContado: contado,
      diferencia,
      fechaCierre,
      estado: 'Cerrada',
      observaciones,
    };

    setCajaSesion(sesionCerrada);
    setHistorialCaja((prev) => [sesionCerrada, ...prev]);
  };

  const handleSaveConfig = (next: ConfiguracionNegocio) => {
    setConfigNegocio(next);
  };

  const handleSaveUsuario = (user: Omit<Usuario, 'id'>, editingId?: number) => {
    if (editingId !== undefined) {
      setUsuarios((prev) => prev.map((u) => (u.id === editingId ? { ...u, ...user } : u)));
    } else {
      const nextId = usuarios.reduce((m, u) => Math.max(m, u.id), 0) + 1;
      setUsuarios((prev) => [...prev, { id: nextId, ...user }]);
    }
  };

  const handleSaveProducto = (
    data: Omit<Producto, 'id' | 'vendidosTotales'>,
    editingId?: number
  ): { ok: boolean; message: string } => {
    const code = data.codigoBarras.trim();
    const nombreTrim = data.nombre.trim();
    if (!code || !nombreTrim) {
      return { ok: false, message: 'El código de barras y el nombre son obligatorios.' };
    }
    if (
      !Number.isFinite(data.precioCosto) ||
      data.precioCosto < 0 ||
      !Number.isFinite(data.precioVenta) ||
      data.precioVenta < 0 ||
      !Number.isFinite(data.stockActual) ||
      data.stockActual < 0
    ) {
      return { ok: false, message: 'Precios y existencias no pueden ser negativos.' };
    }

    const duplicate = productos.find(
      (p) => p.codigoBarras.trim().toLowerCase() === code.toLowerCase() && p.id !== editingId
    );
    if (duplicate) {
      return {
        ok: false,
        message: `Ya existe otro producto con el código ${code} (${duplicate.nombre}).`,
      };
    }

    const cleanData = { ...data, codigoBarras: code, nombre: nombreTrim };

    if (editingId !== undefined) {
      setProductos((prev) =>
        sortProductosByName(prev.map((p) => (p.id === editingId ? { ...p, ...cleanData } : p)))
      );
      return { ok: true, message: `Producto '${cleanData.nombre}' actualizado.` };
    }

    const nextId = productos.reduce((max, p) => Math.max(max, p.id), 0) + 1;
    const nuevo: Producto = {
      id: nextId,
      vendidosTotales: 0,
      ...cleanData,
    };
    setProductos((prev) => sortProductosByName([...prev, nuevo]));
    return { ok: true, message: `Producto '${nuevo.nombre}' guardado en inventario.` };
  };

  const handleCreateFromPos = (
    data: Omit<Producto, 'id' | 'vendidosTotales'>
  ):
    | { ok: true; producto: Producto }
    | { ok: false; message: string; existingProduct?: Producto } => {
    const code = data.codigoBarras.trim();
    const nombreTrim = data.nombre.trim();
    if (!code || !nombreTrim) {
      return { ok: false, message: 'El código de barras y el nombre son obligatorios.' };
    }
    if (
      !Number.isFinite(data.precioCosto) ||
      data.precioCosto < 0 ||
      !Number.isFinite(data.precioVenta) ||
      data.precioVenta < 0 ||
      !Number.isFinite(data.stockActual) ||
      data.stockActual < 0
    ) {
      return { ok: false, message: 'Precios y existencias no pueden ser negativos.' };
    }

    const duplicate = productos.find(
      (p) => p.codigoBarras.trim().toLowerCase() === code.toLowerCase()
    );
    if (duplicate) {
      return {
        ok: false,
        message: `El código ${code} ya pertenece al producto registrado "${duplicate.nombre}".`,
        existingProduct: duplicate,
      };
    }

    const nextId = productos.reduce((max, p) => Math.max(max, p.id), 0) + 1;
    const nuevo: Producto = {
      id: nextId,
      vendidosTotales: 0,
      ...data,
      codigoBarras: code,
      nombre: nombreTrim,
    };
    setProductos((prev) => sortProductosByName([...prev, nuevo]));
    return { ok: true, producto: nuevo };
  };

  const handleDeleteProducto = (id: number) => {
    setProductos((prev) => prev.filter((p) => p.id !== id));
    setMovimientos((prev) => prev.filter((m) => m.productoId !== id));
    setCarrito((prev) => prev.filter((c) => c.producto.id !== id));
    setVentaRapidaProductoId((curr) => (curr === id ? null : curr));
  };

  const handleReabastecer = useCallback(
    (productoId: number, cantidad: number) => {
      let nombre = '';
      let nuevoStock = 0;
      setProductos((prev) =>
        prev.map((p) => {
          if (p.id !== productoId) return p;
          nombre = p.nombre;
          nuevoStock = p.stockActual + cantidad;
          return { ...p, stockActual: nuevoStock };
        })
      );
      if (nombre) {
        showBanner(`Stock reabastecido: +${cantidad} '${nombre}' (Disponible: ${nuevoStock}).`);
      }
    },
    [showBanner]
  );

  const handleUpdateProductoFoto = useCallback(
    (productId: number, rutaFoto: string | null) => {
      let nombre = '';
      setProductos((prev) =>
        prev.map((p) => {
          if (p.id !== productId) return p;
          nombre = p.nombre;
          return { ...p, rutaFoto };
        })
      );
      setCarrito((prev) =>
        prev.map((c) =>
          c.producto.id === productId
            ? { ...c, producto: { ...c.producto, rutaFoto } }
            : c
        )
      );
      if (nombre) {
        showBanner(
          rutaFoto
            ? `Imagen actualizada para '${nombre}'.`
            : `Imagen eliminada de '${nombre}'.`
        );
      }
    },
    [showBanner]
  );

  const handleAddToCart = useCallback(
    (prod: Producto, cantidad = 1) => {
      const existing = carritoRef.current.find((c) => c.producto.id === prod.id);
      const enCarritoAntes = existing?.cantidad ?? 0;

      if (prod.stockActual <= 0) {
        const alert = evaluateStockAlert({
          producto: prod,
          enCarritoAntes,
          cantidadSolicitada: cantidad,
          agregado: false,
        });
        if (alert) notifyStockAlert(alert);
        return;
      }

      if (enCarritoAntes + cantidad > prod.stockActual) {
        const alert = evaluateStockAlert({
          producto: prod,
          enCarritoAntes,
          cantidadSolicitada: cantidad,
          agregado: false,
        });
        if (alert) notifyStockAlert(alert);
        return;
      }

      const targetQty = enCarritoAntes + cantidad;
      setCarrito((prev) => {
        const current = prev.find((c) => c.producto.id === prod.id);
        if (current) {
          return prev.map((c) =>
            c.producto.id === prod.id ? { ...c, producto: prod, cantidad: targetQty } : c
          );
        }
        return [...prev, { producto: prod, cantidad: targetQty }];
      });

      showBanner(`Agregado al carrito: ${cantidad} × ${prod.nombre}.`);

      const alert = evaluateStockAlert({
        producto: prod,
        enCarritoAntes,
        cantidadSolicitada: cantidad,
        agregado: true,
      });
      if (alert) {
        notifyStockAlert(alert);
      }
    },
    [showBanner, notifyStockAlert]
  );

  const handleUpdateCartQuantity = (productId: number, delta: number): string | null => {
    const prodActual = productos.find((p) => p.id === productId);
    const currentItem = carritoRef.current.find((c) => c.producto.id === productId);
    if (!currentItem) return null;

    const productoEvaluado = prodActual ?? currentItem.producto;
    const maxStock = Math.max(0, productoEvaluado.stockActual);
    const nextQty = currentItem.cantidad + delta;

    if (delta < 0 && nextQty < 1) {
      const alert = evaluateMinQuantityAlert({
        producto: productoEvaluado,
        stockActual: maxStock,
      });
      notifyStockAlert(alert);
      return `La cantidad mínima permitida para '${productoEvaluado.nombre}' es de 1 unidad y la máxima es de ${maxStock} unidad(es) según el stock disponible en inventario. Para eliminar el producto de esta venta, usa el botón Borrar.`;
    }

    if (delta > 0 && nextQty > maxStock) {
      const alert = evaluateStockAlert({
        producto: productoEvaluado,
        enCarritoAntes: currentItem.cantidad,
        cantidadSolicitada: delta,
        agregado: false,
      });
      if (alert) notifyStockAlert(alert);
      return `No puedes vender más de ${maxStock} unidades de '${productoEvaluado.nombre}'. La cantidad mínima es de 1 unidad y la máxima es de ${maxStock} unidades según el stock disponible.`;
    }

    setCarrito((prev) =>
      prev.map((item) => {
        if (item.producto.id !== productId) return item;
        return { ...item, producto: productoEvaluado, cantidad: nextQty };
      })
    );

    if (delta > 0) {
      const alert = evaluateStockAlert({
        producto: productoEvaluado,
        enCarritoAntes: currentItem.cantidad,
        cantidadSolicitada: delta,
        agregado: true,
      });
      if (alert) notifyStockAlert(alert);
    }

    return null;
  };

  const handleCompletarVenta = useCallback(
    (
      items: CartItem[],
      payment: SalePaymentDetails = { metodoPago: 'Efectivo' }
    ): { ok: boolean; message: string } => {
      if (!items || items.length === 0) {
        return {
          ok: false,
          message: 'El carrito está vacío. Escanea o agrega al menos un producto.',
        };
      }
      for (const item of items) {
        const prod = productos.find((p) => p.id === item.producto.id);
        if (!prod || item.cantidad <= 0 || item.cantidad > prod.stockActual) {
          return {
            ok: false,
            message: `Stock insuficiente para '${item.producto.nombre}'. Disponible: ${prod?.stockActual ?? 0}.`,
          };
        }
      }

      const totalCobrado = items.reduce((acc, item) => {
        const prod = productos.find((p) => p.id === item.producto.id)!;
        return acc + prod.precioVenta * item.cantidad;
      }, 0);

      const metodoPago: MetodoPago = payment.metodoPago || 'Efectivo';
      const esEfectivo = metodoPago === 'Efectivo';
      const esMixto = metodoPago === 'Pago Mixto';
      const hasMixtoElectronico =
        esMixto &&
        typeof payment.montoElectronicoMixto === 'number' &&
        Number.isFinite(payment.montoElectronicoMixto);
      const hasMixtoEfectivo =
        esMixto &&
        typeof payment.montoEfectivoRecibidoMixto === 'number' &&
        Number.isFinite(payment.montoEfectivoRecibidoMixto);
      const hasMixtoSplit = hasMixtoElectronico || hasMixtoEfectivo;

      let montoElectronicoMixto: number | undefined;
      let montoEfectivoRecibidoMixto: number | undefined;
      let montoRecibido = totalCobrado;
      let cambioEntregado = 0;

      if (esEfectivo) {
        montoRecibido =
          typeof payment.montoRecibido === 'number' && Number.isFinite(payment.montoRecibido)
            ? payment.montoRecibido
            : totalCobrado;
        if (montoRecibido + 0.001 < totalCobrado) {
          return {
            ok: false,
            message: `El efectivo recibido ($${montoRecibido.toFixed(2)}) es menor al total a cobrar ($${totalCobrado.toFixed(2)}).`,
          };
        }
        cambioEntregado = Math.max(0, Number((montoRecibido - totalCobrado).toFixed(2)));
      } else if (esMixto && hasMixtoSplit) {
        const parteElectronica = Math.max(0, Number((payment.montoElectronicoMixto ?? 0).toFixed(2)));
        if (parteElectronica > totalCobrado + 0.001) {
          return {
            ok: false,
            message: `La parte con Tarjeta/Transferencia ($${parteElectronica.toFixed(2)}) excede el total ($${totalCobrado.toFixed(2)}).`,
          };
        }
        const efectivoRequerido = Math.max(0, Number((totalCobrado - parteElectronica).toFixed(2)));
        const efectivoEntregado = hasMixtoEfectivo
          ? Math.max(0, Number((payment.montoEfectivoRecibidoMixto ?? 0).toFixed(2)))
          : efectivoRequerido;
        if (efectivoEntregado + 0.001 < efectivoRequerido) {
          return {
            ok: false,
            message: `El efectivo recibido ($${efectivoEntregado.toFixed(2)}) no cubre el restante en efectivo ($${efectivoRequerido.toFixed(2)}).`,
          };
        }
        montoElectronicoMixto = parteElectronica;
        montoEfectivoRecibidoMixto = efectivoEntregado;
        montoRecibido = Number((parteElectronica + efectivoEntregado).toFixed(2));
        cambioEntregado = Math.max(0, Number((efectivoEntregado - efectivoRequerido).toFixed(2)));
      } else if (
        esMixto &&
        typeof payment.montoRecibido === 'number' &&
        Number.isFinite(payment.montoRecibido) &&
        payment.montoRecibido > totalCobrado
      ) {
        montoRecibido = payment.montoRecibido;
        cambioEntregado = Math.max(0, Number((montoRecibido - totalCobrado).toFixed(2)));
      }

      const nowIso = new Date().toISOString();
      let nextMovId = movimientos.reduce((max, m) => Math.max(max, m.id), 0) + 1;
      const folioVenta = getNextEffectiveFolio(movimientos);
      const nuevosMovimientos: MovimientoVenta[] = [];

      const productosAgotados: string[] = [];
      for (const item of items) {
        const prod = productos.find((p) => p.id === item.producto.id);
        if (prod && prod.stockActual - item.cantidad <= 0) {
          productosAgotados.push(prod.nombre);
        }
      }

      setProductos((prev) =>
        prev.map((p) => {
          const cartMatch = items.find((c) => c.producto.id === p.id);
          if (!cartMatch) return p;
          return {
            ...p,
            stockActual: p.stockActual - cartMatch.cantidad,
            vendidosTotales: p.vendidosTotales + cartMatch.cantidad,
          };
        })
      );

      for (const item of items) {
        const prod = productos.find((p) => p.id === item.producto.id)!;
        const ganancia = (prod.precioVenta - prod.precioCosto) * item.cantidad;

        nuevosMovimientos.push({
          id: nextMovId++,
          productoId: prod.id,
          cantidadVendida: item.cantidad,
          precioUnitario: prod.precioVenta,
          ganancia,
          fechaHora: nowIso,
          metodoPago,
          folioVenta,
          montoRecibido,
          cambioEntregado,
          ...(montoElectronicoMixto !== undefined ? { montoElectronicoMixto } : {}),
          ...(montoEfectivoRecibidoMixto !== undefined ? { montoEfectivoRecibidoMixto } : {}),
        });
      }

      setMovimientos((prev) => [...prev, ...nuevosMovimientos]);
      setCarrito([]);
      confirmedRepeatProductIdsRef.current.clear();

      if (esEfectivo) {
        setCajaSesion((prev) => ({ ...prev, ventasEfectivoTotal: prev.ventasEfectivoTotal + totalCobrado }));
      } else if (esMixto && montoElectronicoMixto !== undefined) {
        const efectivoNeto = Math.max(0, Number((totalCobrado - montoElectronicoMixto).toFixed(2)));
        setCajaSesion((prev) => ({
          ...prev,
          ventasMixtoTotal: (prev.ventasMixtoTotal ?? 0) + montoElectronicoMixto!,
          ventasEfectivoTotal: prev.ventasEfectivoTotal + efectivoNeto,
        }));
      } else if (metodoPago === 'Transferencia') {
        setCajaSesion((prev) => ({
          ...prev,
          ventasTransferenciaTotal: (prev.ventasTransferenciaTotal ?? 0) + totalCobrado,
        }));
      } else if (esMixto) {
        setCajaSesion((prev) => ({
          ...prev,
          ventasMixtoTotal: (prev.ventasMixtoTotal ?? 0) + totalCobrado,
        }));
      } else {
        setCajaSesion((prev) => ({ ...prev, ventasTarjetaTotal: prev.ventasTarjetaTotal + totalCobrado }));
      }

      const detallePago = esEfectivo
        ? `Efectivo · Pagó con $${montoRecibido.toLocaleString('es-MX', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          })} · Cambio regresado: $${cambioEntregado.toLocaleString('es-MX', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          })} MXN`
        : esMixto && montoEfectivoRecibidoMixto !== undefined
          ? `Pago Mixto · Tarj/Transf: $${(montoElectronicoMixto ?? 0).toLocaleString('es-MX', {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })} · Efectivo recibido: $${montoEfectivoRecibidoMixto.toLocaleString('es-MX', {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })} · Cambio regresado: $${cambioEntregado.toLocaleString('es-MX', {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })} MXN`
          : esMixto && cambioEntregado > 0
            ? `Pago Mixto · Recibido: $${montoRecibido.toLocaleString('es-MX', {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })} · Cambio regresado: $${cambioEntregado.toLocaleString('es-MX', {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })} MXN`
            : `Pago con ${metodoPago}`;

      const avisoAgotado =
        productosAgotados.length > 0
          ? ` Ya no hay producto disponible en inventario (agotado): ${productosAgotados.join(', ')}.`
          : '';

      const msg = `Venta ${folioVenta} cobrada por $${totalCobrado.toLocaleString('es-MX', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })} MXN (${detallePago}). Inventario, ventas del día y del mes actualizados.${avisoAgotado}`;

      showBanner(msg);
      return { ok: true, message: msg };
    },
    [productos, movimientos, showBanner]
  );

  const handleDirectSale = useCallback(
    (
      prod: Producto,
      cantidad: number,
      payment: SalePaymentDetails = { metodoPago: 'Efectivo' }
    ) => {
      if (cantidad <= 0 || cantidad > prod.stockActual) {
        showBanner(`Stock insuficiente para '${prod.nombre}'.`, true);
        return;
      }

      const nowIso = new Date().toISOString();
      const nextMovId = movimientos.reduce((max, m) => Math.max(max, m.id), 0) + 1;
      const folioVenta = getNextEffectiveFolio(movimientos);
      const totalCobrado = prod.precioVenta * cantidad;
      const ganancia = (prod.precioVenta - prod.precioCosto) * cantidad;
      const metodoPago: MetodoPago = payment.metodoPago || 'Efectivo';
      const esEfectivo = metodoPago === 'Efectivo';
      const esMixto = metodoPago === 'Pago Mixto';
      const hasMixtoElectronico =
        esMixto &&
        typeof payment.montoElectronicoMixto === 'number' &&
        Number.isFinite(payment.montoElectronicoMixto);
      const hasMixtoEfectivo =
        esMixto &&
        typeof payment.montoEfectivoRecibidoMixto === 'number' &&
        Number.isFinite(payment.montoEfectivoRecibidoMixto);
      const hasMixtoSplit = hasMixtoElectronico || hasMixtoEfectivo;

      let montoElectronicoMixto: number | undefined;
      let montoEfectivoRecibidoMixto: number | undefined;
      let montoRecibido = totalCobrado;
      let cambioEntregado = 0;

      if (esEfectivo) {
        montoRecibido =
          typeof payment.montoRecibido === 'number' && Number.isFinite(payment.montoRecibido)
            ? payment.montoRecibido
            : totalCobrado;
        if (montoRecibido + 0.001 < totalCobrado) {
          showBanner(
            `El efectivo recibido ($${montoRecibido.toFixed(2)}) es menor al total ($${totalCobrado.toFixed(2)}).`,
            true
          );
          return;
        }
        cambioEntregado = Math.max(0, Number((montoRecibido - totalCobrado).toFixed(2)));
      } else if (esMixto && hasMixtoSplit) {
        const parteElectronica = Math.max(0, Number((payment.montoElectronicoMixto ?? 0).toFixed(2)));
        if (parteElectronica > totalCobrado + 0.001) {
          showBanner(
            `La parte con Tarjeta/Transferencia ($${parteElectronica.toFixed(2)}) excede el total ($${totalCobrado.toFixed(2)}).`,
            true
          );
          return;
        }
        const efectivoRequerido = Math.max(0, Number((totalCobrado - parteElectronica).toFixed(2)));
        const efectivoEntregado = hasMixtoEfectivo
          ? Math.max(0, Number((payment.montoEfectivoRecibidoMixto ?? 0).toFixed(2)))
          : efectivoRequerido;
        if (efectivoEntregado + 0.001 < efectivoRequerido) {
          showBanner(
            `El efectivo recibido ($${efectivoEntregado.toFixed(2)}) no cubre el restante en efectivo ($${efectivoRequerido.toFixed(2)}).`,
            true
          );
          return;
        }
        montoElectronicoMixto = parteElectronica;
        montoEfectivoRecibidoMixto = efectivoEntregado;
        montoRecibido = Number((parteElectronica + efectivoEntregado).toFixed(2));
        cambioEntregado = Math.max(0, Number((efectivoEntregado - efectivoRequerido).toFixed(2)));
      } else if (
        esMixto &&
        typeof payment.montoRecibido === 'number' &&
        Number.isFinite(payment.montoRecibido) &&
        payment.montoRecibido > totalCobrado
      ) {
        montoRecibido = payment.montoRecibido;
        cambioEntregado = Math.max(0, Number((montoRecibido - totalCobrado).toFixed(2)));
      }

      setProductos((prev) =>
        prev.map((p) =>
          p.id === prod.id
            ? {
                ...p,
                stockActual: p.stockActual - cantidad,
                vendidosTotales: p.vendidosTotales + cantidad,
              }
            : p
        )
      );

      setMovimientos((prev) => [
        ...prev,
        {
          id: nextMovId,
          productoId: prod.id,
          cantidadVendida: cantidad,
          precioUnitario: prod.precioVenta,
          ganancia,
          fechaHora: nowIso,
          metodoPago,
          folioVenta,
          montoRecibido,
          cambioEntregado,
          ...(montoElectronicoMixto !== undefined ? { montoElectronicoMixto } : {}),
          ...(montoEfectivoRecibidoMixto !== undefined ? { montoEfectivoRecibidoMixto } : {}),
        },
      ]);

      if (esEfectivo) {
        setCajaSesion((prev) => ({ ...prev, ventasEfectivoTotal: prev.ventasEfectivoTotal + totalCobrado }));
      } else if (esMixto && montoElectronicoMixto !== undefined) {
        const efectivoNeto = Math.max(0, Number((totalCobrado - montoElectronicoMixto).toFixed(2)));
        setCajaSesion((prev) => ({
          ...prev,
          ventasMixtoTotal: (prev.ventasMixtoTotal ?? 0) + montoElectronicoMixto!,
          ventasEfectivoTotal: prev.ventasEfectivoTotal + efectivoNeto,
        }));
      } else if (metodoPago === 'Transferencia') {
        setCajaSesion((prev) => ({
          ...prev,
          ventasTransferenciaTotal: (prev.ventasTransferenciaTotal ?? 0) + totalCobrado,
        }));
      } else if (esMixto) {
        setCajaSesion((prev) => ({
          ...prev,
          ventasMixtoTotal: (prev.ventasMixtoTotal ?? 0) + totalCobrado,
        }));
      } else {
        setCajaSesion((prev) => ({ ...prev, ventasTarjetaTotal: prev.ventasTarjetaTotal + totalCobrado }));
      }

      playScannerBeep();
      const detalleDirecto = esEfectivo
        ? `Efectivo · Pagó con $${montoRecibido.toLocaleString('es-MX', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          })} · Cambio regresado: $${cambioEntregado.toLocaleString('es-MX', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          })} MXN`
        : esMixto && montoEfectivoRecibidoMixto !== undefined
          ? `Pago Mixto · Tarj/Transf: $${(montoElectronicoMixto ?? 0).toLocaleString('es-MX', {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })} · Efectivo: $${montoEfectivoRecibidoMixto.toLocaleString('es-MX', {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })} · Cambio: $${cambioEntregado.toLocaleString('es-MX', {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })} MXN`
          : esMixto && cambioEntregado > 0
            ? `Pago Mixto · Recibido: $${montoRecibido.toLocaleString('es-MX', {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })} · Cambio: $${cambioEntregado.toLocaleString('es-MX', {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })} MXN`
            : metodoPago;
      const avisoAgotadoDirecto =
        prod.stockActual - cantidad <= 0
          ? ` Ya no hay producto disponible en inventario (agotado): ${prod.nombre}.`
          : '';

      showBanner(
        `Venta directa ${folioVenta} (${detalleDirecto}): ${cantidad} × '${prod.nombre}' ($${totalCobrado.toLocaleString(
          'es-MX',
          { minimumFractionDigits: 2, maximumFractionDigits: 2 }
        )} MXN).${avisoAgotadoDirecto}`
      );
    },
    [movimientos, showBanner]
  );

  const handleCancelarVenta = useCallback(
    (movimientoIds: number[], folioLabel: string): { ok: boolean; message: string } => {
      const idSet = new Set(movimientoIds);
      const aCancelar = movimientos.filter((m) => idSet.has(m.id));
      if (aCancelar.length === 0) {
        return { ok: false, message: 'No se encontró la venta seleccionada para cancelar.' };
      }

      const qtyByProd = new Map<number, number>();
      for (const m of aCancelar) {
        qtyByProd.set(m.productoId, (qtyByProd.get(m.productoId) ?? 0) + m.cantidadVendida);
      }

      setProductos((prev) =>
        prev.map((p) => {
          const restaurar = qtyByProd.get(p.id);
          if (!restaurar) return p;
          return {
            ...p,
            stockActual: p.stockActual + restaurar,
            vendidosTotales: Math.max(0, p.vendidosTotales - restaurar),
          };
        })
      );

      const first = aCancelar[0];
      const totalVenta = Number(
        aCancelar.reduce((acc, m) => acc + m.cantidadVendida * m.precioUnitario, 0).toFixed(2)
      );
      const metodoPago = first.metodoPago ?? 'Efectivo';
      const aperturaMs = new Date(cajaSesion.fechaApertura).getTime();
      const ventaMs = new Date(first.fechaHora).getTime();
      const enTurnoActivo =
        cajaSesion.estado === 'Abierta' &&
        (Number.isNaN(aperturaMs) || Number.isNaN(ventaMs) || ventaMs >= aperturaMs);

      if (enTurnoActivo) {
        if (metodoPago === 'Efectivo') {
          setCajaSesion((prev) => ({
            ...prev,
            ventasEfectivoTotal: Math.max(0, Number((prev.ventasEfectivoTotal - totalVenta).toFixed(2))),
          }));
        } else if (metodoPago === 'Pago Mixto' && first.montoElectronicoMixto !== undefined) {
          const parteElectronica = Math.min(totalVenta, Math.max(0, first.montoElectronicoMixto));
          const efectivoNeto = Math.max(0, Number((totalVenta - parteElectronica).toFixed(2)));
          setCajaSesion((prev) => ({
            ...prev,
            ventasMixtoTotal: Math.max(0, Number(((prev.ventasMixtoTotal ?? 0) - parteElectronica).toFixed(2))),
            ventasEfectivoTotal: Math.max(0, Number((prev.ventasEfectivoTotal - efectivoNeto).toFixed(2))),
          }));
        } else if (metodoPago === 'Transferencia') {
          setCajaSesion((prev) => ({
            ...prev,
            ventasTransferenciaTotal: Math.max(
              0,
              Number(((prev.ventasTransferenciaTotal ?? 0) - totalVenta).toFixed(2))
            ),
          }));
        } else if (metodoPago === 'Pago Mixto') {
          setCajaSesion((prev) => ({
            ...prev,
            ventasMixtoTotal: Math.max(0, Number(((prev.ventasMixtoTotal ?? 0) - totalVenta).toFixed(2))),
          }));
        } else {
          setCajaSesion((prev) => ({
            ...prev,
            ventasTarjetaTotal: Math.max(0, Number((prev.ventasTarjetaTotal - totalVenta).toFixed(2))),
          }));
        }
      }

      setMovimientos((prev) => prev.filter((m) => !idSet.has(m.id)));
      const msg = `Venta ${folioLabel} cancelada. Stock restaurado y el folio ${folioLabel} quedó disponible para la siguiente venta efectiva.`;
      showBanner(msg);
      return { ok: true, message: msg };
    },
    [movimientos, cajaSesion.estado, cajaSesion.fechaApertura, showBanner]
  );

  const syncActiveBarcodeToMobile = useCallback(
    (payload: {
      barcode: string;
      nombre?: string;
      found?: boolean;
      hasPhoto?: boolean;
      photoRemoved?: boolean;
      source?: string;
      requestPhoto?: boolean;
    }) => {
      if (!scannerConfig.wifiServerEnabled) return;
      fetch('/api/scanner/active-barcode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...payload,
          found: Boolean(payload.found),
          hasPhoto: payload.photoRemoved ? false : Boolean(payload.hasPhoto),
          photoRemoved: Boolean(payload.photoRemoved),
          requestPhoto: Boolean(payload.requestPhoto),
        }),
      }).catch(() => {});
    },
    [scannerConfig.wifiServerEnabled]
  );

  const handleScanCode = useCallback(
    (
      rawCode: string,
      modoReabastecer = false,
      sourceLabel = 'Escáner',
      bypassUnsavedModalGuard = false
    ) => {
      const code = normalizeBarcodePreserveZeros(rawCode);
      if (!code) return;

      const encontrado = findByEquivalentBarcode(productos, (p) => p.codigoBarras, code);

      if (!bypassUnsavedModalGuard && codigoModalDesconocidoRef.current !== null) {
        const unsavedCode = codigoModalDesconocidoRef.current.trim();
        const sameCode = unsavedCode.toLowerCase() === code.toLowerCase();
        playScannerBeep();
        setUnsavedModalScanNotice({
          scannedCode: code,
          sameCode,
          existingProductName: encontrado?.nombre,
          sourceLabel,
          seq: nextEventSeq(),
        });
        return;
      }

      if (encontrado) {
        playScannerBeep();
        syncActiveBarcodeToMobile({
          barcode: encontrado.codigoBarras,
          nombre: encontrado.nombre,
          found: true,
          hasPhoto: Boolean(encontrado.rutaFoto),
          source: sourceLabel,
        });
        if (modoReabastecer) {
          handleReabastecer(encontrado.id, 1);
          return;
        }

        const existingInCart = carritoRef.current.find((c) => c.producto.id === encontrado.id);

        if (encontrado.stockActual <= 0 && (section === 'ventas' || Boolean(existingInCart))) {
          handleAddToCart(encontrado, 1);
          return;
        }

        if (existingInCart) {
          if (!confirmedRepeatProductIdsRef.current.has(encontrado.id)) {
            if (existingInCart.cantidad >= encontrado.stockActual && !abrirPantallaAlEscanear) {
              handleAddToCart(encontrado, 1);
              return;
            }
            setPendingRepeatPosScanPrompt({
              product: encontrado,
              currentQty: existingInCart.cantidad,
              sourceLabel,
            });
            return;
          }

          setSection('ventas');
          if (abrirPantallaAlEscanear) {
            setVentaRapidaProductoId(encontrado.id);
          } else {
            handleAddToCart(encontrado, 1);
          }
          return;
        }

        if (section !== 'ventas') {
          setPendingRegisteredScanPrompt({ product: encontrado, sourceLabel });
        } else if (abrirPantallaAlEscanear) {
          setVentaRapidaProductoId(encontrado.id);
        } else {
          handleAddToCart(encontrado, 1);
        }
      } else {
        syncActiveBarcodeToMobile({
          barcode: code,
          nombre: '',
          found: false,
          hasPhoto: false,
          source: sourceLabel,
        });
        showBanner(
          `El producto con código "${code}" no está registrado. Se abrió Productos e Inventario para darlo de alta.`,
          true
        );
        setUnsavedModalScanNotice(null);
        setCodigoModalDesconocido(null);
        setSection('inventario');
        setInventoryScanEvent({
          code,
          seq: nextEventSeq(),
        });
      }
    },
    [
      productos,
      section,
      abrirPantallaAlEscanear,
      handleReabastecer,
      handleAddToCart,
      showBanner,
      syncActiveBarcodeToMobile,
      nextEventSeq,
    ]
  );

  useEffect(() => {
    scannerHub.setScanHandler((reading: ScanReading) => {
      if (section === 'inventario') {
        setInventoryScanEvent({
          code: reading.code,
          seq: nextEventSeq(),
        });
      } else {
        handleScanCode(reading.code, false, reading.deviceName || 'Escáner');
      }
    });
    return () => scannerHub.setScanHandler(null);
  }, [scannerHub, section, handleScanCode, nextEventSeq]);

  const productosRef = useRef(productos);
  productosRef.current = productos;

  const syncCatalogToServer = useCallback((itemsList: Producto[]) => {
    fetch('/api/scanner/catalog-sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: itemsList.map((p) => ({
          codigoBarras: p.codigoBarras,
          nombre: p.nombre,
          precioVenta: p.precioVenta,
          stockActual: p.stockActual,
          hasPhoto: Boolean(p.rutaFoto),
        })),
      }),
    }).catch(() => {});
  }, []);

  useEffect(() => {
    syncCatalogToServer(productos);
  }, [productos, syncCatalogToServer]);

  useEffect(() => {
    if (!scannerConfig.wifiServerEnabled) return;
    const evt = new EventSource('/api/scanner/events');

    const syncPhotoContextToServer = () => {
      fetch('/api/scanner/photo-context', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(desktopPhotoContextRef.current),
      }).catch(() => {});
    };

    evt.onopen = () => {
      syncCatalogToServer(productosRef.current);
      syncPhotoContextToServer();
    };

    evt.addEventListener('server-version', () => {
      syncCatalogToServer(productosRef.current);
      syncPhotoContextToServer();
    });

    evt.addEventListener('devices', (e) => {
      try {
        const data = JSON.parse((e as MessageEvent).data) as {
          devices?: Array<{
            deviceId: string;
            deviceName: string;
            ip: string;
            connected: boolean;
            blocked: boolean;
            lastCode: string | null;
            lastScanAt: string | null;
          }>;
        };
        (data.devices || []).forEach((d) => {
          scannerHub.upsertDevice({
            id: d.deviceId,
            type: 'android-wifi',
            name: d.deviceName,
            connectionMethod: `Wi-Fi LAN (${d.ip})`,
            status: d.blocked
              ? 'Desconectado'
              : d.connected
                ? 'Conectado'
                : 'Esperando conexión',
            lastCode: d.lastCode,
            lastScanAt: d.lastScanAt,
            detail: `Android Wi-Fi · IP ${d.ip}`,
            canToggleConnection: true,
            isRemote: true,
          });
        });
      } catch {
        // ignore
      }
    });

    evt.addEventListener('scan', (e) => {
      try {
        const data = JSON.parse((e as MessageEvent).data) as {
          code: string;
          deviceId: string;
          deviceName: string;
          connectionMethod: string;
          format?: string;
        };
        const res = scannerHub.receiveExternalCode({
          rawCode: data.code,
          deviceId: data.deviceId,
          deviceName: data.deviceName,
          deviceType: 'android-wifi',
          connectionMethod: data.connectionMethod || 'Wi-Fi LAN (Android)',
          format: data.format || 'BARCODE',
        });
        if (!res.accepted && res.reason) {
          showBanner(res.reason, true);
        }
      } catch {
        // ignore
      }
    });

    evt.addEventListener('photo', (e) => {
      try {
        const data = JSON.parse((e as MessageEvent).data) as {
          imageDataUrl: string;
          barcode?: string | null;
          fileName?: string;
          deviceName?: string;
        };
        if (!data.imageDataUrl) return;
        playScannerBeep();

        const ctx = desktopPhotoContextRef.current;
        if (!ctx.canAcceptPhoto) {
          showBanner(
            `Foto recibida desde '${data.deviceName || 'celular'}', pero en "${ctx.targetLabel}" no se pueden agregar imágenes de producto. Abre "Productos e inventario" o la ventana de un producto para agregarla.`,
            true
          );
          return;
        }

        const resolvedBarcode = data.barcode || ctx.barcode || undefined;
        if (ctx.targetType === 'venta-rapida') {
          if (ctx.productId !== null && ctx.productId !== undefined) {
            handleUpdateProductoFoto(ctx.productId, data.imageDataUrl);
          }
        } else if (ctx.targetType === 'nuevo-modal') {
          setMobilePhotoEvent({
            dataUrl: data.imageDataUrl,
            barcode: resolvedBarcode,
            fileName: data.fileName,
            seq: nextEventSeq(),
          });
        } else if (
          ctx.targetType === 'inventario-form' ||
          ctx.targetType === 'inventario-modal'
        ) {
          if (ctx.productId !== null && ctx.productId !== undefined) {
            handleUpdateProductoFoto(ctx.productId, data.imageDataUrl);
          }
          setMobilePhotoEvent({
            dataUrl: data.imageDataUrl,
            barcode: resolvedBarcode,
            fileName: data.fileName,
            seq: nextEventSeq(),
          });
        }
      } catch {
        // ignore
      }
    });

    return () => evt.close();
  }, [scannerHub, scannerConfig.wifiServerEnabled, showBanner, handleUpdateProductoFoto, nextEventSeq]);

  const refreshHardwareDevices = useCallback(async () => {
    const nav = navigator as Navigator & {
      hid?: {
        getDevices: () => Promise<
          Array<{ productName?: string; vendorId: number; productId: number }>
        >;
      };
      serial?: {
        getPorts: () => Promise<
          Array<{ getInfo: () => { usbVendorId?: number; usbProductId?: number } }>
        >;
      };
    };

    try {
      const presentIds = new Set<string>(['HID-UNIVERSAL']);

      if (nav.hid) {
        const hidList = await nav.hid.getDevices();
        hidList.forEach((d, idx) => {
          const id = `USB-HID-${d.vendorId}-${d.productId}-${idx}`;
          presentIds.add(id);
          scannerHub.upsertDevice({
            id,
            type: 'usb-hid',
            name:
              d.productName ||
              `Escáner HID (${d.vendorId.toString(16).toUpperCase()}:${d.productId.toString(16).toUpperCase()})`,
            connectionMethod: 'USB HID / WebHID',
            status: 'Conectado',
            detail: `VID:${d.vendorId.toString(16)} PID:${d.productId.toString(16)}`,
            canToggleConnection: true,
          });
        });
      }
      if (nav.serial) {
        const serialPorts = await nav.serial.getPorts();
        serialPorts.forEach((p, idx) => {
          const info = p.getInfo();
          const id = `COM-PORT-${idx}`;
          presentIds.add(id);
          scannerHub.upsertDevice({
            id,
            type: 'usb-com',
            name: info.usbVendorId
              ? `Puerto Serie / Bluetooth SPP (${info.usbVendorId.toString(16).toUpperCase()})`
              : `Puerto Serie COM #${idx + 1}`,
            connectionMethod: 'Serial / Bluetooth SPP',
            status: 'Esperando conexión',
            canToggleConnection: true,
          });
        });
      }

      scannerHub.getDevices().forEach((dev) => {
        if (!dev.isRemote && !presentIds.has(dev.id)) {
          scannerHub.setDeviceStatus(dev.id, 'Desconectado');
        }
      });
    } catch {
      // ignore
    }
  }, [scannerHub]);

  useEffect(() => {
    refreshHardwareDevices();
  }, [refreshHardwareDevices]);

  const linkSerialOrHid = useCallback(async () => {
    const nav = navigator as Navigator & {
      serial?: {
        requestPort: () => Promise<{
          getInfo: () => { usbVendorId?: number };
          open: (opts: { baudRate: number }) => Promise<void>;
          readable: ReadableStream<Uint8Array> | null;
        }>;
      };
      hid?: {
        requestDevice: (opts: {
          filters: unknown[];
        }) => Promise<Array<{ productName?: string; vendorId: number; productId: number }>>;
      };
    };

    try {
      if (nav.serial) {
        const port = await nav.serial.requestPort();
        await port.open({ baudRate: 9600 });
        const devId = `COM-SERIAL-${Date.now()}`;
        scannerHub.upsertDevice({
          id: devId,
          type: 'usb-com',
          name: 'Lector Serial / Bluetooth SPP',
          connectionMethod: 'Puerto Serie (9600 bps)',
          status: 'Conectado',
          canToggleConnection: true,
        });
        if (port.readable) {
          const reader = port.readable.getReader();
          const decoder = new TextDecoder();
          (async () => {
            try {
              while (true) {
                const { value, done } = await reader.read();
                if (done) break;
                scannerHub.feedSerialChunk({
                  deviceId: devId,
                  deviceName: 'Lector Serial / Bluetooth SPP',
                  isBluetooth: false,
                  chunk: decoder.decode(value, { stream: true }),
                });
              }
            } catch (err) {
              scannerHub.addLog(
                'Lector Serial',
                'USB-COM / Bluetooth SPP',
                err instanceof Error ? err.message : 'Puerto serie desconectado.'
              );
              scannerHub.setDeviceStatus(devId, 'Desconectado');
            }
          })();
        }
        return;
      }

      if (nav.hid) {
        const selected = await nav.hid.requestDevice({ filters: [] });
        await refreshHardwareDevices();
        if (selected.length === 0) {
          throw new Error('No se seleccionó ningún dispositivo HID.');
        }
        return;
      }

      throw new Error(
        'Este navegador o ventana no permite selector WebSerial/WebHID directo. Los lectores USB/Bluetooth en modo teclado (HID) funcionan automáticamente sin vincular puertos.'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Vinculación cancelada.';
      scannerHub.addLog('Hardware USB / Bluetooth', 'WebHID / WebSerial', msg, 'Info');
      throw err;
    }
  }, [scannerHub, refreshHardwareDevices]);

  useEffect(() => {
    const flushPause = () => {
      if (hidFlushTimerRef.current !== null) {
        window.clearTimeout(hidFlushTimerRef.current);
        hidFlushTimerRef.current = null;
      }
      scannerHub.flushHidPause({
        deviceId: 'HID-UNIVERSAL',
        deviceName: 'Receptor Universal HID (USB / Bluetooth Teclado)',
        isBluetooth: false,
      });
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        ventaRapidaProductoId !== null ||
        codigoModalDesconocido !== null ||
        pendingRegisteredScanPrompt !== null ||
        pendingRepeatPosScanPrompt !== null
      ) {
        return;
      }

      const target = e.target as HTMLElement | null;
      const isInputFocused =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT');

      if (isInputFocused) return;

      const now = performance.now();
      const delta = hidLastKeyTimeRef.current ? now - hidLastKeyTimeRef.current : Infinity;
      hidLastKeyTimeRef.current = now;

      const res = scannerHub.feedHidKey({
        deviceId: 'HID-UNIVERSAL',
        deviceName: 'Receptor Universal HID (USB / Bluetooth Teclado)',
        isBluetooth: false,
        key: e.key,
        deltaMs: delta,
      });

      if (res.accepted) {
        e.preventDefault();
        if (hidFlushTimerRef.current !== null) {
          window.clearTimeout(hidFlushTimerRef.current);
          hidFlushTimerRef.current = null;
        }
        return;
      }

      if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) {
        if (hidFlushTimerRef.current !== null) {
          window.clearTimeout(hidFlushTimerRef.current);
        }
        const cfg = scannerHub.getConfig();
        hidFlushTimerRef.current = window.setTimeout(flushPause, cfg.pauseTimeoutMs);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      if (hidFlushTimerRef.current !== null) {
        window.clearTimeout(hidFlushTimerRef.current);
      }
    };
  }, [
    scannerHub,
    ventaRapidaProductoId,
    codigoModalDesconocido,
    pendingRegisteredScanPrompt,
    pendingRepeatPosScanPrompt,
  ]);

  const ventaRapidaProducto =
    ventaRapidaProductoId !== null
      ? productos.find((p) => p.id === ventaRapidaProductoId) ?? null
      : null;

  useEffect(() => {
    if (codigoModalDesconocido === null) {
      setNuevoModalPhotoCtx(null);
    }
  }, [codigoModalDesconocido]);

  useEffect(() => {
    if (section !== 'inventario') {
      setInventarioPhotoCtx(null);
    }
  }, [section]);

  const desktopPhotoContext = useMemo<DesktopPhotoContextPayload>(() => {
    const sectionNames: Record<SectionKey, string> = {
      inicio: 'Inicio',
      ventas: 'Ventas',
      inventario: 'Productos e inventario',
      compras: 'Compras y proveedores',
      reportes: 'Reportes',
      administracion: 'Administración',
    };

    if (codigoModalDesconocido !== null) {
      return (
        nuevoModalPhotoCtx ?? {
          canAcceptPhoto: true,
          targetType: 'nuevo-modal',
          targetLabel: 'Producto No Registrado',
          productId: null,
          barcode: codigoModalDesconocido,
          productName: '',
          hasPhoto: false,
        }
      );
    }

    if (ventaRapidaProducto !== null) {
      return {
        canAcceptPhoto: true,
        targetType: 'venta-rapida',
        targetLabel: 'Venta Rápida',
        productId: ventaRapidaProducto.id,
        barcode: ventaRapidaProducto.codigoBarras,
        productName: ventaRapidaProducto.nombre,
        hasPhoto: Boolean(ventaRapidaProducto.rutaFoto),
      };
    }

    if (section === 'inventario') {
      return (
        inventarioPhotoCtx ?? {
          canAcceptPhoto: true,
          targetType: 'inventario-form',
          targetLabel: 'Registrar Producto (Productos e Inventario)',
          productId: null,
          barcode: '',
          productName: '',
          hasPhoto: false,
        }
      );
    }

    return {
      canAcceptPhoto: false,
      targetType: 'none',
      targetLabel: sectionNames[section],
      productId: null,
      barcode: '',
      productName: '',
      hasPhoto: false,
    };
  }, [
    codigoModalDesconocido,
    nuevoModalPhotoCtx,
    ventaRapidaProducto,
    section,
    inventarioPhotoCtx,
  ]);

  const desktopPhotoContextRef = useRef<DesktopPhotoContextPayload>(desktopPhotoContext);
  desktopPhotoContextRef.current = desktopPhotoContext;

  const serializedDesktopPhotoContext = JSON.stringify(desktopPhotoContext);
  useEffect(() => {
    fetch('/api/scanner/photo-context', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: serializedDesktopPhotoContext,
    }).catch(() => {});
  }, [serializedDesktopPhotoContext]);

  const navItems: { key: SectionKey; label: string; icon: typeof Home; count?: number }[] = [
    { key: 'inicio', label: 'Inicio', icon: Home },
    {
      key: 'ventas',
      label: 'Ventas',
      icon: ShoppingCart,
      count: carrito.reduce((acc, c) => acc + c.cantidad, 0),
    },
    { key: 'inventario', label: 'Productos e inventario', icon: Package },
    { key: 'compras', label: 'Compras y proveedores', icon: Building2 },
    { key: 'reportes', label: 'Reportes', icon: TrendingUp },
    { key: 'administracion', label: 'Administración', icon: Settings },
  ];

  const handleApplyExcelImport = useCallback(
    (result: ExcelImportResult) => {
      setProductos(sortProductosByName(result.productos));
      setMovimientos(result.movimientos);
      showBanner(
        `Excel sincronizado con la base de datos: ${result.actualizados} actualizado(s), ${result.agregados} nuevo(s). Al descargar Excel nuevamente verás todos tus cambios.`
      );
    },
    [showBanner]
  );

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-[#F3F4F6] text-slate-900">
      {showSplash && (
        <SplashScreen
          productos={productos}
          movimientos={movimientos}
          onFinish={handleSplashFinish}
        />
      )}
      <aside className="w-full lg:w-64 shrink-0 bg-white border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col justify-between p-4">
        <div>
          <div className="px-2 pb-4 mb-4 border-b border-slate-200">
            <div className="text-lg font-bold tracking-tight text-slate-900 font-display">
              StockPro Windows
            </div>
            <div className="text-xs text-slate-500 mt-0.5">
              Sistema Comercial v1.1.0
            </div>
            <div className="mt-2.5 px-2.5 py-1.5 rounded-md bg-slate-50 border border-slate-200 flex items-center gap-1.5 text-[11px] font-semibold text-[#0F6CBD] tabular-nums">
              <Clock className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">
                {ahora.toLocaleDateString('es-MX', {
                  weekday: 'short',
                  day: '2-digit',
                  month: 'short',
                  year: 'numeric',
                })}{' '}
                ·{' '}
                {`${String(ahora.getHours() % 12 || 12).padStart(2, '0')}:${String(
                  ahora.getMinutes()
                ).padStart(2, '0')}:${String(ahora.getSeconds()).padStart(2, '0')} ${
                  ahora.getHours() >= 12 ? 'PM' : 'AM'
                }`}
              </span>
            </div>
          </div>

          <nav className="flex lg:flex-col gap-1.5 overflow-x-auto lg:overflow-visible pb-2 lg:pb-0">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = section === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setSection(item.key)}
                  className={`flex items-center justify-between gap-2.5 px-3.5 py-3 rounded-md text-sm font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    isActive
                      ? 'bg-[#0F6CBD] text-white shadow-xs'
                      : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <span className="flex items-center gap-3">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </span>
                  {item.count !== undefined && item.count > 0 && (
                    <span
                      className={`text-xs font-bold tabular-nums px-2 py-0.5 rounded ${
                        isActive ? 'bg-white/20 text-white' : 'bg-blue-50 text-[#0F6CBD]'
                      }`}
                    >
                      {item.count}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>


      </aside>

      {/* Main Content */}
      <main className="flex-1 min-w-0 w-full p-4 lg:p-5 space-y-4">
        {globalBanner && (
          <div
            className={`px-4 py-2.5 rounded-lg border text-xs font-medium flex items-center justify-between gap-3 ${
              globalBanner.isError
                ? 'bg-red-50 border-red-200 text-red-800'
                : 'bg-emerald-50 border-emerald-200 text-emerald-800'
            }`}
          >
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{globalBanner.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setGlobalBanner(null)}
              className="text-xs underline opacity-80 hover:opacity-100"
            >
              Ocultar
            </button>
          </div>
        )}

        {section === 'inicio' && (
          <DashboardView
            productos={productos}
            movimientos={movimientos}
            onGoToInventory={() => setSection('inventario')}
            onSelectProducto={(prod) => {
              setLocatedProductEvent({ productId: prod.id, seq: nextEventSeq() });
              setSection('inventario');
            }}
          />
        )}

        {section === 'ventas' && (
          <VentasHubView
            productos={productos}
            movimientos={movimientos}
            carrito={carrito}
            scannerDevices={scannerDevices}
            abrirPantallaAlEscanear={abrirPantallaAlEscanear}
            cajaSesion={cajaSesion}
            gastosCaja={gastosCaja}
            historialCaja={historialCaja}
            onToggleAbrirPantalla={() => setAbrirPantallaAlEscanear((prev) => !prev)}
            onScanCode={(code, isHardwareBurst) => {
              scannerHub.receiveExternalCode({
                rawCode: code,
                deviceId: isHardwareBurst ? 'HID-UNIVERSAL' : 'POS-SCANNER',
                deviceName: isHardwareBurst
                  ? 'Escáner Físico HID (USB / Bluetooth)'
                  : 'Campo Escáner POS',
                deviceType: 'usb-hid',
                connectionMethod: isHardwareBurst
                  ? 'Teclado HID (USB / Bluetooth)'
                  : 'Teclado / Escáner POS',
                bypassDuplicateWait: true,
              });
            }}
            onUpdateCartQuantity={handleUpdateCartQuantity}
            onRemoveFromCart={(id) => {
              confirmedRepeatProductIdsRef.current.delete(id);
              setCarrito((prev) => prev.filter((c) => c.producto.id !== id));
            }}
            onClearCart={() => {
              confirmedRepeatProductIdsRef.current.clear();
              setCarrito([]);
            }}
            onCompletarVenta={handleCompletarVenta}
            onCancelarVenta={handleCancelarVenta}
            onAbrirCaja={handleAbrirCaja}
            onRegistrarGasto={handleRegistrarGasto}
            onCerrarCaja={handleCerrarCaja}
          />
        )}

        {section === 'inventario' && (
          <InventarioHubView
            productos={productos}
            movimientosStock={movimientosStock}
            sesionesFisicas={sesionesFisicas}
            externalScanEvent={inventoryScanEvent}
            onConsumeExternalScan={() => setInventoryScanEvent(null)}
            editProductEvent={editProductEvent}
            onConsumeEditProduct={() => setEditProductEvent(null)}
            locatedProductEvent={locatedProductEvent}
            onConsumeLocatedProduct={() => setLocatedProductEvent(null)}
            mobilePhotoEvent={mobilePhotoEvent}
            onConsumeMobilePhoto={() => setMobilePhotoEvent(null)}
            onSyncBarcodeToMobile={syncActiveBarcodeToMobile}
            onSaveProducto={handleSaveProducto}
            onDeleteProducto={handleDeleteProducto}
            onUpdateFoto={handleUpdateProductoFoto}
            onRegistrarMovimientoStock={handleRegistrarMovimientoStock}
            onAplicarAjustesFisicos={handleAplicarAjustesFisicos}
            onPhotoContextChange={setInventarioPhotoCtx}
          />
        )}

        {section === 'compras' && (
          <ProveedoresView
            proveedores={proveedores}
            compras={compras}
            productos={productos}
            onSaveProveedor={handleSaveProveedor}
            onRegistrarCompra={handleRegistrarCompra}
          />
        )}

        {section === 'reportes' && (
          <ReportesView
            productos={productos}
            movimientos={movimientos}
            onImportExcel={handleApplyExcelImport}
          />
        )}

        {section === 'administracion' && (
          <AdministracionHubView
            devices={scannerDevices}
            logs={scannerLogs}
            scannerConfig={scannerConfig}
            statusMessage={globalBanner?.text ?? null}
            productos={productos}
            movimientos={movimientos}
            config={configNegocio}
            usuarios={usuarios}
            requestedSubTab={adminRequestedSubTab}
            onRefreshHardware={refreshHardwareDevices}
            onTestDevice={async (deviceId) => {
              return scannerHub.testDevice(deviceId);
            }}
            onToggleConnection={async (deviceId) => {
              const dev = scannerDevices.find((d) => d.id === deviceId);
              const updated = scannerHub.toggleDeviceConnection(deviceId);
              if (dev?.isRemote && updated) {
                const endpoint =
                  updated.status === 'Desconectado'
                    ? '/api/scanner/disconnect'
                    : '/api/scanner/reconnect';
                await fetch(endpoint, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ deviceId }),
                }).catch(() => {});
              }
            }}
            onUpdateConfig={(next) => {
              scannerHub.updateConfig(next);
              try {
                localStorage.setItem(
                  STORAGE_KEYS.scannerConfig,
                  JSON.stringify(scannerHub.getConfig())
                );
              } catch {
                // ignore
              }
            }}
            onClearLogs={() => scannerHub.clearLogs()}
            onLinkSerialOrHid={linkSerialOrHid}
            onRestoreBackup={({ productos: restoredProds, movimientos: restoredMovs, scannerConfig: restoredCfg, summaryMessage }) => {
              setProductos(sortProductosByName(restoredProds));
              setMovimientos(restoredMovs);
              setCarrito([]);
              confirmedRepeatProductIdsRef.current.clear();
              if (restoredCfg) {
                scannerHub.updateConfig(restoredCfg);
                try {
                  localStorage.setItem(
                    STORAGE_KEYS.scannerConfig,
                    JSON.stringify(scannerHub.getConfig())
                  );
                } catch {
                  // ignore
                }
              }
              showBanner(summaryMessage);
            }}
            onSaveConfig={handleSaveConfig}
            onSaveUsuario={handleSaveUsuario}
            onNavigateAyuda={(target) => {
              if (target === 'inicio') setSection('inicio');
              else if (target === 'inventario') setSection('inventario');
              else if (target === 'pos') setSection('ventas');
              else if (target === 'reportes') setSection('reportes');
              else if (target === 'dotnet') {
                setSection('administracion');
                setAdminRequestedSubTab({
                  tab: 'dotnet',
                  seq: nextEventSeq(),
                });
              } else {
                setSection('administracion');
              }
            }}
          />
        )}
      </main>

      {/* Pantalla emergente al escanear producto conocido */}
      {ventaRapidaProducto && (
        <VentaRapidaModal
          producto={ventaRapidaProducto}
          onClose={() => setVentaRapidaProductoId(null)}
          onCobrarVentaDirecta={handleDirectSale}
          onAgregarAlCarrito={(prod, qty) => {
            setSection('ventas');
            handleAddToCart(prod, qty);
          }}
          onReabastecer={(prod, qty) => handleReabastecer(prod.id, qty)}
          onUpdateFoto={(prod, ruta) => handleUpdateProductoFoto(prod.id, ruta)}
          onEditarEnInventario={(prod) => {
            setVentaRapidaProductoId(null);
            setSection('inventario');
            setEditProductEvent({ productId: prod.id, seq: nextEventSeq() });
            syncActiveBarcodeToMobile({
              barcode: prod.codigoBarras,
              nombre: prod.nombre,
              found: true,
              hasPhoto: Boolean(prod.rutaFoto),
              source: 'desktop',
            });
          }}
        />
      )}

      {/* Confirmación al detectar producto registrado fuera de Ventas */}
      {pendingRegisteredScanPrompt && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-xl border border-slate-200 shadow-2xl max-w-lg w-full p-5 space-y-4">
            <div className="space-y-1">
              <div className="text-[11px] font-bold uppercase tracking-wider text-[#0F6CBD]">
                Producto ya registrado ({pendingRegisteredScanPrompt.sourceLabel})
              </div>
              <h3 className="text-base font-bold text-slate-900">
                {pendingRegisteredScanPrompt.product.nombre}
              </h3>
              <p className="text-xs text-slate-600">
                Código: <span className="font-mono font-semibold text-slate-800">{pendingRegisteredScanPrompt.product.codigoBarras}</span>{' '}
                · Precio: ${pendingRegisteredScanPrompt.product.precioVenta.toFixed(2)} MXN · Stock:{' '}
                {pendingRegisteredScanPrompt.product.stockActual} uds.
              </p>
            </div>
            <p className="text-xs text-slate-700 leading-relaxed">
              Este producto ya existe en tu catálogo. ¿Deseas actualizar su información (y enviar este código al escáner del celular por si quieres modificar su foto)?
            </p>
            <div className="flex flex-row items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setPendingRegisteredScanPrompt(null)}
                className="px-3 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 shrink-0"
              >
                Cerrar
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = pendingRegisteredScanPrompt.product;
                  setPendingRegisteredScanPrompt(null);
                  setSection('ventas');
                  if (abrirPantallaAlEscanear) {
                    setVentaRapidaProductoId(target.id);
                  } else {
                    handleAddToCart(target, 1);
                  }
                }}
                className="px-3 py-2 rounded-lg border border-emerald-600 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 shrink-0"
              >
                Agregar a Venta (POS)
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = pendingRegisteredScanPrompt.product;
                  setPendingRegisteredScanPrompt(null);
                  setSection('inventario');
                  setEditProductEvent({ productId: target.id, seq: nextEventSeq() });
                  syncActiveBarcodeToMobile({
                    barcode: target.codigoBarras,
                    nombre: target.nombre,
                    found: true,
                    hasPhoto: Boolean(target.rutaFoto),
                    source: 'desktop',
                  });
                }}
                className="px-3.5 py-2 rounded-lg bg-[#0F6CBD] text-white text-xs font-semibold hover:bg-[#0D5CA3] shrink-0"
              >
                Sí, actualizar información
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmación única al escanear el mismo código de barras ya agregado */}
      {pendingRepeatPosScanPrompt && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-xl border border-slate-200 shadow-2xl max-w-md w-full p-5 space-y-4">
            <div className="space-y-1">
              <div className="text-[11px] font-bold uppercase tracking-wider text-amber-700">
                Mismo código de barras detectado ({pendingRepeatPosScanPrompt.sourceLabel})
              </div>
              <h3 className="text-base font-bold text-slate-900">
                ¿Deseas agregar otra unidad del mismo producto?
              </h3>
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                <div className="text-sm font-bold text-slate-900">
                  {pendingRepeatPosScanPrompt.product.nombre}
                </div>
                <div className="text-xs text-slate-600">
                  Código:{' '}
                  <span className="font-mono font-bold text-slate-900">
                    {pendingRepeatPosScanPrompt.product.codigoBarras}
                  </span>{' '}
                  · Precio: ${pendingRepeatPosScanPrompt.product.precioVenta.toFixed(2)} MXN
                </div>
                <div className="text-xs font-semibold text-[#0F6CBD]">
                  Ya agregado en esta venta: {pendingRepeatPosScanPrompt.currentQty} unidad(es)
                </div>
              </div>
            </div>
            <p className="text-xs text-slate-700 leading-relaxed">
              Este código de barras ya pertenece al producto registrado{' '}
              <strong>&ldquo;{pendingRepeatPosScanPrompt.product.nombre}&rdquo;</strong>. Confirma
              si deseas agregar otra unidad del mismo producto; después de agregar 2 unidades
              iguales ya no volveremos a preguntar en esta venta. Si se registró por error, puedes
              eliminarlo con <strong>Borrar</strong> en Ventas o Resumen de Cobro.
            </p>
            <div className="flex flex-wrap gap-2 justify-end pt-1">
              <button
                type="button"
                onClick={() => {
                  const target = pendingRepeatPosScanPrompt.product;
                  setPendingRepeatPosScanPrompt(null);
                  showBanner(
                    `Lectura repetida omitida para '${target.nombre}' (${target.codigoBarras}). Si fue error, usa "Borrar" en el carrito o Resumen de Cobro.`
                  );
                }}
                className="px-3.5 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                No, fue por error
              </button>
              {section !== 'ventas' && (
                <button
                  type="button"
                  onClick={() => {
                    const target = pendingRepeatPosScanPrompt.product;
                    setPendingRepeatPosScanPrompt(null);
                    setSection('inventario');
                    setEditProductEvent({ productId: target.id, seq: nextEventSeq() });
                    syncActiveBarcodeToMobile({
                      barcode: target.codigoBarras,
                      nombre: target.nombre,
                      found: true,
                      hasPhoto: Boolean(target.rutaFoto),
                      source: 'desktop',
                    });
                  }}
                  className="px-3.5 py-2 rounded-lg border border-blue-200 bg-blue-50 text-xs font-semibold text-[#0F6CBD] hover:bg-blue-100"
                >
                  Actualizar info
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  const target = pendingRepeatPosScanPrompt.product;
                  confirmedRepeatProductIdsRef.current.add(target.id);
                  setPendingRepeatPosScanPrompt(null);
                  setSection('ventas');
                  if (abrirPantallaAlEscanear) {
                    setVentaRapidaProductoId(target.id);
                  } else {
                    handleAddToCart(target, 1);
                  }
                }}
                className="px-4 py-2 rounded-lg bg-[#0F6CBD] text-white text-xs font-semibold hover:bg-[#0D5CA3]"
              >
                Sí, agregar mismo producto
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Pantalla emergente al escanear producto desconocido */}
      {codigoModalDesconocido && (
        <NuevoProductoModal
          initialCode={codigoModalDesconocido}
          mobilePhotoEvent={mobilePhotoEvent}
          onConsumeMobilePhoto={() => setMobilePhotoEvent(null)}
          onSyncBarcodeToMobile={syncActiveBarcodeToMobile}
          onPhotoContextChange={setNuevoModalPhotoCtx}
          unsavedScanNotice={unsavedModalScanNotice}
          onDismissUnsavedScanNotice={() => setUnsavedModalScanNotice(null)}
          onSwitchToScannedCode={(scannedCode, sourceLabel) => {
            setUnsavedModalScanNotice(null);
            codigoModalDesconocidoRef.current = null;
            setCodigoModalDesconocido(null);
            handleScanCode(scannedCode, false, sourceLabel, true);
          }}
          onAddExistingProduct={(existingProd) => {
            setUnsavedModalScanNotice(null);
            codigoModalDesconocidoRef.current = null;
            setCodigoModalDesconocido(null);
            const existingInCart = carritoRef.current.find((c) => c.producto.id === existingProd.id);
            if (existingInCart) {
              confirmedRepeatProductIdsRef.current.add(existingProd.id);
            }
            setSection('ventas');
            if (abrirPantallaAlEscanear) {
              setVentaRapidaProductoId(existingProd.id);
            } else {
              handleAddToCart(existingProd, 1);
            }
          }}
          onClose={() => {
            setUnsavedModalScanNotice(null);
            setCodigoModalDesconocido(null);
          }}
          onSave={(newProdData) => {
            const res = handleCreateFromPos(newProdData);
            if (!res.ok) {
              return {
                ok: false,
                message: res.message,
                existingProduct: res.existingProduct,
              };
            }
            setUnsavedModalScanNotice(null);
            setCodigoModalDesconocido(null);
            setSection('ventas');
            syncActiveBarcodeToMobile({
              barcode: res.producto.codigoBarras,
              nombre: res.producto.nombre,
              found: true,
              hasPhoto: Boolean(res.producto.rutaFoto),
              source: 'desktop',
            });
            if (abrirPantallaAlEscanear) {
              setVentaRapidaProductoId(res.producto.id);
            } else {
              handleAddToCart(res.producto, 1);
            }
            return { ok: true };
          }}
        />
      )}

      {/* Aviso informativo de stock disponible / límite mínimo */}
      {stockAlertModal && (
        <div
          className="fixed inset-0 z-[60] bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={stockAlertModal.title}
        >
          <div className="bg-white rounded-xl border border-slate-200 shadow-2xl max-w-md w-full p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div
                className={`p-2.5 rounded-lg shrink-0 ${
                  stockAlertModal.severity === 'danger'
                    ? 'bg-red-100 text-red-700'
                    : 'bg-amber-100 text-amber-700'
                }`}
              >
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="min-w-0 space-y-1">
                <div
                  className={`text-[11px] font-bold uppercase tracking-wider ${
                    stockAlertModal.severity === 'danger' ? 'text-red-700' : 'text-amber-700'
                  }`}
                >
                  {stockAlertModal.kind === 'out_of_stock'
                    ? 'Inventario agotado'
                    : stockAlertModal.kind === 'low_stock'
                      ? 'Alerta de límite mínimo'
                      : stockAlertModal.kind === 'min_reached'
                        ? 'Límite de cantidad mínima'
                        : 'Límite de unidades disponibles'}
                </div>
                <h3 className="text-base font-bold text-slate-900">{stockAlertModal.title}</h3>
              </div>
            </div>

            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
              <div>
                <div className="text-sm font-bold text-slate-900">
                  {stockAlertModal.productName}
                </div>
                {stockAlertModal.barcode && (
                  <div className="text-xs text-slate-600">
                    Código:{' '}
                    <span className="font-mono font-bold text-slate-900">
                      {stockAlertModal.barcode}
                    </span>
                  </div>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2 pt-1 text-xs">
                <div className="bg-white border border-slate-200 rounded-md px-2.5 py-1.5">
                  <div className="text-[10px] text-slate-500">En inventario</div>
                  <div className="font-bold text-slate-900">{stockAlertModal.stockActual} uds.</div>
                </div>
                <div className="bg-white border border-slate-200 rounded-md px-2.5 py-1.5">
                  <div className="text-[10px] text-slate-500">En esta venta</div>
                  <div className="font-bold text-[#0F6CBD]">{stockAlertModal.enCarrito} uds.</div>
                </div>
                <div className="bg-white border border-slate-200 rounded-md px-2.5 py-1.5">
                  <div className="text-[10px] text-slate-500">Restantes en stock</div>
                  <div
                    className={`font-bold ${
                      stockAlertModal.stockRestante <= 0 ? 'text-red-600' : 'text-amber-700'
                    }`}
                  >
                    {stockAlertModal.stockRestante} uds.
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-md px-2.5 py-1.5">
                  <div className="text-[10px] text-slate-500">Límite mínimo</div>
                  <div className="font-bold text-slate-800">{stockAlertModal.stockMinimo} uds.</div>
                </div>
              </div>
            </div>

            <p className="text-xs text-slate-700 leading-relaxed">{stockAlertModal.message}</p>

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => setStockAlertModal(null)}
                className="px-5 py-2 rounded-lg bg-[#0F6CBD] text-white text-xs font-bold hover:bg-[#0D5CA3]"
              >
                Aceptar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
