import { useCallback, useEffect, useState } from 'react';
import { Usb, RefreshCw, CheckCircle2, Cable } from 'lucide-react';
import { playScannerBeep } from '../utils/barcode';
import { normalizeBarcodePreserveZeros } from '../services/universalScannerHub';

interface DetectedDevice {
  id: string;
  name: string;
  type: 'HID USB' | 'Puerto Serie (COM)' | 'Bluetooth HID / SPP';
  status: string;
}

interface WindowsScannerDetectorProps {
  onBarcodeDetected: (code: string) => void;
  listenGlobalHid?: boolean;
}

export function WindowsScannerDetector({
  onBarcodeDetected,
}: WindowsScannerDetectorProps) {
  const [devices, setDevices] = useState<DetectedDevice[]>([
    {
      id: 'hid-wedge',
      name: 'Receptor HID Automático (Lector USB / Bluetooth)',
      type: 'HID USB',
      status: 'Escuchando ráfagas rápidas + Enter/Tab/Sin sufijo',
    },
  ]);
  const [statusMsg, setStatusMsg] = useState<string>(
    'Escáner Plug & Play listo. Al conectar un lector físico USB/Bluetooth se detecta automáticamente.'
  );
  const [lastScanned, setLastScanned] = useState<string | null>(null);

  const refreshDetectedDevices = useCallback(async () => {
    const found: DetectedDevice[] = [
      {
        id: 'hid-wedge',
        name: 'Receptor HID Automático (Lector USB / Bluetooth)',
        type: 'HID USB',
        status: 'Activo al conectar cualquier lector',
      },
    ];

    const nav = navigator as Navigator & {
      hid?: {
        getDevices: () => Promise<
          Array<{ productName?: string; vendorId: number; productId: number }>
        >;
      };
      serial?: {
        getPorts: () => Promise<
          Array<{
            getInfo: () => { usbVendorId?: number; usbProductId?: number };
          }>
        >;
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
              ? `Lector USB-COM / Bluetooth SPP (${info.usbVendorId.toString(16)})`
              : `Puerto Serie COM #${idx + 1}`,
            type: 'Puerto Serie (COM)',
            status: 'Disponible',
          });
        });
      }
    } catch {
      // Permisos limitados en contexto embebido
    }

    setDevices(found);
    setStatusMsg(`${found.length} interfaz(es) de hardware detectada(s).`);
  }, []);

  useEffect(() => {
    refreshDetectedDevices();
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
        setStatusMsg('Lector COM / Bluetooth SPP conectado a 9600 bps y escuchando.');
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
                const lines = acc.split(/[\r\n\t]+/);
                acc = lines.pop() ?? '';
                for (const line of lines) {
                  const code = normalizeBarcodePreserveZeros(line);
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
        setStatusMsg('Dispositivo USB / Bluetooth HID vinculado y listo.');
        return;
      }

      setStatusMsg(
        'Lector en modo Teclado HID (Plug & Play) activo; en Windows .exe detecta además puertos COM, Bluetooth SPP y Raw Input WMI.'
      );
    } catch {
      setStatusMsg(
        'Lector USB / Bluetooth en modo HID activo. Conecta tu lector y dispara cualquier código.'
      );
    }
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

      <div className="text-[11px] text-slate-500 leading-relaxed space-y-1">
        <p>{statusMsg}</p>
        <p className="text-slate-400">
          Para ver el panel completo de dispositivos USB, Bluetooth y Android Wi-Fi, abre
          &quot;Dispositivos de Escaneo&quot; en el menú lateral.
        </p>
        {lastScanned && (
          <p className="font-mono text-[#0F6CBD]">Última lectura: {lastScanned}</p>
        )}
      </div>
    </div>
  );
}
