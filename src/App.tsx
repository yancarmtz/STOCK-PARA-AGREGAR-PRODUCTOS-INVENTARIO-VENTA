/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  Clock,
  Home,
  Package,
  Settings,
  ShoppingCart,
  TrendingUp,
} from 'lucide-react';
import { INITIAL_MOVIMIENTOS, INITIAL_PRODUCTOS } from './data/seedData';
import {
  CajaSesion,
  Compra,
  ConfiguracionNegocio,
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
  configNegocio: 'stockpro_config_negocio_v1',
  usuarios: 'stockpro_usuarios_v1',
};

const sortProductosByName = (list: Producto[]) =>
  [...list].sort((a, b) =>
    a.nombre.localeCompare(b.nombre, 'es-MX', { sensitivity: 'base', numeric: true })
  );

export default function App() {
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
  const [codigoModalDesconocido, setCodigoModalDesconocido] = useState<string | null>(null);
  const [inventoryScanEvent, setInventoryScanEvent] = useState<{ code: string; seq: number } | null>(null);
  const [locatedProductEvent, setLocatedProductEvent] = useState<{ productId: number; seq: number } | null>(null);
  const [mobilePhotoEvent, setMobilePhotoEvent] = useState<{
    dataUrl: string;
    barcode?: string;
    fileName?: string;
    seq: number;
  } | null>(null);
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

  const [productos, setProductos] = useState<Producto[]>(() => {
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
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.movimientos);
      if (saved) return JSON.parse(saved) as MovimientoVenta[];
    } catch {
      // fallback
    }
    return INITIAL_MOVIMIENTOS;
  });

  const [proveedores, setProveedores] = useState<Proveedor[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.proveedores);
      if (saved) return JSON.parse(saved) as Proveedor[];
    } catch {
      // ignore
    }
    return [
      { id: 1, nombreComercial: 'Distribuidora del Centro SA', razonSocial: 'Distribuidora SA de CV', rfc: 'DCE120101XYZ', telefono: '5511223344', correo: 'ventas@distribuidoracentro.com', direccion: 'Av. Industrial 120, CDMX', activo: true },
      { id: 2, nombreComercial: 'Comercializadora Unicel', razonSocial: 'Unicel y Envases SA', rfc: 'CUE150320AB1', telefono: '5599887766', correo: 'contacto@unicelcomercial.com', direccion: 'Calle Bodegas 45, Monterrey', activo: true },
    ];
  });

  const [compras, setCompras] = useState<Compra[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.compras);
      if (saved) return JSON.parse(saved) as Compra[];
    } catch {
      // ignore
    }
    return [];
  });

  const [movimientosStock, setMovimientosStock] = useState<MovimientoStock[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.movimientosStock);
      if (saved) return JSON.parse(saved) as MovimientoStock[];
    } catch {
      // ignore
    }
    return [];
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
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.cajaSesion);
      if (saved) return JSON.parse(saved) as CajaSesion;
    } catch {
      // ignore
    }
    return {
      id: 1,
      fechaApertura: new Date().toISOString(),
      fondoInicial: 500,
      retirosTotal: 0,
      gastosTotal: 0,
      ventasEfectivoTotal: 0,
      ventasTarjetaTotal: 0,
      estado: 'Abierta',
    };
  });

  const [gastosCaja, setGastosCaja] = useState<GastoCaja[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.gastosCaja);
      if (saved) return JSON.parse(saved) as GastoCaja[];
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
      localStorage.setItem(STORAGE_KEYS.configNegocio, JSON.stringify(configNegocio));
      localStorage.setItem(STORAGE_KEYS.usuarios, JSON.stringify(usuarios));
    } catch {
      // ignore
    }
  }, [productos, movimientos, proveedores, compras, movimientosStock, sesionesFisicas, cajaSesion, gastosCaja, configNegocio, usuarios]);

  const showBanner = useCallback((text: string, isError = false) => {
    setGlobalBanner({ text, isError });
  }, []);

  const handleSaveProveedor = (data: Omit<Proveedor, 'id'>, editingId?: number) => {
    if (editingId !== undefined) {
      setProveedores((prev) => prev.map((p) => (p.id === editingId ? { ...p, ...data } : p)));
    } else {
      const nextId = proveedores.reduce((m, p) => Math.max(m, p.id), 0) + 1;
      setProveedores((prev) => [...prev, { id: nextId, ...data }]);
    }
  };

  const handleRegistrarCompra = (data: Omit<Compra, 'id' | 'fechaHora'>): { ok: boolean; message: string } => {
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
    if (!prod) return { ok: false, message: 'Producto no encontrado.' };

    if (data.tipo === 'Salida' && data.cantidad > prod.stockActual) {
      return { ok: false, message: `Stock insuficiente para salida. Disponible: ${prod.stockActual}.` };
    }

    const nextStock =
      data.tipo === 'Entrada' || data.tipo === 'Devolucion'
        ? prod.stockActual + data.cantidad
        : data.tipo === 'Salida'
          ? prod.stockActual - data.cantidad
          : data.cantidad;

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

  const handleCerrarCaja = (observaciones: string) => {
    setCajaSesion((prev) => ({
      ...prev,
      fechaCierre: new Date().toISOString(),
      estado: 'Cerrada',
      observaciones,
    }));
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
    const duplicate = productos.find(
      (p) => p.codigoBarras === data.codigoBarras && p.id !== editingId
    );
    if (duplicate) {
      return {
        ok: false,
        message: `Ya existe otro producto con el código ${data.codigoBarras}.`,
      };
    }

    if (editingId !== undefined) {
      setProductos((prev) =>
        sortProductosByName(prev.map((p) => (p.id === editingId ? { ...p, ...data } : p)))
      );
      return { ok: true, message: `Producto '${data.nombre}' actualizado.` };
    }

    const nextId = productos.reduce((max, p) => Math.max(max, p.id), 0) + 1;
    const nuevo: Producto = {
      id: nextId,
      vendidosTotales: 0,
      ...data,
    };
    setProductos((prev) => sortProductosByName([...prev, nuevo]));
    return { ok: true, message: `Producto '${nuevo.nombre}' guardado en inventario.` };
  };

  const handleCreateFromPos = (
    data: Omit<Producto, 'id' | 'vendidosTotales'>
  ): { ok: true; producto: Producto } | { ok: false; message: string } => {
    const duplicate = productos.find((p) => p.codigoBarras === data.codigoBarras);
    if (duplicate) {
      return {
        ok: false,
        message: `Ya existe un producto con el código ${data.codigoBarras} (${duplicate.nombre}).`,
      };
    }

    const nextId = productos.reduce((max, p) => Math.max(max, p.id), 0) + 1;
    const nuevo: Producto = {
      id: nextId,
      vendidosTotales: 0,
      ...data,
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
      if (prod.stockActual <= 0) {
        showBanner(`'${prod.nombre}' sin existencias disponibles (Stock: 0).`, true);
        return;
      }

      setCarrito((prev) => {
        const existing = prev.find((c) => c.producto.id === prod.id);
        if (existing) {
          const targetQty = existing.cantidad + cantidad;
          if (targetQty > prod.stockActual) {
            showBanner(
              `Stock insuficiente para '${prod.nombre}'. Disponible: ${prod.stockActual}.`,
              true
            );
            return prev;
          }
          showBanner(`Agregado al carrito: ${cantidad} × ${prod.nombre}.`);
          return prev.map((c) =>
            c.producto.id === prod.id ? { ...c, producto: prod, cantidad: targetQty } : c
          );
        }

        const safeQty = Math.min(cantidad, prod.stockActual);
        showBanner(`Agregado al carrito: ${safeQty} × ${prod.nombre}.`);
        return [...prev, { producto: prod, cantidad: safeQty }];
      });
    },
    [showBanner]
  );

  const handleUpdateCartQuantity = (productId: number, delta: number): string | null => {
    const prodActual = productos.find((p) => p.id === productId);
    let errorMsg: string | null = null;

    setCarrito((prev) =>
      prev
        .map((item) => {
          if (item.producto.id !== productId) return item;
          const maxStock = prodActual?.stockActual ?? item.producto.stockActual;
          const nextQty = item.cantidad + delta;
          if (nextQty > maxStock) {
            errorMsg = `No puedes vender más de ${maxStock} unidades de '${item.producto.nombre}'.`;
            return item;
          }
          return { ...item, producto: prodActual ?? item.producto, cantidad: nextQty };
        })
        .filter((item) => item.cantidad > 0)
    );

    return errorMsg;
  };

  const handleCompletarVenta = useCallback(
    (
      items: CartItem[],
      payment: SalePaymentDetails = { metodoPago: 'Efectivo' }
    ): { ok: boolean; message: string } => {
      for (const item of items) {
        const prod = productos.find((p) => p.id === item.producto.id);
        if (!prod || item.cantidad > prod.stockActual) {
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
      const montoRecibido =
        esEfectivo
          ? typeof payment.montoRecibido === 'number' && Number.isFinite(payment.montoRecibido)
            ? payment.montoRecibido
            : totalCobrado
          : totalCobrado;

      if (esEfectivo && montoRecibido + 0.001 < totalCobrado) {
        return {
          ok: false,
          message: `El efectivo recibido ($${montoRecibido.toFixed(2)}) es menor al total a cobrar ($${totalCobrado.toFixed(2)}).`,
        };
      }

      const cambioEntregado =
        !esEfectivo ? 0 : Math.max(0, Number((montoRecibido - totalCobrado).toFixed(2)));
      const nowIso = new Date().toISOString();
      let nextMovId = movimientos.reduce((max, m) => Math.max(max, m.id), 0) + 1;
      const folioVenta = `V-${String(nextMovId).padStart(5, '0')}`;
      const nuevosMovimientos: MovimientoVenta[] = [];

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
        });
      }

      setMovimientos((prev) => [...prev, ...nuevosMovimientos]);
      setCarrito([]);

      if (esEfectivo) {
        setCajaSesion((prev) => ({ ...prev, ventasEfectivoTotal: prev.ventasEfectivoTotal + totalCobrado }));
      } else {
        setCajaSesion((prev) => ({ ...prev, ventasTarjetaTotal: prev.ventasTarjetaTotal + totalCobrado }));
      }

      const detallePago =
        esEfectivo
          ? `Efectivo · Pagó con $${montoRecibido.toLocaleString('es-MX', {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })} · Cambio regresado: $${cambioEntregado.toLocaleString('es-MX', {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })} MXN`
          : `Pago con ${metodoPago}`;

      const msg = `Venta ${folioVenta} cobrada por $${totalCobrado.toLocaleString('es-MX', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })} MXN (${detallePago}). Inventario, ventas del día y del mes actualizados.`;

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
      const folioVenta = `V-${String(nextMovId).padStart(5, '0')}`;
      const totalCobrado = prod.precioVenta * cantidad;
      const ganancia = (prod.precioVenta - prod.precioCosto) * cantidad;
      const metodoPago: MetodoPago = payment.metodoPago || 'Efectivo';
      const esEfectivo = metodoPago === 'Efectivo';
      const montoRecibido =
        esEfectivo
          ? typeof payment.montoRecibido === 'number' && Number.isFinite(payment.montoRecibido)
            ? payment.montoRecibido
            : totalCobrado
          : totalCobrado;
      const cambioEntregado =
        !esEfectivo ? 0 : Math.max(0, Number((montoRecibido - totalCobrado).toFixed(2)));

      if (esEfectivo && montoRecibido + 0.001 < totalCobrado) {
        showBanner(
          `El efectivo recibido ($${montoRecibido.toFixed(2)}) es menor al total ($${totalCobrado.toFixed(2)}).`,
          true
        );
        return;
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
        },
      ]);

      if (metodoPago === 'Efectivo') {
        setCajaSesion((prev) => ({ ...prev, ventasEfectivoTotal: prev.ventasEfectivoTotal + totalCobrado }));
      } else {
        setCajaSesion((prev) => ({ ...prev, ventasTarjetaTotal: prev.ventasTarjetaTotal + totalCobrado }));
      }

      playScannerBeep();
      const detalleDirecto =
        metodoPago !== 'Efectivo'
          ? metodoPago
          : `Efectivo · Pagó con $${montoRecibido.toLocaleString('es-MX', {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })} · Cambio regresado: $${cambioEntregado.toLocaleString('es-MX', {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })} MXN`;
      showBanner(
        `Venta directa ${folioVenta} (${detalleDirecto}): ${cantidad} × '${prod.nombre}' ($${totalCobrado.toLocaleString(
          'es-MX',
          { minimumFractionDigits: 2, maximumFractionDigits: 2 }
        )} MXN).`
      );
    },
    [movimientos, showBanner]
  );

  const handleScanCode = useCallback(
    (rawCode: string, modoReabastecer = false) => {
      const code = normalizeBarcodePreserveZeros(rawCode);
      if (!code) return;

      const encontrado = productos.find((p) => p.codigoBarras === code);
      if (encontrado) {
        playScannerBeep();
        if (modoReabastecer) {
          handleReabastecer(encontrado.id, 1);
        } else if (abrirPantallaAlEscanear) {
          setVentaRapidaProductoId(encontrado.id);
        } else {
          handleAddToCart(encontrado, 1);
        }
      } else {
        showBanner(
          `El producto con código "${code}" no existe en la base de datos. Completa los datos para registrarlo localmente.`,
          true
        );
        setCodigoModalDesconocido(code);
      }
    },
    [productos, abrirPantallaAlEscanear, handleReabastecer, handleAddToCart, showBanner]
  );

  useEffect(() => {
    scannerHub.setScanHandler((reading: ScanReading) => {
      if (section === 'inventario') {
        setInventoryScanEvent((prev) => ({
          code: reading.code,
          seq: (prev?.seq ?? 0) + 1,
        }));
      } else {
        handleScanCode(reading.code, false);
      }
    });
    return () => scannerHub.setScanHandler(null);
  }, [scannerHub, section, handleScanCode]);

  useEffect(() => {
    fetch('/api/scanner/catalog-sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: productos.map((p) => ({
          codigoBarras: p.codigoBarras,
          nombre: p.nombre,
          precioVenta: p.precioVenta,
          stockActual: p.stockActual,
        })),
      }),
    }).catch(() => {});
  }, [productos]);

  useEffect(() => {
    if (!scannerConfig.wifiServerEnabled) return;
    const evt = new EventSource('/api/scanner/events');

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
        setMobilePhotoEvent((prev) => ({
          dataUrl: data.imageDataUrl,
          barcode: data.barcode || undefined,
          fileName: data.fileName,
          seq: (prev?.seq ?? 0) + 1,
        }));
        showBanner(
          `Foto recibida desde '${data.deviceName || 'celular'}' y agregada automáticamente al registro.`
        );
      } catch {
        // ignore
      }
    });

    return () => evt.close();
  }, [scannerHub, scannerConfig.wifiServerEnabled, showBanner]);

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
        await nav.hid.requestDevice({ filters: [] });
        await refreshHardwareDevices();
      }
    } catch (err) {
      scannerHub.addLog(
        'Hardware USB / Bluetooth',
        'WebHID / WebSerial',
        err instanceof Error ? err.message : 'Vinculación cancelada.',
        'Info'
      );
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
      if (ventaRapidaProductoId !== null || codigoModalDesconocido !== null) return;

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
  }, [scannerHub, ventaRapidaProductoId, codigoModalDesconocido]);

  const ventaRapidaProducto =
    ventaRapidaProductoId !== null
      ? productos.find((p) => p.id === ventaRapidaProductoId) ?? null
      : null;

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
              setLocatedProductEvent((prev) => ({ productId: prod.id, seq: (prev?.seq ?? 0) + 1 }));
              setSection('inventario');
            }}
          />
        )}

        {section === 'ventas' && (
          <VentasHubView
            productos={productos}
            movimientos={movimientos}
            carrito={carrito}
            abrirPantallaAlEscanear={abrirPantallaAlEscanear}
            cajaSesion={cajaSesion}
            gastosCaja={gastosCaja}
            onToggleAbrirPantalla={() => setAbrirPantallaAlEscanear((prev) => !prev)}
            onScanCode={(code) => {
              scannerHub.receiveExternalCode({
                rawCode: code,
                deviceId: 'POS-SCANNER',
                deviceName: 'Campo Escáner POS',
                deviceType: 'usb-hid',
                connectionMethod: 'Teclado / Escáner POS',
              });
            }}
            onUpdateCartQuantity={handleUpdateCartQuantity}
            onRemoveFromCart={(id) =>
              setCarrito((prev) => prev.filter((c) => c.producto.id !== id))
            }
            onClearCart={() => setCarrito([])}
            onCompletarVenta={handleCompletarVenta}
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
            locatedProductEvent={locatedProductEvent}
            onConsumeLocatedProduct={() => setLocatedProductEvent(null)}
            mobilePhotoEvent={mobilePhotoEvent}
            onConsumeMobilePhoto={() => setMobilePhotoEvent(null)}
            onSaveProducto={handleSaveProducto}
            onDeleteProducto={handleDeleteProducto}
            onUpdateFoto={handleUpdateProductoFoto}
            onRegistrarMovimientoStock={handleRegistrarMovimientoStock}
            onAplicarAjustesFisicos={handleAplicarAjustesFisicos}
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
                setAdminRequestedSubTab((prev) => ({
                  tab: 'dotnet',
                  seq: (prev?.seq ?? 0) + 1,
                }));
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
          onAgregarAlCarrito={handleAddToCart}
          onReabastecer={(prod, qty) => handleReabastecer(prod.id, qty)}
          onUpdateFoto={(prod, ruta) => handleUpdateProductoFoto(prod.id, ruta)}
        />
      )}

      {/* Pantalla emergente al escanear producto desconocido */}
      {codigoModalDesconocido && (
        <NuevoProductoModal
          initialCode={codigoModalDesconocido}
          mobilePhotoEvent={mobilePhotoEvent}
          onConsumeMobilePhoto={() => setMobilePhotoEvent(null)}
          onClose={() => setCodigoModalDesconocido(null)}
          onSave={(newProdData) => {
            const res = handleCreateFromPos(newProdData);
            if (!res.ok) {
              return { ok: false, message: res.message };
            }
            setCodigoModalDesconocido(null);
            if (abrirPantallaAlEscanear) {
              setVentaRapidaProductoId(res.producto.id);
            } else {
              handleAddToCart(res.producto, 1);
            }
            return { ok: true };
          }}
        />
      )}
    </div>
  );
}
