/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Barcode,
  CheckCircle2,
  Clock,
  Code2,
  FileSpreadsheet,
  HelpCircle,
  Home,
  Package,
  Settings2,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { INITIAL_MOVIMIENTOS, INITIAL_PRODUCTOS } from './data/seedData';
import {
  CartItem,
  MetodoPago,
  MovimientoVenta,
  Producto,
  SalePaymentDetails,
} from './types/inventory';
import { DashboardView } from './components/DashboardView';
import { InventarioView } from './components/InventarioView';
import { PosView } from './components/PosView';
import { ReportesView } from './components/ReportesView';
import { RespaldosView } from './components/RespaldosView';
import { AyudaView } from './components/AyudaView';
import { DotNetProjectView } from './components/DotNetProjectView';
import { DispositivosEscaneoView } from './components/DispositivosEscaneoView';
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
  | 'inventario'
  | 'pos'
  | 'dispositivos'
  | 'reportes'
  | 'respaldos'
  | 'ayuda'
  | 'dotnet';

const STORAGE_KEYS = {
  productos: 'stockpro_windows_productos_mxn_v3',
  movimientos: 'stockpro_windows_movimientos_mxn_v3',
  scannerConfig: 'stockpro_scanner_config_v1',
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
  const [abrirPantallaAlEscanear, setAbrirPantallaAlEscanear] = useState(true);
  const [carrito, setCarrito] = useState<CartItem[]>([]);
  const [globalBanner, setGlobalBanner] = useState<{ text: string; isError: boolean } | null>(
    null
  );
  const [ventaRapidaProductoId, setVentaRapidaProductoId] = useState<number | null>(null);
  const [codigoModalDesconocido, setCodigoModalDesconocido] = useState<string | null>(null);
  const [inventoryScanEvent, setInventoryScanEvent] = useState<{ code: string; seq: number } | null>(null);
  const [locatedProductEvent, setLocatedProductEvent] = useState<{ productId: number; seq: number } | null>(null);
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
      // fallback config
    }
    const hub = new UniversalScannerHub(initialCfg);
    hub.upsertDevice({
      id: 'HID-UNIVERSAL',
      type: 'usb-hid',
      name: 'Receptor Universal HID (USB / Bluetooth Teclado)',
      connectionMethod: 'HID Plug & Play',
      status: 'Conectado',
      detail: 'Captura automática en cualquier pantalla sin enfocar buscador',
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
      // fallback a datos iniciales
    }
    return sortProductosByName(INITIAL_PRODUCTOS);
  });

  const [movimientos, setMovimientos] = useState<MovimientoVenta[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.movimientos);
      if (saved) return JSON.parse(saved) as MovimientoVenta[];
    } catch {
      // fallback a datos iniciales
    }
    return INITIAL_MOVIMIENTOS;
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.productos, JSON.stringify(productos));
    } catch {
      // ignorar cuota llena
    }
  }, [productos]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.movimientos, JSON.stringify(movimientos));
    } catch {
      // ignorar cuota llena
    }
  }, [movimientos]);

  const showBanner = useCallback((text: string, isError = false) => {
    setGlobalBanner({ text, isError });
  }, []);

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

  const handleCreateFromPos = (data: Omit<Producto, 'id' | 'vendidosTotales'>): Producto => {
    const nextId = productos.reduce((max, p) => Math.max(max, p.id), 0) + 1;
    const nuevo: Producto = {
      id: nextId,
      vendidosTotales: 0,
      ...data,
    };
    setProductos((prev) => sortProductosByName([...prev, nuevo]));
    return nuevo;
  };

  const handleDeleteProducto = (id: number) => {
    setProductos((prev) => prev.filter((p) => p.id !== id));
    setMovimientos((prev) => prev.filter((m) => m.productoId !== id));
    setCarrito((prev) => prev.filter((c) => c.producto.id !== id));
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

      const metodoPago: MetodoPago = payment.metodoPago === 'Tarjeta' ? 'Tarjeta' : 'Efectivo';
      const montoRecibido =
        metodoPago === 'Tarjeta'
          ? totalCobrado
          : typeof payment.montoRecibido === 'number' && Number.isFinite(payment.montoRecibido)
            ? payment.montoRecibido
            : totalCobrado;

      if (metodoPago === 'Efectivo' && montoRecibido + 0.001 < totalCobrado) {
        return {
          ok: false,
          message: `El efectivo recibido ($${montoRecibido.toFixed(2)}) es menor al total a cobrar ($${totalCobrado.toFixed(2)}).`,
        };
      }

      const cambioEntregado =
        metodoPago === 'Tarjeta' ? 0 : Math.max(0, Number((montoRecibido - totalCobrado).toFixed(2)));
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

      const detallePago =
        metodoPago === 'Tarjeta'
          ? 'Pago con Tarjeta'
          : `Efectivo · Pagó con $${montoRecibido.toLocaleString('es-MX', {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })} · Cambio regresado: $${cambioEntregado.toLocaleString('es-MX', {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })} MXN`;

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
      const metodoPago: MetodoPago = payment.metodoPago === 'Tarjeta' ? 'Tarjeta' : 'Efectivo';
      const montoRecibido =
        metodoPago === 'Tarjeta'
          ? totalCobrado
          : typeof payment.montoRecibido === 'number' && Number.isFinite(payment.montoRecibido)
            ? payment.montoRecibido
            : totalCobrado;
      const cambioEntregado =
        metodoPago === 'Tarjeta' ? 0 : Math.max(0, Number((montoRecibido - totalCobrado).toFixed(2)));

      if (metodoPago === 'Efectivo' && montoRecibido + 0.001 < totalCobrado) {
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

      playScannerBeep();
      const detalleDirecto =
        metodoPago === 'Tarjeta'
          ? 'Tarjeta'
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

  // Enrutador centralizado FIFO de todas las lecturas (USB, Bluetooth, Android Wi-Fi)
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

  // Sincronizar catálogo local al servidor LAN para feedback inmediato en teléfonos Android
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
    }).catch(() => {
      // Ignorar si está offline sin servidor Express
    });
  }, [productos]);

  // Escucha SSE de teléfonos Android conectados por Wi-Fi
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
        // Ignorar JSON malformado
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
        // Ignorar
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
      // Entorno sin permisos WebHID/WebSerial
    }
  }, [scannerHub]);

  useEffect(() => {
    refreshHardwareDevices();

    const nav = navigator as Navigator & {
      hid?: {
        addEventListener?: (event: string, cb: () => void) => void;
        removeEventListener?: (event: string, cb: () => void) => void;
      };
      serial?: {
        addEventListener?: (event: string, cb: () => void) => void;
        removeEventListener?: (event: string, cb: () => void) => void;
      };
    };

    const onHardwareChange = () => {
      refreshHardwareDevices();
    };

    nav.hid?.addEventListener?.('connect', onHardwareChange);
    nav.hid?.addEventListener?.('disconnect', onHardwareChange);
    nav.serial?.addEventListener?.('connect', onHardwareChange);
    nav.serial?.addEventListener?.('disconnect', onHardwareChange);

    return () => {
      nav.hid?.removeEventListener?.('connect', onHardwareChange);
      nav.hid?.removeEventListener?.('disconnect', onHardwareChange);
      nav.serial?.removeEventListener?.('connect', onHardwareChange);
      nav.serial?.removeEventListener?.('disconnect', onHardwareChange);
    };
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

  // Escucha global HID (USB / Bluetooth) en cualquier pantalla cuando no hay modal abierto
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
    { key: 'inventario', label: 'Inventario', icon: Package },
    {
      key: 'pos',
      label: 'Punto de Venta',
      icon: Barcode,
      count: carrito.reduce((acc, c) => acc + c.cantidad, 0),
    },
    { key: 'dispositivos', label: 'Dispositivos de Escaneo', icon: Settings2 },
    { key: 'reportes', label: 'Reportes Excel', icon: FileSpreadsheet },
    { key: 'respaldos', label: 'Respaldos', icon: ShieldCheck },
    { key: 'ayuda', label: 'Ayuda', icon: HelpCircle },
    { key: 'dotnet', label: 'Código .NET 8 WPF', icon: Code2 },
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

  const handleSidebarExcelUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const result = await importInventoryFromExcel(file, productos, movimientos);
      handleApplyExcelImport(result);
    } catch (err) {
      showBanner(
        err instanceof Error ? err.message : 'No se pudo importar el archivo Excel (.xlsx).',
        true
      );
    } finally {
      e.target.value = '';
    }
  };

  const handleSidebarExcelExport = async () => {
    try {
      await exportInventoryToExcel(productos, movimientos);
      showBanner(
        'Respaldo Excel (.xlsx) descargado. Modifica precios, stock o agrega filas y vuelve a subirlo cuando quieras.'
      );
    } catch (err) {
      showBanner(
        err instanceof Error ? err.message : 'No se pudo generar el archivo Excel.',
        true
      );
    }
  };

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-[#F3F4F6] text-slate-900">
      {showSplash && (
        <SplashScreen
          productos={productos}
          movimientos={movimientos}
          onFinish={handleSplashFinish}
        />
      )}
      {/* Sidebar Fluent UI */}
      <aside className="w-full lg:w-60 shrink-0 bg-white border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col justify-between p-4">
        <div>
          <div className="px-2 pb-4 mb-4 border-b border-slate-200">
            <div className="text-lg font-bold tracking-tight text-slate-900 font-display">
              StockPro Windows
            </div>
            <div className="text-xs text-slate-500 mt-0.5">
              Inventario &amp; Punto de Venta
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

          <nav className="flex lg:flex-col gap-1 overflow-x-auto lg:overflow-visible pb-2 lg:pb-0">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = section === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setSection(item.key)}
                  className={`flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-md text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                    isActive
                      ? 'bg-[#0F6CBD] text-white'
                      : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </span>
                  {item.count !== undefined && item.count > 0 && (
                    <span
                      className={`text-xs font-bold tabular-nums px-1.5 py-0.5 rounded ${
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

        <div className="hidden lg:flex flex-col gap-2 pt-4 border-t border-slate-200">
          <button
            type="button"
            onClick={handleSidebarExcelExport}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2.5 text-xs font-semibold text-white bg-[#0F6CBD] hover:bg-[#0c5aa1] rounded-md transition-colors"
          >
            <FileSpreadsheet className="w-4 h-4" />
            Descargar Respaldo Excel
          </button>
          <label className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md transition-colors cursor-pointer">
            <Upload className="w-4 h-4 text-[#0F6CBD]" />
            Subir Excel Modificado
            <input
              type="file"
              accept=".xlsx"
              onChange={handleSidebarExcelUpload}
              className="hidden"
            />
          </label>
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
        {section === 'inventario' && (
          <InventarioView
            productos={productos}
            onSaveProducto={handleSaveProducto}
            onDeleteProducto={handleDeleteProducto}
            onUpdateFoto={handleUpdateProductoFoto}
            externalScanEvent={inventoryScanEvent}
            onConsumeExternalScan={() => setInventoryScanEvent(null)}
            locatedProductEvent={locatedProductEvent}
            onConsumeLocatedProduct={() => setLocatedProductEvent(null)}
          />
        )}
        {section === 'pos' && (
          <PosView
            productos={productos}
            movimientos={movimientos}
            carrito={carrito}
            abrirPantallaAlEscanear={abrirPantallaAlEscanear}
            onToggleAbrirPantalla={() => setAbrirPantallaAlEscanear((prev) => !prev)}
            onScanCode={(code, modoReabastecer) => {
              if (modoReabastecer) {
                handleScanCode(code, true);
              } else {
                scannerHub.receiveExternalCode({
                  rawCode: code,
                  deviceId: 'POS-SCANNER',
                  deviceName: 'Campo Escáner POS',
                  deviceType: 'usb-hid',
                  connectionMethod: 'Teclado / Escáner POS',
                });
              }
            }}
            onUpdateCartQuantity={handleUpdateCartQuantity}
            onRemoveFromCart={(id) =>
              setCarrito((prev) => prev.filter((c) => c.producto.id !== id))
            }
            onClearCart={() => setCarrito([])}
            onCompletarVenta={handleCompletarVenta}
          />
        )}
        {section === 'dispositivos' && (
          <DispositivosEscaneoView
            devices={scannerDevices}
            logs={scannerLogs}
            config={scannerConfig}
            statusMessage={globalBanner?.text ?? null}
            onRefreshHardware={refreshHardwareDevices}
            onTestDevice={async (deviceId) => {
              const dev = scannerDevices.find((d) => d.id === deviceId);
              if (dev?.isRemote && dev.status !== 'Desconectado') {
                await fetch('/api/scanner/ping', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ deviceId }),
                }).catch(() => {});
              }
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
                // Ignorar
              }
            }}
            onClearLogs={() => scannerHub.clearLogs()}
            onLinkSerialOrHid={linkSerialOrHid}
          />
        )}
        {section === 'reportes' && (
          <ReportesView
            productos={productos}
            movimientos={movimientos}
            onImportExcel={handleApplyExcelImport}
          />
        )}
        {section === 'respaldos' && (
          <RespaldosView
            productos={productos}
            movimientos={movimientos}
            scannerConfig={scannerConfig}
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
                  // Ignorar
                }
              }
              showBanner(summaryMessage);
            }}
          />
        )}
        {section === 'ayuda' && (
          <AyudaView onNavigate={(target) => setSection(target)} />
        )}
        {section === 'dotnet' && <DotNetProjectView />}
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
          onClose={() => setCodigoModalDesconocido(null)}
          onSave={(newProdData) => {
            const created = handleCreateFromPos(newProdData);
            setCodigoModalDesconocido(null);
            if (abrirPantallaAlEscanear) {
              setVentaRapidaProductoId(created.id);
            } else {
              handleAddToCart(created, 1);
            }
          }}
        />
      )}
    </div>
  );
}
