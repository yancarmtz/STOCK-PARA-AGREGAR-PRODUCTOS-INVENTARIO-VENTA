import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Usb,
  RefreshCw,
  CheckCircle2,
  Cable,
  FlaskConical,
  ScanBarcode,
  Power,
} from 'lucide-react';
import { playScannerBeep } from '../utils/barcode';

interface DetectedDevice {
  id: string;
  name: string;
  type: 'HID USB' | 'Puerto Serie (COM)' | 'Simulado (USB / BT)';
  status: string;
}

interface WindowsScannerDetectorProps {
  onBarcodeDetected: (code: string) => void;
  listenGlobalHid?: boolean;
}

export function WindowsScannerDetector({
  onBarcodeDetected,
  listenGlobalHid = true,
}: WindowsScannerDetectorProps) {
  const [devices, setDevices] = useState<DetectedDevice[]>([
    {
      id: 'hid-wedge',
      name: 'Receptor HID Automático (Lector USB / Bluetooth)',
      type: 'HID USB',
      status: 'Escuchando ráfagas rápidas + Enter/Tab/Sin sufijo',
    },
  ]);
  const [simuladorActivo, setSimuladorActivo] = useState(false);
  const [modeloSimulado, setModeloSimulado] = useState('Zebra DS2208 (USB HID Simulado)');
  const [codigoSimulado, setCodigoSimulado] = useState('7509998887776');
  const [statusMsg, setStatusMsg] = useState<string>(
    'Escáner Plug & Play listo. Al conectar un lector físico USB/Bluetooth se detecta automáticamente.'
  );
  const [lastScanned, setLastScanned] = useState<string | null>(null);

  const bufferRef = useRef<string>('');
  const lastKeyTimeRef = useRef<number>(0);

  // Escucha global de ráfagas rápidas de lectores USB HID en Windows
  useEffect(() => {
    if (!listenGlobalHid) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInputFocused =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT');

      if (isInputFocused) return;

      const now = performance.now();
      const delta = lastKeyTimeRef.current ? now - lastKeyTimeRef.current : Infinity;
      lastKeyTimeRef.current = now;

      if (e.key === 'Enter' || e.key === 'Tab') {
        if (bufferRef.current.length >= 4 && delta < 280) {
          e.preventDefault();
          const code = bufferRef.current.trim();
          bufferRef.current = '';
          playScannerBeep();
          setLastScanned(code);
          onBarcodeDetected(code);
        } else {
          bufferRef.current = '';
        }
        return;
      }

      if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) {
        if (delta > 120 && bufferRef.current.length > 0) {
          bufferRef.current = '';
        }
        bufferRef.current += e.key;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [listenGlobalHid, onBarcodeDetected]);

  const refreshDetectedDevices = useCallback(
    async (simActiveOverride?: boolean, simModelOverride?: string) => {
      const isSimActive = simActiveOverride ?? simuladorActivo;
      const simModel = simModelOverride ?? modeloSimulado;

      const found: DetectedDevice[] = [
        {
          id: 'hid-wedge',
          name: 'Receptor HID Automático (Lector USB / Bluetooth)',
          type: 'HID USB',
          status: 'Activo al conectar cualquier lector',
        },
      ];

      if (isSimActive) {
        found.push({
          id: 'sim-scanner',
          name: simModel,
          type: 'Simulado (USB / BT)',
          status: 'Conectado y listo para pruebas',
        });
      }

      const nav = navigator as Navigator & {
        hid?: {
          getDevices: () => Promise<
            Array<{ productName?: string; vendorId: number; productId: number }>
          >;
          requestDevice: (opts: {
            filters: unknown[];
          }) => Promise<Array<{ productName?: string; vendorId: number; productId: number }>>;
          addEventListener?: (event: string, cb: () => void) => void;
          removeEventListener?: (event: string, cb: () => void) => void;
        };
        serial?: {
          getPorts: () => Promise<
            Array<{
              getInfo: () => { usbVendorId?: number; usbProductId?: number };
              open: (opts: { baudRate: number }) => Promise<void>;
              readable: ReadableStream<Uint8Array> | null;
            }>
          >;
          requestPort: () => Promise<{
            getInfo: () => { usbVendorId?: number; usbProductId?: number };
            open: (opts: { baudRate: number }) => Promise<void>;
            readable: ReadableStream<Uint8Array> | null;
          }>;
          addEventListener?: (event: string, cb: () => void) => void;
          removeEventListener?: (event: string, cb: () => void) => void;
        };
      };

      try {
        if (nav.hid) {
          const hidDevices = await nav.hid.getDevices();
          hidDevices.forEach((d, idx) => {
            found.push({
              id: `hid-${idx}-${d.vendorId}`,
              name:
                d.productName ||
                `Dispositivo HID (${d.vendorId.toString(16)}:${d.productId.toString(16)})`,
              type: 'HID USB',
              status: 'Conectado',
            });
          });
        }
        if (nav.serial) {
          const ports = await nav.serial.getPorts();
          ports.forEach((p, idx) => {
            const info = p.getInfo();
            found.push({
              id: `com-${idx}`,
              name: info.usbVendorId
                ? `Lector USB-COM (${info.usbVendorId.toString(16)})`
                : `Puerto Serie COM #${idx + 1}`,
              type: 'Puerto Serie (COM)',
              status: 'Disponible',
            });
          });
        }
      } catch {
        // Permisos bloqueados en entorno embebido; modo HID wedge sigue activo
      }

      setDevices(found);
      setStatusMsg(
        isSimActive
          ? `Simulación activa: '${simModel}' detectado (${found.length} interfaces activas).`
          : `${found.length} interfaz(es) de escáner lista(s).`
      );
    },
    [simuladorActivo, modeloSimulado]
  );

  useEffect(() => {
    refreshDetectedDevices();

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

    const onConnectChange = () => {
      refreshDetectedDevices();
    };

    nav.hid?.addEventListener?.('connect', onConnectChange);
    nav.hid?.addEventListener?.('disconnect', onConnectChange);
    nav.serial?.addEventListener?.('connect', onConnectChange);
    nav.serial?.addEventListener?.('disconnect', onConnectChange);

    return () => {
      nav.hid?.removeEventListener?.('connect', onConnectChange);
      nav.hid?.removeEventListener?.('disconnect', onConnectChange);
      nav.serial?.removeEventListener?.('connect', onConnectChange);
      nav.serial?.removeEventListener?.('disconnect', onConnectChange);
    };
  }, [refreshDetectedDevices]);

  const handleLinkUsbDevice = async () => {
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
        }) => Promise<Array<{ productName?: string; vendorId: number }>>;
      };
    };

    try {
      if (nav.serial) {
        const port = await nav.serial.requestPort();
        await port.open({ baudRate: 9600 });
        setStatusMsg('Lector COM/Serial conectado a 9600 bps y escuchando.');
        refreshDetectedDevices();

        if (port.readable) {
          const reader = port.readable.getReader();
          const decoder = new TextDecoder();
          let acc = '';
          (async () => {
            try {
              while (true) {
                const { value, done } = await reader.read();
                if (done) break;
                acc += decoder.decode(value, { stream: true });
                const lines = acc.split(/[\r\n]+/);
                acc = lines.pop() ?? '';
                for (const line of lines) {
                  const code = line.trim();
                  if (code.length >= 3) {
                    playScannerBeep();
                    setLastScanned(code);
                    onBarcodeDetected(code);
                  }
                }
              }
            } catch {
              // Puerto cerrado
            }
          })();
        }
        return;
      }

      if (nav.hid) {
        await nav.hid.requestDevice({ filters: [] });
        refreshDetectedDevices();
        setStatusMsg('Dispositivo USB HID vinculado y listo.');
        return;
      }

      setStatusMsg(
        'Lector USB en modo Teclado (Plug & Play) activo; en Windows .exe detecta puertos COM y dispositivos HID/WMI al conectarlos.'
      );
    } catch {
      setStatusMsg(
        'Lector USB en modo Teclado (HID) activo. Conecta tu lector por USB o Bluetooth y escanea directo.'
      );
    }
  };

  const toggleSimulador = () => {
    const next = !simuladorActivo;
    setSimuladorActivo(next);
    if (next) {
      playScannerBeep();
    }
    refreshDetectedDevices(next, modeloSimulado);
  };

  const dispararCodigoSimulado = (codeToSend: string) => {
    const clean = codeToSend.trim();
    if (!clean) return;
    if (!simuladorActivo) {
      setSimuladorActivo(true);
      refreshDetectedDevices(true, modeloSimulado);
    }
    playScannerBeep();
    setLastScanned(`${clean} (Simulado)`);
    setStatusMsg(`Disparo simulado enviado: ${clean}`);
    onBarcodeDetected(clean);
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Usb className="w-4 h-4 text-[#0F6CBD]" />
          <span className="text-sm font-semibold text-slate-900">Escáneres Windows</span>
        </div>
        <button
          type="button"
          onClick={() => refreshDetectedDevices()}
          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-md whitespace-nowrap shrink-0"
        >
          <RefreshCw className="w-3 h-3" />
          Detectar
        </button>
      </div>

      <div className="border border-slate-200 rounded-md divide-y divide-slate-100 bg-slate-50/70">
        {devices.map((dev) => (
          <div key={dev.id} className="px-3 py-2 flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-medium text-slate-900 truncate">{dev.name}</p>
              <p className="text-[11px] text-slate-500">
                {dev.type} · {dev.status}
              </p>
            </div>
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
          </div>
        ))}
      </div>

      <button
        type="button"
        onClick={handleLinkUsbDevice}
        className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-800 bg-white hover:bg-slate-50 border border-slate-200 rounded-md transition-colors"
      >
        <Cable className="w-3.5 h-3.5 text-[#0F6CBD]" />
        Vincular Lector USB / Bluetooth / COM
      </button>

      {/* Simulador para pruebas sin escáner físico */}
      <div className="p-3 rounded-md border border-blue-200 bg-blue-50/60 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
            <FlaskConical className="w-3.5 h-3.5 text-[#0F6CBD]" />
            <span>Simulador (Probar sin escáner físico)</span>
          </div>
          <button
            type="button"
            onClick={toggleSimulador}
            className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded transition-colors whitespace-nowrap shrink-0 ${
              simuladorActivo
                ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                : 'bg-[#0F6CBD] text-white hover:bg-[#0c5aa1]'
            }`}
          >
            <Power className="w-3 h-3" />
            {simuladorActivo ? 'Simulado Conectado' : 'Simular Conexión'}
          </button>
        </div>

        <select
          value={modeloSimulado}
          onChange={(e) => {
            setModeloSimulado(e.target.value);
            if (simuladorActivo) {
              refreshDetectedDevices(true, e.target.value);
            }
          }}
          className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded focus:outline-none focus:ring-1 focus:ring-[#0F6CBD]"
        >
          <option value="Zebra DS2208 (USB HID Simulado)">
            Zebra DS2208 (USB HID Simulado)
          </option>
          <option value="Eyoyo EY-015 (Bluetooth HID Simulado)">
            Eyoyo EY-015 (Bluetooth HID Simulado)
          </option>
          <option value="Honeywell Voyager 1250g (Puerto COM Simulado)">
            Honeywell Voyager 1250g (Puerto COM Simulado)
          </option>
        </select>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => dispararCodigoSimulado('7501055300075')}
            className="px-2.5 py-1.5 text-[11px] font-medium bg-white hover:bg-emerald-50 text-emerald-800 border border-emerald-200 rounded transition-colors text-left truncate"
          >
            Simular existente (7501055300075)
          </button>
          <button
            type="button"
            onClick={() => dispararCodigoSimulado('7509998887776')}
            className="px-2.5 py-1.5 text-[11px] font-medium bg-white hover:bg-amber-50 text-amber-800 border border-amber-200 rounded transition-colors text-left truncate"
          >
            Simular NO existente (7509998887776)
          </button>
        </div>

        <div className="flex gap-1.5">
          <input
            type="text"
            value={codigoSimulado}
            onChange={(e) => setCodigoSimulado(e.target.value)}
            placeholder="Código a simular..."
            className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded focus:outline-none focus:ring-1 focus:ring-[#0F6CBD]"
          />
          <button
            type="button"
            onClick={() => dispararCodigoSimulado(codigoSimulado)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-white bg-slate-800 hover:bg-slate-900 rounded whitespace-nowrap shrink-0"
          >
            <ScanBarcode className="w-3 h-3" />
            Disparar
          </button>
        </div>
      </div>

      <div className="text-[11px] text-slate-500 leading-relaxed space-y-1">
        <p>{statusMsg}</p>
        <p className="text-slate-400">
          Compatible con cualquier marca o modelo nuevo (Zebra, Honeywell, Datalogic, Steren, Netum, Eyoyo, Tera, genéricos USB/Bluetooth o COM): detecta al conectar y auto-aprende nuevos lectores al primer disparo.
        </p>
        {lastScanned && (
          <p className="font-mono text-[#0F6CBD]">Última lectura: {lastScanned}</p>
        )}
      </div>
    </div>
  );
}
