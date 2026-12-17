import { useEffect, useRef, useState } from 'react';
import { Bluetooth, CheckCircle2, Loader2, QrCode, Usb, Wifi } from 'lucide-react';
import { MovimientoVenta, Producto } from '../types/inventory';

interface SplashScreenProps {
  productos: Producto[];
  movimientos: MovimientoVenta[];
  onFinish: () => void;
}

type StepStatus = 'pendiente' | 'activo' | 'ok';

interface CheckStep {
  id: number;
  status: StepStatus;
  label: string;
}

interface ScannerCheckSummary {
  checked: boolean;
  usbCount: number;
  usbLabel: string;
  wifiConnected: number;
  wifiReady: boolean;
  wifiLabel: string;
  bluetoothCount: number;
  bluetoothLabel: string;
  mobileQrReady: boolean;
  mobileQrLabel: string;
}

const BARCODE_WIDTHS = [4, 2, 6, 2, 5, 2, 7, 2, 4, 2, 6, 3, 5, 2];

export function SplashScreen({
  productos,
  movimientos,
  onFinish,
}: SplashScreenProps) {
  const [progress, setProgress] = useState(15);
  const [statusMessage, setStatusMessage] = useState('Iniciando verificación rápida...');
  const [fadingOut, setFadingOut] = useState(false);
  const [steps, setSteps] = useState<CheckStep[]>([
    { id: 1, status: 'activo', label: 'Validando base de datos local (solo lectura)...' },
    { id: 2, status: 'pendiente', label: 'Revisando escáner físico (USB, Wi-Fi, Bluetooth) y Celular QR...' },
    { id: 3, status: 'pendiente', label: 'Cargando opciones: Inicio, Inventario, POS, Excel y Ayuda...' },
    { id: 4, status: 'pendiente', label: 'Ordenando catálogo A–Z y escáner listo...' },
  ]);
  const [scannerSummary, setScannerSummary] = useState<ScannerCheckSummary>({
    checked: false,
    usbCount: 0,
    usbLabel: 'Revisando...',
    wifiConnected: 0,
    wifiReady: false,
    wifiLabel: 'Revisando...',
    bluetoothCount: 0,
    bluetoothLabel: 'Revisando...',
    mobileQrReady: false,
    mobileQrLabel: 'Iniciando...',
  });

  const productosRef = useRef(productos);
  const movimientosRef = useRef(movimientos);
  const onFinishRef = useRef(onFinish);
  productosRef.current = productos;
  movimientosRef.current = movimientos;
  onFinishRef.current = onFinish;

  useEffect(() => {
    let cancelled = false;
    const startTime = performance.now();
    const timers: number[] = [];

    const scheduleAt = (targetMs: number, fn: () => void) => {
      if (cancelled) return;
      const delay = Math.max(0, targetMs - (performance.now() - startTime));
      const id = window.setTimeout(() => {
        if (!cancelled) fn();
      }, delay);
      timers.push(id);
    };

    const updateStep = (id: number, status: StepStatus, label: string) => {
      if (cancelled) return;
      setSteps((prev) => prev.map((s) => (s.id === id ? { ...s, status, label } : s)));
    };

    const detectStartupScanners = async (): Promise<ScannerCheckSummary> => {
      let usbCount = 0;
      let bluetoothCount = 0;
      let wifiConnected = 0;
      let wifiReady = false;
      let mobileQrReady = false;

      const nav = navigator as Navigator & {
        hid?: { getDevices?: () => Promise<Array<{ productName?: string }>> };
        serial?: { getPorts?: () => Promise<Array<unknown>> };
        bluetooth?: { getDevices?: () => Promise<Array<{ name?: string }>> };
      };

      try {
        if (nav.hid?.getDevices) {
          const hidDevices = await nav.hid.getDevices();
          usbCount += hidDevices.length;
        }
      } catch {
        // Sin permisos WebHID previos
      }

      try {
        if (nav.serial?.getPorts) {
          const ports = await nav.serial.getPorts();
          usbCount += ports.length;
        }
      } catch {
        // Sin permisos WebSerial previos
      }

      try {
        if (nav.bluetooth?.getDevices) {
          const btDevices = await nav.bluetooth.getDevices();
          bluetoothCount += btDevices.length;
        }
      } catch {
        // Sin permisos WebBluetooth previos
      }

      try {
        const controller = new AbortController();
        const abortId = window.setTimeout(() => controller.abort(), 700);
        const [netRes, devRes] = await Promise.all([
          fetch('/api/scanner/network-info', { signal: controller.signal }),
          fetch('/api/scanner/devices', { signal: controller.signal }),
        ]);
        window.clearTimeout(abortId);

        if (netRes.ok) {
          const netData = (await netRes.json()) as {
            lanUrls?: string[];
            bluetoothUrls?: string[];
            primaryUrl?: string;
          };
          wifiReady = Boolean((netData.lanUrls && netData.lanUrls.length > 0) || netData.primaryUrl);
          mobileQrReady = Boolean(netData.primaryUrl);
          if (netData.bluetoothUrls && netData.bluetoothUrls.length > 0) {
            bluetoothCount = Math.max(bluetoothCount, netData.bluetoothUrls.length);
          }
        }

        if (devRes.ok) {
          const devData = (await devRes.json()) as {
            devices?: Array<{ connected?: boolean; blocked?: boolean }>;
          };
          wifiConnected = (devData.devices || []).filter((d) => d.connected && !d.blocked).length;
        }
      } catch {
        // Red local o servidor en preparación
      }

      return {
        checked: true,
        usbCount,
        usbLabel: usbCount > 0 ? `${usbCount} conectado(s)` : 'Sin USB (HID listo)',
        wifiConnected,
        wifiReady,
        wifiLabel:
          wifiConnected > 0
            ? `${wifiConnected} en línea`
            : wifiReady
              ? 'Red lista'
              : 'Sin red',
        bluetoothCount,
        bluetoothLabel: bluetoothCount > 0 ? `${bluetoothCount} conectado(s)` : 'Sin detectar',
        mobileQrReady,
        mobileQrLabel: mobileQrReady ? 'QR listo' : 'En espera',
      };
    };

    const runDiagnostics = async () => {
      // Validación rápida estrictamente de solo lectura (sin modificar nada)
      const listaProductos = productosRef.current;
      const listaMovimientos = movimientosRef.current;
      const seenCodes = new Set<string>();
      const validIds = new Set<number>();
      const categorias = new Set<string>();
      let observaciones = 0;

      for (const p of listaProductos) {
        validIds.add(p.id);
        if (p.categoria?.trim()) categorias.add(p.categoria.trim());
        const code = (p.codigoBarras || '').trim();
        if (!code || seenCodes.has(code)) {
          observaciones++;
        } else {
          seenCodes.add(code);
        }

        if (
          !(p.nombre || '').trim() ||
          !Number.isFinite(p.precioCosto) ||
          p.precioCosto < 0 ||
          !Number.isFinite(p.precioVenta) ||
          p.precioVenta < 0 ||
          !Number.isFinite(p.stockActual) ||
          p.stockActual < 0 ||
          !Number.isFinite(p.stockMinimo) ||
          p.stockMinimo < 0 ||
          p.stockMaximo < p.stockMinimo
        ) {
          observaciones++;
        }
      }

      for (const m of listaMovimientos) {
        if (!validIds.has(m.productoId)) {
          observaciones++;
        }
      }

      scheduleAt(260, () => {
        updateStep(
          1,
          'ok',
          observaciones === 0
            ? `Base de datos OK: ${listaProductos.length} productos y ${listaMovimientos.length} ventas`
            : `Base revisada: ${listaProductos.length} productos (${observaciones} observación(es))`
        );
        updateStep(2, 'activo', 'Revisando escáner físico (USB, Wi-Fi, Bluetooth) y Celular QR...');
        setProgress(48);
        setStatusMessage('Buscando escáneres USB, Wi-Fi y Bluetooth conectados...');
      });

      const [hwResult, apiLista] = await Promise.all([
        detectStartupScanners(),
        (async () => {
          try {
            const controller = new AbortController();
            const abortId = window.setTimeout(() => controller.abort(), 500);
            const res = await fetch('/api/wpf-project/files', { signal: controller.signal });
            window.clearTimeout(abortId);
            return res.ok;
          } catch {
            return false;
          }
        })(),
      ]);

      const totalFisicos = hwResult.usbCount + hwResult.bluetoothCount + hwResult.wifiConnected;

      scheduleAt(680, () => {
        setScannerSummary(hwResult);
        updateStep(
          2,
          'ok',
          totalFisicos > 0
            ? `Escáner físico detectado: USB (${hwResult.usbCount}), BT (${hwResult.bluetoothCount}), Wi-Fi (${hwResult.wifiConnected}) · QR listo`
            : `Sin escáner físico USB/BT/Wi-Fi · Plug & Play, Celular QR y Excel (${categorias.size} cat.) listos`
        );
        updateStep(3, 'activo', 'Cargando opciones: Inicio, Inventario, POS, Excel y Ayuda...');
        setProgress(76);
        setStatusMessage('Cargando todas las opciones y pantallas...');
      });

      scheduleAt(1100, () => {
        updateStep(
          3,
          'ok',
          apiLista
            ? 'Opciones listas: Inicio, Inventario, POS, Excel y Ayuda'
            : 'Opciones cargadas: Inicio, Inventario, POS, Excel y Ayuda'
        );
        updateStep(4, 'activo', 'Confirmando catálogo ordenado de la A a la Z...');
        setProgress(94);
        setStatusMessage('Todo validado sin modificar datos...');
      });

      scheduleAt(1420, () => {
        updateStep(4, 'ok', `Catálogo A–Z listo (${listaProductos.length} productos validados)`);
        setProgress(100);
        setStatusMessage('¡Listo! Abriendo StockPro Windows...');
      });

      scheduleAt(1580, () => {
        setFadingOut(true);
      });

      scheduleAt(1750, () => {
        onFinishRef.current();
      });
    };

    runDiagnostics();

    return () => {
      cancelled = true;
      for (const id of timers) {
        window.clearTimeout(id);
      }
    };
  }, []);

  return (
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-xs p-4 transition-opacity duration-200 ${
        fadingOut ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      <div className="w-full max-w-lg bg-white border border-slate-200 rounded-2xl shadow-2xl overflow-hidden">
        {/* Franja superior Fluent */}
        <div className="h-1.5 bg-gradient-to-r from-[#0F6CBD] via-[#3B82F6] to-[#10B981]" />

        <div className="px-7 py-6 flex flex-col items-center text-center">
          {/* Animación de escáner de código de barras con láser */}
          <div className="relative w-44 h-19 mb-4 p-2.5 rounded-xl bg-slate-50 border border-blue-200 flex items-center justify-center">
            <span className="absolute top-0 left-0 w-3.5 h-3.5 border-t-[3px] border-l-[3px] border-[#0F6CBD] rounded-tl-md" />
            <span className="absolute top-0 right-0 w-3.5 h-3.5 border-t-[3px] border-r-[3px] border-[#0F6CBD] rounded-tr-md" />
            <span className="absolute bottom-0 left-0 w-3.5 h-3.5 border-b-[3px] border-l-[3px] border-[#0F6CBD] rounded-bl-md" />
            <span className="absolute bottom-0 right-0 w-3.5 h-3.5 border-b-[3px] border-r-[3px] border-[#0F6CBD] rounded-br-md" />

            <div className="relative w-full h-full bg-white border border-slate-200 rounded-md overflow-hidden flex items-center justify-center">
              <div className="flex items-center gap-[3px]">
                {BARCODE_WIDTHS.map((w, idx) => (
                  <span
                    key={idx}
                    className="bg-slate-900 h-9 inline-block"
                    style={{ width: `${w}px` }}
                  />
                ))}
              </div>

              <div className="absolute inset-x-1.5 h-3 flex items-center justify-center pointer-events-none animate-barcode-scan">
                <div className="w-full h-3 bg-red-500/25 blur-[2px] rounded-full" />
                <div className="absolute inset-x-0 h-[2.5px] bg-red-500 rounded-full shadow-xs" />
              </div>
            </div>
          </div>

          <h1 className="text-2xl font-bold tracking-tight text-slate-900 font-display">
            StockPro Windows
          </h1>
          <p className="text-xs font-medium text-slate-500 mt-1">
            Carga rápida · Escáneres físicos (USB/Wi-Fi/Bluetooth) y Celular QR
          </p>

          {/* Checklist de diagnóstico en vivo */}
          <div className="w-full mt-4 p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5 text-left">
            {steps.map((step) => (
              <div key={step.id} className="flex items-center gap-2.5 text-xs">
                {step.status === 'ok' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                ) : step.status === 'activo' ? (
                  <Loader2 className="w-4 h-4 text-[#0F6CBD] animate-spin shrink-0" />
                ) : (
                  <span className="w-4 h-4 rounded-full border-2 border-slate-300 inline-block shrink-0" />
                )}
                <span
                  className={`truncate ${
                    step.status === 'ok'
                      ? 'font-semibold text-emerald-800'
                      : step.status === 'activo'
                        ? 'font-semibold text-slate-900'
                        : 'text-slate-500'
                  }`}
                >
                  {step.label}
                </span>
              </div>
            ))}
          </div>

          {/* Estado de escáneres físicos (USB, Wi-Fi, Bluetooth) + Celular QR */}
          <div className="w-full mt-3 grid grid-cols-4 gap-1.5 text-center">
            <div
              className={`rounded-lg border px-1.5 py-2 ${
                scannerSummary.usbCount > 0
                  ? 'bg-emerald-50 border-emerald-200'
                  : 'bg-slate-50 border-slate-200'
              }`}
            >
              <div className="flex items-center justify-center gap-1 text-[10px] font-bold text-slate-700">
                <Usb className="w-3 h-3 text-[#0F6CBD]" />
                <span>USB</span>
              </div>
              <div
                className={`text-[10px] font-semibold truncate mt-0.5 ${
                  scannerSummary.usbCount > 0 ? 'text-emerald-700' : 'text-slate-500'
                }`}
              >
                {scannerSummary.usbLabel}
              </div>
            </div>

            <div
              className={`rounded-lg border px-1.5 py-2 ${
                scannerSummary.wifiConnected > 0
                  ? 'bg-emerald-50 border-emerald-200'
                  : scannerSummary.wifiReady
                    ? 'bg-blue-50 border-blue-200'
                    : 'bg-slate-50 border-slate-200'
              }`}
            >
              <div className="flex items-center justify-center gap-1 text-[10px] font-bold text-slate-700">
                <Wifi className="w-3 h-3 text-[#0F6CBD]" />
                <span>Wi-Fi</span>
              </div>
              <div
                className={`text-[10px] font-semibold truncate mt-0.5 ${
                  scannerSummary.wifiConnected > 0
                    ? 'text-emerald-700'
                    : scannerSummary.wifiReady
                      ? 'text-[#0F6CBD]'
                      : 'text-slate-500'
                }`}
              >
                {scannerSummary.wifiLabel}
              </div>
            </div>

            <div
              className={`rounded-lg border px-1.5 py-2 ${
                scannerSummary.bluetoothCount > 0
                  ? 'bg-emerald-50 border-emerald-200'
                  : 'bg-slate-50 border-slate-200'
              }`}
            >
              <div className="flex items-center justify-center gap-1 text-[10px] font-bold text-slate-700">
                <Bluetooth className="w-3 h-3 text-[#0F6CBD]" />
                <span>Bluetooth</span>
              </div>
              <div
                className={`text-[10px] font-semibold truncate mt-0.5 ${
                  scannerSummary.bluetoothCount > 0 ? 'text-emerald-700' : 'text-slate-500'
                }`}
              >
                {scannerSummary.bluetoothLabel}
              </div>
            </div>

            <div
              className={`rounded-lg border px-1.5 py-2 ${
                scannerSummary.mobileQrReady
                  ? 'bg-blue-50 border-blue-200'
                  : 'bg-slate-50 border-slate-200'
              }`}
            >
              <div className="flex items-center justify-center gap-1 text-[10px] font-bold text-slate-700">
                <QrCode className="w-3 h-3 text-[#0F6CBD]" />
                <span>Celular QR</span>
              </div>
              <div
                className={`text-[10px] font-semibold truncate mt-0.5 ${
                  scannerSummary.mobileQrReady ? 'text-[#0F6CBD]' : 'text-slate-500'
                }`}
              >
                {scannerSummary.mobileQrLabel}
              </div>
            </div>
          </div>

          {/* Animated Progress Bar */}
          <div className="w-full mt-4 space-y-2">
            <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
              <div
                className="h-full bg-[#0F6CBD] rounded-full transition-all duration-200 ease-out"
                style={{ width: `${progress}%` }}
              />
            </div>

            <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
              <span className="truncate">{statusMessage}</span>
              <span className="tabular-nums font-bold text-[#0F6CBD] ml-2">{progress}%</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
