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
  ScanBarcode,
  Upload,
} from 'lucide-react';
import { INITIAL_MOVIMIENTOS, INITIAL_PRODUCTOS } from './data/seedData';
import { CartItem, MovimientoVenta, Producto } from './types/inventory';
import { DashboardView } from './components/DashboardView';
import { InventarioView } from './components/InventarioView';
import { PosView } from './components/PosView';
import { ReportesView } from './components/ReportesView';
import { AyudaView } from './components/AyudaView';
import { DotNetProjectView } from './components/DotNetProjectView';
import { VentaRapidaModal } from './components/VentaRapidaModal';
import { NuevoProductoModal } from './components/NuevoProductoModal';
import { SplashScreen } from './components/SplashScreen';
import {
  ExcelImportResult,
  exportInventoryToExcel,
  importInventoryFromExcel,
} from './utils/excelExport';
import { playScannerBeep } from './utils/barcode';

type SectionKey = 'inicio' | 'inventario' | 'pos' | 'reportes' | 'ayuda' | 'dotnet';

const STORAGE_KEYS = {
  productos: 'stockpro_windows_productos_mxn_v3',
  movimientos: 'stockpro_windows_movimientos_mxn_v3',
};

const sortProductosByName = (list: Producto[]) =>
  [...list].sort((a, b) =>
    a.nombre.localeCompare(b.nombre, 'es-MX', { sensitivity: 'base', numeric: true })
  );

export default function App() {
  const [showSplash, setShowSplash] = useState(true);
  const [section, setSection] = useState<SectionKey>('inicio');
  const [abrirPantallaAlEscanear, setAbrirPantallaAlEscanear] = useState(true);
  const [carrito, setCarrito] = useState<CartItem[]>([]);
  const [globalScanInput, setGlobalScanInput] = useState('');
  const [globalBanner, setGlobalBanner] = useState<{ text: string; isError: boolean } | null>(
    null
  );
  const [ventaRapidaProductoId, setVentaRapidaProductoId] = useState<number | null>(null);
  const [codigoModalDesconocido, setCodigoModalDesconocido] = useState<string | null>(null);
  const [inventoryScanEvent, setInventoryScanEvent] = useState<{ code: string; seq: number } | null>(null);
  const [ahora, setAhora] = useState<Date>(() => new Date());
  const handleSplashFinish = useCallback(() => setShowSplash(false), []);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setAhora(new Date());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const hidBufferRef = useRef<string>('');
  const hidLastKeyTimeRef = useRef<number>(0);
  const hidFlushTimerRef = useRef<number | null>(null);
  const scanInputLastKeyTimeRef = useRef<number>(0);
  const scanInputBurstCountRef = useRef<number>(0);
  const scanInputTimerRef = useRef<number | null>(null);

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
    (items: CartItem[]): { ok: boolean; message: string } => {
      for (const item of items) {
        const prod = productos.find((p) => p.id === item.producto.id);
        if (!prod || item.cantidad > prod.stockActual) {
          return {
            ok: false,
            message: `Stock insuficiente para '${item.producto.nombre}'. Disponible: ${prod?.stockActual ?? 0}.`,
          };
        }
      }

      const nowIso = new Date().toISOString();
      let nextMovId = movimientos.reduce((max, m) => Math.max(max, m.id), 0) + 1;
      const nuevosMovimientos: MovimientoVenta[] = [];
      let totalCobrado = 0;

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
        totalCobrado += prod.precioVenta * item.cantidad;

        nuevosMovimientos.push({
          id: nextMovId++,
          productoId: prod.id,
          cantidadVendida: item.cantidad,
          precioUnitario: prod.precioVenta,
          ganancia,
          fechaHora: nowIso,
        });
      }

      setMovimientos((prev) => [...prev, ...nuevosMovimientos]);
      setCarrito([]);

      const msg = `Venta cobrada por $${totalCobrado.toLocaleString('es-MX', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })} MXN. Inventario, ventas del día y del mes actualizados.`;

      showBanner(msg);
      return { ok: true, message: msg };
    },
    [productos, movimientos, showBanner]
  );

  const handleDirectSale = useCallback(
    (prod: Producto, cantidad: number) => {
      if (cantidad <= 0 || cantidad > prod.stockActual) {
        showBanner(`Stock insuficiente para '${prod.nombre}'.`, true);
        return;
      }

      const nowIso = new Date().toISOString();
      const nextMovId = movimientos.reduce((max, m) => Math.max(max, m.id), 0) + 1;
      const totalCobrado = prod.precioVenta * cantidad;
      const ganancia = (prod.precioVenta - prod.precioCosto) * cantidad;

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
        },
      ]);

      playScannerBeep();
      showBanner(
        `Venta directa registrada: ${cantidad} × '${prod.nombre}' ($${totalCobrado.toLocaleString(
          'es-MX',
          { minimumFractionDigits: 2, maximumFractionDigits: 2 }
        )} MXN).`
      );
    },
    [movimientos, showBanner]
  );

  const handleScanCode = useCallback(
    (rawCode: string, modoReabastecer = false) => {
      const code = rawCode.trim();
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
          `El producto con código "${code}" no existe en la base de datos. Elige agregarlo manualmente o buscar sus datos en internet.`,
          true
        );
        setCodigoModalDesconocido(code);
      }
    },
    [productos, abrirPantallaAlEscanear, handleReabastecer, handleAddToCart, showBanner]
  );

  // Escucha global HID (USB / Bluetooth) en cualquier pantalla cuando no hay modal abierto
  useEffect(() => {
    const flushGlobalBuffer = () => {
      if (hidFlushTimerRef.current !== null) {
        window.clearTimeout(hidFlushTimerRef.current);
        hidFlushTimerRef.current = null;
      }
      const code = hidBufferRef.current.trim();
      hidBufferRef.current = '';
      if (code.length >= 4) {
        if (section === 'inventario') {
          setInventoryScanEvent((prev) => ({ code, seq: (prev?.seq ?? 0) + 1 }));
        } else {
          handleScanCode(code, false);
        }
        return true;
      }
      return false;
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

      if (e.key === 'Enter' || e.key === 'Tab') {
        if (hidBufferRef.current.length >= 4 && delta < 280) {
          e.preventDefault();
          flushGlobalBuffer();
        } else {
          if (hidFlushTimerRef.current !== null) {
            window.clearTimeout(hidFlushTimerRef.current);
            hidFlushTimerRef.current = null;
          }
          hidBufferRef.current = '';
        }
        return;
      }

      if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) {
        if (delta > 120 && hidBufferRef.current.length > 0) {
          hidBufferRef.current = '';
        }
        hidBufferRef.current += e.key;

        // Auto-disparo si el escáner no envía Enter ni Tab al final (modo sin sufijo)
        if (hidFlushTimerRef.current !== null) {
          window.clearTimeout(hidFlushTimerRef.current);
        }
        if (hidBufferRef.current.length >= 6) {
          hidFlushTimerRef.current = window.setTimeout(() => {
            hidFlushTimerRef.current = null;
            if (hidBufferRef.current.length >= 6) {
              flushGlobalBuffer();
            } else {
              hidBufferRef.current = '';
            }
          }, 150);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      if (hidFlushTimerRef.current !== null) {
        window.clearTimeout(hidFlushTimerRef.current);
      }
    };
  }, [section, ventaRapidaProductoId, codigoModalDesconocido, handleScanCode]);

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
    { key: 'reportes', label: 'Reportes Excel', icon: FileSpreadsheet },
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
      <aside className="w-full lg:w-64 shrink-0 bg-white border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col justify-between p-4">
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
      <main className="flex-1 min-w-0 p-5 lg:p-8 max-w-[1440px] space-y-5">
        {/* Barra Superior: Escáner Rápido */}
        <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2">
          <div>
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
              <ScanBarcode className="w-4 h-4 text-[#0F6CBD] shrink-0" />
              <span>Escáner Rápido de Venta y Alta</span>
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
              Solo presiona el gatillo/botón de tu escáner USB o Bluetooth en cualquier pantalla (sin necesidad de dar clic en &quot;Escanear&quot;) o escribe un código + Enter: si existe abre el cobro rápido; si es nuevo lo busca en internet.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (scanInputTimerRef.current !== null) {
                  window.clearTimeout(scanInputTimerRef.current);
                  scanInputTimerRef.current = null;
                }
                scanInputBurstCountRef.current = 0;
                handleScanCode(globalScanInput, false);
                setGlobalScanInput('');
              }}
              className="flex items-center gap-2 flex-1 min-w-[240px]"
            >
              <input
                type="text"
                value={globalScanInput}
                onChange={(e) => {
                  const nextVal = e.target.value;
                  setGlobalScanInput(nextVal);
                  const now = performance.now();
                  const delta = scanInputLastKeyTimeRef.current
                    ? now - scanInputLastKeyTimeRef.current
                    : Infinity;
                  scanInputLastKeyTimeRef.current = now;

                  if (delta <= 95) {
                    scanInputBurstCountRef.current += 1;
                  } else {
                    scanInputBurstCountRef.current = 1;
                  }

                  if (scanInputTimerRef.current !== null) {
                    window.clearTimeout(scanInputTimerRef.current);
                    scanInputTimerRef.current = null;
                  }

                  if (scanInputBurstCountRef.current >= 6 && nextVal.trim().length >= 6) {
                    const captured = nextVal.trim();
                    scanInputTimerRef.current = window.setTimeout(() => {
                      scanInputTimerRef.current = null;
                      scanInputBurstCountRef.current = 0;
                      setGlobalScanInput('');
                      handleScanCode(captured, false);
                    }, 150);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Tab' && globalScanInput.trim().length >= 4) {
                    e.preventDefault();
                    if (scanInputTimerRef.current !== null) {
                      window.clearTimeout(scanInputTimerRef.current);
                      scanInputTimerRef.current = null;
                    }
                    scanInputBurstCountRef.current = 0;
                    const code = globalScanInput;
                    setGlobalScanInput('');
                    handleScanCode(code, false);
                  }
                }}
                placeholder="Código exacto o pasa tu escáner directo..."
                className="flex-1 text-xs font-mono px-3 py-2 bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0F6CBD]"
              />
              <button
                type="submit"
                className="px-3.5 py-2 text-xs font-semibold text-white bg-[#0F6CBD] hover:bg-[#0c5aa1] rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                Escanear
              </button>
            </form>

            {productos[0] && (
              <button
                type="button"
                onClick={() => handleScanCode(productos[0].codigoBarras, false)}
                className="px-2.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-md whitespace-nowrap shrink-0"
              >
                Probar ({productos[0].codigoBarras})
              </button>
            )}
          </div>
        </div>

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
          />
        )}
        {section === 'pos' && (
          <PosView
            productos={productos}
            carrito={carrito}
            abrirPantallaAlEscanear={abrirPantallaAlEscanear}
            onToggleAbrirPantalla={() => setAbrirPantallaAlEscanear((prev) => !prev)}
            onScanCode={handleScanCode}
            onUpdateCartQuantity={handleUpdateCartQuantity}
            onRemoveFromCart={(id) =>
              setCarrito((prev) => prev.filter((c) => c.producto.id !== id))
            }
            onClearCart={() => setCarrito([])}
            onCompletarVenta={handleCompletarVenta}
          />
        )}
        {section === 'reportes' && (
          <ReportesView
            productos={productos}
            movimientos={movimientos}
            onImportExcel={handleApplyExcelImport}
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
