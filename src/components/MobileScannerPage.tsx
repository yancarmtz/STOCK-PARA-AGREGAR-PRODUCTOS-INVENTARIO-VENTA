import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Download,
  Flashlight,
  ImagePlus,
  Smartphone,
  Send,
  Wifi,
  WifiOff,
  AlertCircle,
} from 'lucide-react';
import { BrowserMultiFormatReader } from '@zxing/browser';
import { BarcodeFormat, DecodeHintType } from '@zxing/library';
import { playScannerBeep } from '../utils/barcode';

interface AckResponse {
  accepted: boolean;
  blocked?: boolean;
  found?: boolean;
  codigo?: string;
  nombre?: string;
  precioVenta?: number;
  stockActual?: number;
  message: string;
}

function getOrCreateDeviceId(): string {
  const key = 'stockpro_mobile_device_id';
  const existing = localStorage.getItem(key);
  if (existing) return existing;
  const generated = `ANDROID-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
  localStorage.setItem(key, generated);
  return generated;
}

export function MobileScannerPage() {
  const [deviceId] = useState<string>(() => getOrCreateDeviceId());
  const [deviceName, setDeviceName] = useState<string>(
    () => localStorage.getItem('stockpro_mobile_device_name') || `Teléfono ${deviceId.slice(-4)}`
  );
  const [connected, setConnected] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [manualCode, setManualCode] = useState('');
  const [feedback, setFeedback] = useState<{
    type: 'found' | 'new' | 'err';
    text: string;
  } | null>(null);
  const [savedPhoto, setSavedPhoto] = useState<{
    dataUrl: string;
    fileName: string;
  } | null>(null);
  const [sendingPhoto, setSendingPhoto] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const productPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const readerControlsRef = useRef<{ stop: () => void } | null>(null);
  const lastCodeSentRef = useRef<{ code: string; at: number }>({ code: '', at: 0 });
  const deviceNameRef = useRef(deviceName);
  deviceNameRef.current = deviceName;

  const notifyUser = useCallback((type: 'found' | 'new' | 'err', text: string) => {
    setFeedback({ type, text });
    if (navigator.vibrate) {
      navigator.vibrate(type === 'err' ? [120, 60, 120] : 80);
    }
    playScannerBeep();
  }, []);

  const registerPhone = useCallback(async () => {
    try {
      const res = await fetch('/api/scanner/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deviceId,
          deviceName: deviceNameRef.current.trim() || `Teléfono ${deviceId.slice(-4)}`,
        }),
      });
      if (res.status === 403) {
        setBlocked(true);
        setConnected(false);
        return;
      }
      if (res.ok) {
        setBlocked(false);
        setConnected(true);
      }
    } catch {
      setConnected(false);
    }
  }, [deviceId]);

  useEffect(() => {
    registerPhone();
    const evtSource = new EventSource('/api/scanner/events');

    evtSource.addEventListener('ping', (e) => {
      try {
        const data = JSON.parse((e as MessageEvent).data) as {
          deviceId?: string;
          message?: string;
        };
        if (!data.deviceId || data.deviceId === deviceId) {
          notifyUser('found', data.message || 'Ping de prueba recibido desde PC.');
        }
      } catch {
        // Ignorar
      }
    });

    evtSource.addEventListener('disconnect', (e) => {
      try {
        const data = JSON.parse((e as MessageEvent).data) as { deviceId?: string };
        if (data.deviceId === deviceId) {
          setBlocked(true);
          setConnected(false);
          notifyUser('err', 'Este teléfono fue desconectado desde la consola.');
        }
      } catch {
        // Ignorar
      }
    });

    const hb = window.setInterval(registerPhone, 15000);
    return () => {
      window.clearInterval(hb);
      evtSource.close();
    };
  }, [deviceId, registerPhone, notifyUser]);

  const sendCodeToPc = useCallback(
    async (rawCode: string, format: string) => {
      const clean = rawCode.trim();
      if (!clean) return;

      const now = Date.now();
      if (
        lastCodeSentRef.current.code === clean &&
        now - lastCodeSentRef.current.at < 850
      ) {
        return;
      }
      lastCodeSentRef.current = { code: clean, at: now };

      try {
        const res = await fetch('/api/scanner/push', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            deviceId,
            deviceName: deviceNameRef.current.trim() || `Teléfono ${deviceId.slice(-4)}`,
            code: clean,
            format,
          }),
        });
        const data = (await res.json()) as AckResponse;
        if (res.status === 403 || data.blocked) {
          setBlocked(true);
          setConnected(false);
          notifyUser('err', data.message || 'Dispositivo desconectado desde la PC.');
          return;
        }
        setBlocked(false);
        setConnected(true);
        if (data.found) {
          notifyUser(
            'found',
            `${data.codigo} — ${data.nombre} ($${Number(data.precioVenta || 0).toFixed(2)} MXN)`
          );
        } else {
          notifyUser('new', data.message || `Código ${clean} enviado al inventario.`);
        }
      } catch {
        notifyUser('err', 'No se pudo conectar con la computadora por Wi-Fi o Red Bluetooth.');
      }
    },
    [deviceId, notifyUser]
  );

  const buildHints = () => {
    const hints = new Map();
    hints.set(DecodeHintType.POSSIBLE_FORMATS, [
      BarcodeFormat.EAN_13,
      BarcodeFormat.EAN_8,
      BarcodeFormat.UPC_A,
      BarcodeFormat.UPC_E,
      BarcodeFormat.CODE_128,
      BarcodeFormat.CODE_39,
      BarcodeFormat.QR_CODE,
    ]);
    hints.set(DecodeHintType.TRY_HARDER, true);
    return hints;
  };

  const startCamera = async () => {
    if (!navigator.mediaDevices?.getUserMedia || !videoRef.current) {
      notifyUser(
        'err',
        'El navegador requiere HTTPS o captura por foto para usar la cámara trasera.'
      );
      return;
    }

    try {
      readerControlsRef.current?.stop();
      streamRef.current?.getTracks().forEach((t) => t.stop());

      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });

      streamRef.current = stream;
      videoRef.current.srcObject = stream;
      await videoRef.current.play();
      setCameraActive(true);

      const track = stream.getVideoTracks()[0];
      const caps = track?.getCapabilities ? (track.getCapabilities() as { torch?: boolean }) : {};
      setTorchSupported(Boolean(caps.torch));

      const reader = new BrowserMultiFormatReader(buildHints());
      const controls = await reader.decodeFromVideoElement(
        videoRef.current,
        (result) => {
          if (result) {
            sendCodeToPc(result.getText(), String(result.getBarcodeFormat()));
          }
        }
      );
      readerControlsRef.current = controls;
    } catch (err) {
      notifyUser(
        'err',
        `No se pudo abrir la cámara trasera: ${err instanceof Error ? err.message : 'Permiso denegado'}`
      );
    }
  };

  useEffect(() => {
    return () => {
      readerControlsRef.current?.stop();
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as unknown as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      // Linterna no soportada en este navegador/dispositivo
    }
  };

  const compressSourceToJpeg = (
    source: CanvasImageSource,
    srcW: number,
    srcH: number
  ): string => {
    const maxDim = 900;
    const scale = Math.min(1, maxDim / Math.max(srcW || 1, srcH || 1));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round((srcW || 640) * scale));
    canvas.height = Math.max(1, Math.round((srcH || 480) * scale));
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    }
    return canvas.toDataURL('image/jpeg', 0.82);
  };

  const savePhotoToPhoneAndSendToPc = useCallback(
    async (dataUrl: string) => {
      const codePart = (lastCodeSentRef.current.code || 'producto').replace(/[^a-zA-Z0-9_-]/g, '');
      const fileName = `StockPro_${codePart || 'producto'}_${Date.now()}.jpg`;

      setSavedPhoto({ dataUrl, fileName });

      // Guardar copia visible en almacenamiento del celular (carpeta Descargas)
      try {
        const link = document.createElement('a');
        link.href = dataUrl;
        link.download = fileName;
        document.body.appendChild(link);
        link.click();
        link.remove();
      } catch {
        // El usuario aún puede tocar "Descargar copia" manualmente
      }

      setSendingPhoto(true);
      try {
        const res = await fetch('/api/scanner/push-photo', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            deviceId,
            deviceName: deviceNameRef.current.trim() || `Teléfono ${deviceId.slice(-4)}`,
            barcode: lastCodeSentRef.current.code || '',
            fileName,
            imageDataUrl: dataUrl,
          }),
        });
        const data = (await res.json()) as {
          accepted: boolean;
          blocked?: boolean;
          message?: string;
        };
        if (res.status === 403 || data.blocked) {
          setBlocked(true);
          setConnected(false);
          notifyUser('err', data.message || 'Dispositivo desconectado desde la PC.');
          return;
        }
        if (data.accepted) {
          setBlocked(false);
          setConnected(true);
          notifyUser('found', 'Foto guardada en celular y agregada automáticamente en la PC.');
        } else {
          notifyUser('err', data.message || 'No se pudo enviar la fotografía a la PC.');
        }
      } catch {
        notifyUser('err', 'Error al enviar la fotografía por Wi-Fi o Red Bluetooth.');
      } finally {
        setSendingPhoto(false);
      }
    },
    [deviceId, notifyUser]
  );

  const handleTakeProductPhoto = () => {
    if (cameraActive && videoRef.current && videoRef.current.readyState >= 2) {
      const dataUrl = compressSourceToJpeg(
        videoRef.current,
        videoRef.current.videoWidth,
        videoRef.current.videoHeight
      );
      void savePhotoToPhoneAndSendToPc(dataUrl);
      return;
    }
    productPhotoInputRef.current?.click();
  };

  const handleProductPhotoFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const objUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const dataUrl = compressSourceToJpeg(img, img.naturalWidth, img.naturalHeight);
      URL.revokeObjectURL(objUrl);
      void savePhotoToPhoneAndSendToPc(dataUrl);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objUrl);
      notifyUser('err', 'No se pudo procesar la imagen seleccionada.');
    };
    img.src = objUrl;
    e.target.value = '';
  };

  const handlePhotoCapture = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const url = URL.createObjectURL(file);
      const reader = new BrowserMultiFormatReader(buildHints());
      const result = await reader.decodeFromImageUrl(url);
      URL.revokeObjectURL(url);
      if (result) {
        await sendCodeToPc(result.getText(), String(result.getBarcodeFormat()));
      }
    } catch {
      notifyUser('err', 'No se detectó ningún código válido en la foto.');
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      <header className="px-4 py-3 bg-slate-900 border-b border-slate-800 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <Smartphone className="w-5 h-5 text-sky-400 shrink-0" />
          <div className="min-w-0">
            <h1 className="text-sm font-bold truncate">Escáner Móvil (Wi-Fi / Red Bluetooth) — StockPro</h1>
            <p className="text-[11px] text-slate-400 font-mono">ID: {deviceId}</p>
          </div>
        </div>
        <span
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold shrink-0 ${
            blocked
              ? 'bg-red-950 text-red-200 border border-red-800'
              : connected
                ? 'bg-emerald-950 text-emerald-200 border border-emerald-800'
                : 'bg-slate-800 text-slate-300'
          }`}
        >
          {connected && !blocked ? (
            <Wifi className="w-3.5 h-3.5" />
          ) : (
            <WifiOff className="w-3.5 h-3.5" />
          )}
          {blocked ? 'Desconectado' : connected ? 'Conectado' : 'Conectando...'}
        </span>
      </header>

      <main className="p-4 max-w-lg w-full mx-auto space-y-4">
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-3 space-y-2">
          <label className="text-xs text-slate-400 block">
            Nombre identificador de este teléfono
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              value={deviceName}
              onChange={(e) => setDeviceName(e.target.value)}
              className="flex-1 px-3 py-2 text-sm bg-slate-950 border border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500"
            />
            <button
              type="button"
              onClick={() => {
                localStorage.setItem('stockpro_mobile_device_name', deviceName.trim());
                registerPhone();
                notifyUser('found', `Nombre guardado: ${deviceName.trim()}`);
              }}
              className="px-3.5 py-2 text-xs font-semibold bg-slate-800 hover:bg-slate-700 rounded-lg"
            >
              Guardar
            </button>
          </div>
        </div>

        <div className="relative rounded-xl overflow-hidden bg-black border-2 border-slate-800 aspect-[4/3]">
          <video ref={videoRef} playsInline muted className="w-full h-full object-cover" />
          <div className="pointer-events-none absolute inset-[16%_10%] border-2 border-sky-400/80 rounded-lg">
            <div className="absolute left-3 right-3 top-1/2 h-0.5 bg-red-500 shadow-[0_0_8px_#ef4444]" />
          </div>
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={startCamera}
            className="flex-1 inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-sm font-bold text-white"
          >
            <Camera className="w-4 h-4" />
            {cameraActive ? 'Cámara Trasera Activa' : 'Activar Cámara Trasera'}
          </button>
          {torchSupported && (
            <button
              type="button"
              onClick={toggleTorch}
              className="px-4 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-sm font-semibold inline-flex items-center gap-1.5"
            >
              <Flashlight className="w-4 h-4" />
              {torchOn ? 'Apagar' : 'Luz'}
            </button>
          )}
        </div>

        <label className="block bg-slate-900 border border-slate-800 rounded-xl p-3 text-xs text-slate-300 space-y-2 cursor-pointer">
          <span className="font-semibold block">
            Escanear código desde foto (alternativa si el navegador bloquea video sin HTTPS):
          </span>
          <input
            type="file"
            accept="image/*"
            capture="environment"
            onChange={handlePhotoCapture}
            className="block w-full text-xs text-slate-400"
          />
        </label>

        {/* Foto de producto: guardar en celular + enviar automática a PC */}
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-3 space-y-3">
          <div className="text-xs text-slate-300">
            <span className="font-semibold text-white block">
              Foto del producto (guardar en celular y enviar a PC)
            </span>
            <span className="text-[11px] text-slate-400 block mt-0.5">
              Toma la foto: se guarda una copia visible en Descargas del celular y se agrega sola al registro en StockPro.
            </span>
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={handleTakeProductPhoto}
              disabled={sendingPhoto}
              className="flex-1 inline-flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg bg-[#0F6CBD] hover:bg-[#0c5aa1] disabled:opacity-60 text-xs font-bold text-white"
            >
              <ImagePlus className="w-4 h-4" />
              {sendingPhoto ? 'Enviando foto...' : 'Tomar Foto del Producto'}
            </button>
            <button
              type="button"
              onClick={() => productPhotoInputRef.current?.click()}
              disabled={sendingPhoto}
              className="px-3 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200"
            >
              Cámara / Galería
            </button>
          </div>

          <input
            ref={productPhotoInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={handleProductPhotoFile}
            className="hidden"
          />

          {savedPhoto && (
            <div className="rounded-lg bg-slate-950 border border-slate-800 p-2.5 space-y-2">
              <img
                src={savedPhoto.dataUrl}
                alt={savedPhoto.fileName}
                className="w-full max-h-48 object-contain rounded"
              />
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="text-slate-400 truncate font-mono">{savedPhoto.fileName}</span>
                <a
                  href={savedPhoto.dataUrl}
                  download={savedPhoto.fileName}
                  className="inline-flex items-center gap-1 text-sky-400 font-semibold hover:underline shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  Descargar copia
                </a>
              </div>
            </div>
          )}
        </div>

        {feedback && (
          <div
            className={`p-3 rounded-xl border text-sm font-semibold flex items-center gap-2 ${
              feedback.type === 'err'
                ? 'bg-red-950/90 border-red-700 text-red-100'
                : feedback.type === 'new'
                  ? 'bg-amber-950/90 border-amber-700 text-amber-100'
                  : 'bg-emerald-950/90 border-emerald-700 text-emerald-100'
            }`}
          >
            {feedback.type === 'err' ? (
              <AlertCircle className="w-4 h-4 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            const val = manualCode;
            setManualCode('');
            sendCodeToPc(val, 'MANUAL');
          }}
          className="bg-slate-900 border border-slate-800 rounded-xl p-3 space-y-2"
        >
          <label className="text-xs text-slate-400 block">
            Envío manual directo (conserva ceros iniciales)
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value)}
              placeholder="Ej. 007501055300075"
              className="flex-1 px-3 py-2 text-sm font-mono bg-slate-950 border border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500"
            />
            <button
              type="submit"
              className="px-4 py-2 bg-[#0F6CBD] hover:bg-[#0c5aa1] rounded-lg text-sm font-bold inline-flex items-center gap-1.5"
            >
              <Send className="w-4 h-4" />
              Enviar
            </button>
          </div>
        </form>

        <p className="text-[11px] text-slate-400 leading-relaxed">
          Compatible por Wi-Fi local y por Red Bluetooth (Anclaje Bluetooth). Cada código o
          fotografía se envía al instante al inventario o punto de venta de StockPro.
        </p>
      </main>
    </div>
  );
}
