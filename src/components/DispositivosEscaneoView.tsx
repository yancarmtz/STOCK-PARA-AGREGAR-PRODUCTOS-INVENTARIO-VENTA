import { useEffect, useRef, useState } from 'react';
import { HelpTooltip } from './HelpTooltip';
import {
  AlertTriangle,
  Bluetooth,
  CheckCircle2,
  Copy,
  Power,
  RefreshCw,
  ScanBarcode,
  Settings2,
  Smartphone,
  Trash2,
  Usb,
  Wifi,
} from 'lucide-react';
import { BrowserQRCodeSvgWriter } from '@zxing/library';
import {
  DEVICE_TYPE_LABELS,
  ScannerConfig,
  ScannerDeviceInfo,
  ScannerLogEntry,
  ScannerTerminator,
} from '../types/scanner';

interface DispositivosEscaneoViewProps {
  devices: ScannerDeviceInfo[];
  logs: ScannerLogEntry[];
  config: ScannerConfig;
  statusMessage: string | null;
  onRefreshHardware: () => Promise<void> | void;
  onTestDevice: (deviceId: string) => Promise<{ ok: boolean; message: string }>;
  onToggleConnection: (deviceId: string) => Promise<void> | void;
  onUpdateConfig: (next: Partial<ScannerConfig>) => void;
  onClearLogs: () => void;
  onLinkSerialOrHid: () => Promise<void>;
}

export function DispositivosEscaneoView({
  devices,
  logs,
  config,
  statusMessage,
  onRefreshHardware,
  onTestDevice,
  onToggleConnection,
  onUpdateConfig,
  onClearLogs,
  onLinkSerialOrHid,
}: DispositivosEscaneoViewProps) {
  const [lanUrl, setLanUrl] = useState<string>(
    `${window.location.origin}/mobile-scanner`
  );
  const [localIps, setLocalIps] = useState<string[]>([]);
  const [bluetoothUrls, setBluetoothUrls] = useState<string[]>([]);
  const [localStatus, setLocalStatus] = useState<{
    text: string;
    isError: boolean;
  } | null>(null);
  const [terminator, setTerminator] = useState<ScannerTerminator>(config.terminator);
  const [duplicateWaitMs, setDuplicateWaitMs] = useState<number>(config.duplicateWaitMs);
  const [pauseTimeoutMs, setPauseTimeoutMs] = useState<number>(config.pauseTimeoutMs);
  const [wifiEnabled, setWifiEnabled] = useState<boolean>(config.wifiServerEnabled);

  const [detectingHardware, setDetectingHardware] = useState(false);
  const qrHostRef = useRef<HTMLDivElement | null>(null);

  const handleRefreshHardware = async () => {
    setDetectingHardware(true);
    setLocalStatus({
      text: 'Detectando hardware: Verificando puertos USB, lectores Bluetooth y celulares...',
      isError: false,
    });
    try {
      await onRefreshHardware();
      setTimeout(() => {
        setDetectingHardware(false);
        setLocalStatus({
          text: `Detección completada: ${devices.length} dispositivo(s) verificado(s). El lector USB/Bluetooth en modo teclado (HID) está activo y listo para capturar códigos en cualquier pantalla.`,
          isError: false,
        });
      }, 500);
    } catch {
      setDetectingHardware(false);
    }
  };

  const handleLinkSerialOrHid = async () => {
    setLocalStatus({
      text: 'Abriendo selector de puertos del sistema / navegador...',
      isError: false,
    });
    try {
      await onLinkSerialOrHid();
      setLocalStatus({
        text: 'Nota: Si tu escáner es USB o Bluetooth convencional (Zebra, Honeywell, Netum, etc.), funciona automáticamente como teclado en cualquier pantalla sin necesidad de vincular puertos.',
        isError: false,
      });
    } catch {
      setLocalStatus({
        text: 'El 99% de los escáneres funcionan directamente como teclado (HID). Solo conéctalos o vincúlalos por Bluetooth a Windows y leerán de inmediato.',
        isError: false,
      });
    }
  };

  useEffect(() => {
    setTerminator(config.terminator);
    setDuplicateWaitMs(config.duplicateWaitMs);
    setPauseTimeoutMs(config.pauseTimeoutMs);
    setWifiEnabled(config.wifiServerEnabled);
  }, [config]);

  useEffect(() => {
    let active = true;
    fetch('/api/scanner/network-info')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { ips?: string[]; bluetoothUrls?: string[]; primaryUrl?: string; originUrl?: string } | null) => {
        if (!active || !data) return;
        if (Array.isArray(data.ips)) setLocalIps(data.ips);
        if (Array.isArray(data.bluetoothUrls)) setBluetoothUrls(data.bluetoothUrls);

        const isLocal = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
        if (isLocal && data.primaryUrl) {
          setLanUrl(data.primaryUrl);
        } else {
          // Si estamos en la nube o dominio público (HTTPS), SIEMPRE usamos el origen público del navegador
          setLanUrl(`${window.location.origin}/mobile-scanner`);
        }
      })
      .catch(() => {
        setLanUrl(`${window.location.origin}/mobile-scanner`);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const container = qrHostRef.current;
    if (!container || !lanUrl) return;
    container.innerHTML = '';
    try {
      const writer = new BrowserQRCodeSvgWriter();
      const svg = writer.write(lanUrl, 168, 168);
      container.appendChild(svg);
    } catch {
      // Ignorar si falla renderizado SVG
    }
  }, [lanUrl]);

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(lanUrl);
      setLocalStatus({
        text: `Enlace Wi-Fi copiado: ${lanUrl}`,
        isError: false,
      });
    } catch {
      setLocalStatus({
        text: `Copia manualmente este enlace en el celular: ${lanUrl}`,
        isError: false,
      });
    }
  };

  const handleSaveConfig = () => {
    onUpdateConfig({
      terminator,
      duplicateWaitMs,
      pauseTimeoutMs,
      wifiServerEnabled: wifiEnabled,
    });
    setLocalStatus({
      text: 'Configuración de escáneres guardada y aplicada al instante.',
      isError: false,
    });
  };

  const formatDateTime = (iso: string | null) => {
    if (!iso) return 'Sin lecturas';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString('es-MX', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  };

  const activeMessage = localStatus?.text ?? statusMessage;

  return (
    <div className="space-y-5">
      {/* Encabezado */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold text-slate-900">DISPOSITIVOS DE ESCANEO</h1>
            <HelpTooltip
              title="Dispositivos de Escaneo"
              description="Revisa qué lectores de código de barras están conectados (USB, puerto COM, Bluetooth o celular por Wi-Fi/QR), prueba su lectura y bloquea o activa cada dispositivo."
              example="Si vas a usar tu celular como escáner, entras aquí, escaneas el código QR con la cámara del teléfono y ves al instante que aparece como conectado."
            />
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Administra escáneres USB (HID / Serial COM), lectores Bluetooth (HID / SPP) y
            teléfonos conectados por Wi-Fi o Red Bluetooth (Anclaje PAN).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleLinkSerialOrHid}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-md transition-colors"
          >
            <Usb className="w-3.5 h-3.5 text-[#0F6CBD]" />
            Vincular Puerto USB / COM / BT
          </button>
          <button
            type="button"
            onClick={handleRefreshHardware}
            disabled={detectingHardware}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0F6CBD] hover:bg-[#0c5aa1] disabled:opacity-75 rounded-md transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${detectingHardware ? 'animate-spin' : ''}`} />
            {detectingHardware ? 'Detectando...' : 'Detectar Hardware'}
          </button>
        </div>
      </div>

      {/* Tarjeta explicativa sobre ambos botones */}
      <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 text-xs text-slate-700 space-y-1.5">
        <div className="font-semibold text-slate-800 flex items-center gap-1.5">
          <AlertTriangle className="w-3.5 h-3.5 text-[#0F6CBD]" />
          ¿Para qué sirven estas funciones?
        </div>
        <ul className="list-disc list-inside space-y-1 text-slate-600 text-[11px] leading-relaxed">
          <li>
            <strong className="text-slate-800">Detectar Hardware:</strong> Escanea y actualiza la lista de escáneres físicos conectados por USB, lectores Bluetooth y teléfonos vinculados por red.
          </li>
          <li>
            <strong className="text-slate-800">Vincular Puerto USB / COM / BT:</strong> Es exclusivo para lectores industriales configurados en modo Puerto Serie (Virtual COM / RS-232 o Bluetooth SPP). <em>Nota: El 99% de los escáneres comerciales (Zebra, Honeywell, Netum, Tera, Inateck, etc.) funcionan automáticamente como teclado (HID) sin necesidad de vincular ningún puerto; solo conéctalos por USB o emparéjalos por Bluetooth en Windows y leerán de inmediato en cualquier pantalla.</em>
          </li>
        </ul>
      </div>

      {activeMessage && (
        <div
          className={`px-4 py-2.5 rounded-lg border text-xs font-medium flex items-center gap-2 ${
            localStatus?.isError
              ? 'bg-red-50 border-red-200 text-red-800'
              : 'bg-blue-50 border-blue-200 text-slate-800'
          }`}
        >
          <CheckCircle2 className="w-4 h-4 text-[#0F6CBD] shrink-0" />
          <span>{activeMessage}</span>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Panel Principal: Tabla + Configuración */}
        <div className="xl:col-span-8 space-y-5">
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">
                Dispositivos Detectados y Conectados ({devices.length})
              </h2>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-2.5 px-3 font-semibold">Tipo</th>
                    <th className="py-2.5 px-3 font-semibold">Nombre del Dispositivo</th>
                    <th className="py-2.5 px-3 font-semibold">Método</th>
                    <th className="py-2.5 px-3 font-semibold">Estado</th>
                    <th className="py-2.5 px-3 font-semibold">Último Código</th>
                    <th className="py-2.5 px-3 font-semibold">Última Lectura</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {devices.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-6 text-center text-slate-400">
                        Sin dispositivos registrados todavía. Conecta un lector USB/Bluetooth o
                        abre el enlace Wi-Fi desde un teléfono Android.
                      </td>
                    </tr>
                  ) : (
                    devices.map((dev) => (
                      <tr key={dev.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-3 whitespace-nowrap font-medium text-slate-700">
                          {DEVICE_TYPE_LABELS[dev.type]}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-semibold text-slate-900">{dev.name}</div>
                          {dev.detail && (
                            <div className="text-[11px] text-slate-500">{dev.detail}</div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap text-slate-600">
                          {dev.connectionMethod}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold ${
                              dev.status === 'Conectado'
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : dev.status === 'Esperando conexión'
                                  ? 'bg-amber-50 text-amber-700 border border-amber-200'
                                  : 'bg-red-50 text-red-700 border border-red-200'
                            }`}
                          >
                            {dev.status}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-800 whitespace-nowrap">
                          {dev.lastCode ?? '—'}
                        </td>
                        <td className="py-2.5 px-3 text-slate-500 whitespace-nowrap">
                          {formatDateTime(dev.lastScanAt)}
                        </td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={async () => {
                                const res = await onTestDevice(dev.id);
                                setLocalStatus({ text: res.message, isError: !res.ok });
                              }}
                              className="px-2.5 py-1 text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded"
                            >
                              Probar
                            </button>
                            {dev.canToggleConnection && (
                              <button
                                type="button"
                                onClick={() => onToggleConnection(dev.id)}
                                className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded ${
                                  dev.status === 'Conectado'
                                    ? 'bg-red-50 text-red-700 border border-red-200 hover:bg-red-100'
                                    : 'bg-[#0F6CBD] text-white hover:bg-[#0c5aa1]'
                                }`}
                              >
                                <Power className="w-3 h-3" />
                                {dev.status === 'Conectado' ? 'Desconectar' : 'Conectar'}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Configuración */}
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Settings2 className="w-4 h-4 text-[#0F6CBD]" />
              <h2 className="text-base font-bold text-slate-900">
                Configuración de Recepción y Tiempo de Espera
              </h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Terminador del escáner
                </label>
                <select
                  value={terminator}
                  onChange={(e) => setTerminator(e.target.value as ScannerTerminator)}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md"
                >
                  <option value="enter-or-tab">Enter o Tab (Automático)</option>
                  <option value="enter">Solo Enter</option>
                  <option value="tab">Solo Tab</option>
                  <option value="pause">Sin terminador (Pausa rápida)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Espera anti-duplicado (ms)
                </label>
                <input
                  type="number"
                  min={0}
                  max={5000}
                  value={duplicateWaitMs}
                  onChange={(e) => setDuplicateWaitMs(Number(e.target.value || 0))}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md"
                />
                <p className="text-[11px] text-slate-400 mt-1">
                  0 ms permite repetir al instante. En Ventas, al repetir un código ya en carrito pregunta una vez si deseas agregar otro igual.
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Pausa sin terminador (ms)
                </label>
                <input
                  type="number"
                  min={60}
                  max={500}
                  value={pauseTimeoutMs}
                  onChange={(e) => setPauseTimeoutMs(Number(e.target.value || 135))}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={wifiEnabled}
                  onChange={(e) => setWifiEnabled(e.target.checked)}
                />
                Habilitar recepción Wi-Fi para teléfonos Android
              </label>
              <button
                type="button"
                onClick={handleSaveConfig}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#0F6CBD] hover:bg-[#0c5aa1] rounded-md"
              >
                Guardar Configuración
              </button>
            </div>
          </div>
        </div>

        {/* Columna Derecha: QR Teléfono (Wi-Fi o Red Bluetooth) + Bluetooth Clásico + Instrucciones */}
        <div className="xl:col-span-4 space-y-5">
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
            <div className="flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-[#0F6CBD]" />
              <h2 className="text-base font-bold text-slate-900">
                Conectar Celular como Escáner
              </h2>
            </div>
            <p className="text-xs text-slate-500">
              Escanea este código QR con la cámara de tu celular para abrir directamente el escáner de códigos de barras y fotos:
            </p>
            <div className="flex justify-center py-2">
              <div
                ref={qrHostRef}
                className="p-2.5 bg-white border border-slate-200 rounded-lg inline-flex items-center justify-center shadow-sm"
              />
            </div>

            <div className="flex items-center justify-center gap-2">
              <span className="text-[11px] font-mono text-slate-500 bg-slate-50 border border-slate-200 px-3 py-1 rounded max-w-full truncate">
                {lanUrl}
              </span>
              <button
                type="button"
                onClick={handleCopyUrl}
                title="Copiar enlace"
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded text-slate-700 shrink-0"
              >
                <Copy className="w-3 h-3" />
                Copiar
              </button>
            </div>

            <div className="p-3 bg-slate-50 border border-slate-200 rounded-md space-y-1">
              <div className="text-[11px] font-bold text-slate-800 flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                Seguridad contra dispositivos no autorizados:
              </div>
              <p className="text-[11px] text-slate-600 leading-relaxed">
                Solo tu teléfono con la App Companion de StockPro puede vincularse (protegido por token de emparejamiento). Cualquier intento de conexión no autorizada por Bluetooth o red es bloqueado automáticamente.
              </p>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-2.5 text-xs text-slate-600">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <Bluetooth className="w-4 h-4 text-[#0F6CBD]" />
              Fotos por Bluetooth (2 Opciones)
            </h2>
            <p>
              <strong className="text-slate-900">Opción 1 — Red por Bluetooth (Automática):</strong>{' '}
              Activa <em>Anclaje Bluetooth</em> en tu celular y conéctate desde Bluetooth en
              Windows. Abre el enlace QR de arriba: la foto tomada se guarda en tu celular y se
              agrega sola al producto sin usar router Wi-Fi.
            </p>
            <p>
              <strong className="text-slate-900">Opción 2 — Bluetooth Clásico (Envío de archivo):</strong>{' '}
              Envía la foto desde tu galería por Bluetooth a la PC. En la app de escritorio Windows
              (.exe) el botón <strong>Recibir por Bluetooth</strong> vigila tu carpeta y la
              agrega sola; en esta versión web selecciona la imagen con{' '}
              <strong>Importar de Bluetooth</strong> dentro de Productos e inventario.
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-2.5 text-xs text-slate-600">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <Smartphone className="w-4 h-4 text-[#0F6CBD]" />
              ¿Cómo instalar la App en tu Android?
            </h2>
            <ol className="list-decimal list-inside space-y-1 text-slate-700">
              <li>En StockPro Windows, ve a la sección <strong>Dispositivos de escaneo</strong>.</li>
              <li>Abre la cámara de tu celular y escanea el código QR que aparece en pantalla (conectados a la misma Wi-Fi o Red Bluetooth).</li>
              <li>Se abrirá la página del escáner en el navegador de tu celular (Chrome).</li>
              <li>Toca el menú de Chrome (los 3 puntos arriba a la derecha) y selecciona <strong>"Agregar a la pantalla principal"</strong> o <strong>"Instalar aplicación"</strong>.</li>
              <li>¡Listo! Se creará un acceso directo en tu celular con icono propio que funcionará como app independiente con conexión segura automática.</li>
            </ol>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-2.5 text-xs text-slate-600">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <ScanBarcode className="w-4 h-4 text-[#0F6CBD]" />
              Instrucciones Sencillas de Conexión
            </h2>
            <p>
              <strong className="text-slate-900">1. Escáner USB:</strong> Conéctalo al puerto
              USB. En modo teclado HID funciona en cualquier pantalla sin hacer clic en el
              buscador; en modo COM usa "Vincular Puerto".
            </p>
            <p>
              <strong className="text-slate-900">2. Escáner Bluetooth:</strong> Empareja el
              lector en Windows → Bluetooth. Si emula teclado (HID) se captura al instante; si
              crea puerto Virtual COM (SPP) selecciónalo para conectarlo.
            </p>
            <p>
              <strong className="text-slate-900">3. Celular (Wi-Fi o Red Bluetooth):</strong>{' '}
              Conéctalo por Wi-Fi o Anclaje Bluetooth con la computadora, abre el enlace o escanea
              el QR y usa la cámara trasera. Soporta varios celulares a la vez.
            </p>
          </div>
        </div>
      </div>

      {/* Registro de Errores y Eventos */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600" />
            <h2 className="text-base font-bold text-slate-900">
              Registro de Errores y Eventos de Escaneo
            </h2>
          </div>
          <button
            type="button"
            onClick={onClearLogs}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Limpiar registro
          </button>
        </div>

        <div className="overflow-x-auto border border-slate-200 rounded-lg max-h-60">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="py-2 px-3 font-semibold">Fecha y Hora</th>
                <th className="py-2 px-3 font-semibold">Nivel</th>
                <th className="py-2 px-3 font-semibold">Dispositivo</th>
                <th className="py-2 px-3 font-semibold">Origen</th>
                <th className="py-2 px-3 font-semibold">Mensaje</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {logs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-4 text-center text-slate-400">
                    Sin errores ni incidencias registradas.
                  </td>
                </tr>
              ) : (
                logs.map((entry) => (
                  <tr key={entry.id}>
                    <td className="py-2 px-3 text-slate-500 whitespace-nowrap">
                      {formatDateTime(entry.timestamp)}
                    </td>
                    <td className="py-2 px-3 whitespace-nowrap">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[11px] font-semibold ${
                          entry.level === 'Error'
                            ? 'bg-red-50 text-red-700'
                            : entry.level === 'Advertencia'
                              ? 'bg-amber-50 text-amber-700'
                              : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {entry.level}
                      </span>
                    </td>
                    <td className="py-2 px-3 font-medium text-slate-800 whitespace-nowrap">
                      {entry.device}
                    </td>
                    <td className="py-2 px-3 text-slate-600 whitespace-nowrap">
                      {entry.origin}
                    </td>
                    <td className="py-2 px-3 text-slate-700">{entry.message}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
