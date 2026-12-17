import { useCallback, useEffect, useState } from 'react';
import { Usb, RefreshCw, CheckCircle2, Cable, AlertCircle } from 'lucide-react';
import { playScannerBeep } from '../utils/barcode';
import { normalizeBarcodePreserveZeros } from '../services/universalScannerHub';
import {
  evaluateScannerDetection,
  RemoteMobileDeviceLike,
  WebBluetoothDeviceLike,
  WebHidDeviceLike,
  WebSerialPortLike,
  WebUsbDeviceLike,
} from '../services/scannerDetection';
import { ScannerDeviceInfo } from '../types/scanner';

interface DetectedDevice {
  id: string;
  name: string;
  type: string;
  status: string;
  isPassive?: boolean;
}

interface WindowsScannerDetectorProps {
  onBarcodeDetected: (code: string) => void;
  listenGlobalHid?: boolean;
  hubDevices?: ScannerDeviceInfo[];
}

export function WindowsScannerDetector({
  onBarcodeDetected,
  hubDevices = [],
}: WindowsScannerDetectorProps) {
  const [devices, setDevices] = useState<DetectedDevice[]>([
    {
      id: 'hid-wedge',
      name: 'Receptor HID Automático (Lector USB / Bluetooth)',
      type: 'HID Plug & Play',
      status: 'Escuchando ráfagas rápidas + Enter/Tab/Sin sufijo',
      isPassive: true,
    },
  ]);
  const [noScannerModalOpen, setNoScannerModalOpen] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string>(
    'Escáner Plug & Play listo. Conecta un lector físico USB/Bluetooth/COM o abre el QR en tu celular.'
  );
  const [lastScanned, setLastScanned] = useState<string | null>(null);

  const refreshDetectedDevices = useCallback(
    async (showAlertIfNone = false) => {
      const nav = navigator as Navigator & {
        hid?: {
          getDevices: () => Promise<WebHidDeviceLike[]>;
        };
        usb?: {
          getDevices: () => Promise<WebUsbDeviceLike[]>;
        };
        serial?: {
          getPorts: () => Promise<
            Array<{
              getInfo: () => WebSerialPortLike;
            }>
          >;
        };
        bluetooth?: {
          getDevices?: () => Promise<WebBluetoothDeviceLike[]>;
        };
      };

      let webHidDevices: WebHidDeviceLike[] = [];
      try {
        if (nav.hid?.getDevices) {
          webHidDevices = await nav.hid.getDevices();
        }
      } catch {
        // Permisos limitados o API restringida en iframe
      }

      let webUsbDevices: WebUsbDeviceLike[] = [];
      try {
        if (nav.usb?.getDevices) {
          webUsbDevices = await nav.usb.getDevices();
        }
      } catch {
        // Permisos limitados
      }

      let webSerialPorts: WebSerialPortLike[] = [];
      try {
        if (nav.serial?.getPorts) {
          const ports = await nav.serial.getPorts();
          webSerialPorts = ports.map((p) => {
            try {
              return p.getInfo();
            } catch {
              return {};
            }
          });
        }
      } catch {
        // Permisos limitados
      }

      let webBluetoothDevices: WebBluetoothDeviceLike[] = [];
      try {
        if (nav.bluetooth?.getDevices) {
          webBluetoothDevices = await nav.bluetooth.getDevices();
        }
      } catch {
        // Permisos limitados
      }

      let remoteMobileDevices: RemoteMobileDeviceLike[] = [];
      try {
        const resp = await fetch(`/api/scanner/devices?t=${Date.now()}`, {
          cache: 'no-store',
        });
        if (resp.ok) {
          const data = (await resp.json()) as {
            devices?: RemoteMobileDeviceLike[];
          };
          if (Array.isArray(data.devices)) {
            remoteMobileDevices = data.devices;
          }
        }
      } catch {
        // Sin servidor remoto disponible
      }

      const evaluation = evaluateScannerDetection({
        hubDevices,
        webHidDevices,
        webUsbDevices,
        webSerialPorts,
        webBluetoothDevices,
        remoteMobileDevices,
      });

      const found: DetectedDevice[] = evaluation.activeScanners.map((item) => ({
        id: item.id,
        name: item.name,
        type: item.typeLabel,
        status: item.status,
      }));

      found.push({
        id: 'hid-wedge',
        name: 'Receptor HID Automático (Lector USB / Bluetooth)',
        type: 'HID Plug & Play',
        status: evaluation.hasConnectedScanner
          ? 'En escucha continua junto a tus escáneres activos'
          : 'Listo al conectar cualquier lector físico o celular QR',
        isPassive: true,
      });

      setDevices(found);

      if (evaluation.hasConnectedScanner) {
        setNoScannerModalOpen(false);
        setStatusMsg(evaluation.statusMessage);
      } else {
        if (showAlertIfNone) {
          setNoScannerModalOpen(true);
          setStatusMsg('NO SE ENCONTRÓ ESCÁNER CONECTADO');
        } else {
          setNoScannerModalOpen(false);
          setStatusMsg(
            'Sin escáneres activos reportados aún. Conecta un lector USB/Bluetooth/COM o abre el QR en tu celular.'
          );
        }
      }
    },
    [hubDevices]
  );

  // Refresco silencioso al entrar a Ventas o cuando cambia la lista de dispositivos conectados
  useEffect(() => {
    void refreshDetectedDevices(false);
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
      usb?: {
        requestDevice: (opts: {
          filters: unknown[];
        }) => Promise<{ productName?: string; vendorId: number }>;
      };
      bluetooth?: {
        requestDevice: (opts: { acceptAllDevices: boolean }) => Promise<{ name?: string }>;
      };
    };

    try {
      if (nav.serial) {
        const port = await nav.serial.requestPort();
        await port.open({ baudRate: 9600 });
        setStatusMsg('Lector COM / Bluetooth SPP conectado a 9600 bps y escuchando.');
        await refreshDetectedDevices(false);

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
        await refreshDetectedDevices(false);
        setStatusMsg('Dispositivo USB / Bluetooth HID vinculado y listo.');
        return;
      }

      if (nav.usb) {
        await nav.usb.requestDevice({ filters: [] });
        await refreshDetectedDevices(false);
        setStatusMsg('Dispositivo USB físico vinculado y listo.');
        return;
      }

      if (nav.bluetooth) {
        await nav.bluetooth.requestDevice({ acceptAllDevices: true });
        await refreshDetectedDevices(false);
        setStatusMsg('Dispositivo Bluetooth vinculado y listo.');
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
          onClick={() => void refreshDetectedDevices(true)}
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
            <CheckCircle2
              className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                dev.isPassive ? 'text-slate-400' : 'text-emerald-600'
              }`}
            />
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

      {noScannerModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5 max-w-sm w-full space-y-4 shadow-xl">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-red-100 flex items-center justify-center text-red-700 shrink-0">
                <AlertCircle className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900">Aviso de Escáner</h3>
                <p className="text-xs text-red-700 uppercase tracking-wide font-bold mt-0.5">
                  NO SE ENCONTRÓ ESCÁNER CONECTADO
                </p>
              </div>
            </div>
            <p className="text-xs text-slate-600">
              No se detectó ningún escáner físico (USB, Bluetooth o puerto COM) ni celular QR conectado actualmente en el equipo.
            </p>
            <button
              type="button"
              onClick={() => setNoScannerModalOpen(false)}
              className="w-full py-2.5 px-4 text-xs font-bold text-white bg-[#0F6CBD] hover:bg-[#0c5aa1] rounded-md transition-colors"
            >
              Aceptar
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
