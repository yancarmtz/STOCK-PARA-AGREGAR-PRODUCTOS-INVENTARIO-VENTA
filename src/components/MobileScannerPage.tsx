import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Barcode,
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
  AlertTriangle,
  X,
} from 'lucide-react';
import { BrowserMultiFormatReader } from '@zxing/browser';
import { BarcodeFormat, DecodeHintType } from '@zxing/library';
import { playCameraShutterSound, playScannerBeep, unlockAudioContext } from '../utils/barcode';
import { createCameraConsensusFilter } from '../utils/barcodeMatch';
import { StockAlertPayload } from '../utils/stockAlerts';

const CLIENT_SCANNER_UI_VERSION = '2026-12-16-inapp-cam-v2';

interface AckResponse {
  accepted: boolean;
  blocked?: boolean;
  found?: boolean;
  hasPhoto?: boolean;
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
  const [posScanOnly] = useState<boolean>(() => {
    try {
      return new URLSearchParams(window.location.search).get('mode') === 'pos';
    } catch {
      return false;
    }
  });
  const [photoOnlyUrlMode] = useState<boolean>(() => {
    try {
      return new URLSearchParams(window.location.search).get('mode') === 'photo';
    } catch {
      return false;
    }
  });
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
  const [activeProduct, setActiveProduct] = useState<{
    code: string;
    nombre?: string;
    found: boolean;
    hasPhoto: boolean;
  } | null>(null);
  const [pendingPhotoConfirm, setPendingPhotoConfirm] = useState<{
    dataUrl: string;
    productName?: string;
    targetLabel?: string;
    isUpdate: boolean;
  } | null>(null);
  const [photoRequestBanner, setPhotoRequestBanner] = useState<{
    barcode: string;
    nombre?: string;
    hasPhoto: boolean;
  } | null>(null);
  const [photoCamOpen, setPhotoCamOpen] = useState(false);
  const [photoCamReady, setPhotoCamReady] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const photoVideoRef = useRef<HTMLVideoElement | null>(null);
  const photoStreamRef = useRef<MediaStream | null>(null);
  const resumeScannerCamRef = useRef(false);
  const cameraPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const galleryPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const readerControlsRef = useRef<{ stop: () => void } | null>(null);
  const lastCodeSentRef = useRef<{ code: string; at: number }>({ code: '', at: 0 });
  const sessionScannedCodesRef = useRef<Set<string>>(new Set());
  const savedPhotoRef = useRef<{ dataUrl: string; fileName: string } | null>(null);
  savedPhotoRef.current = savedPhoto;
  const currentProductRef = useRef<{
    code: string;
    nombre?: string;
    found: boolean;
    hasPhoto: boolean;
  } | null>(null);
  const deviceNameRef = useRef(deviceName);
  deviceNameRef.current = deviceName;
  const serverBuildIdRef = useRef<string | null>(null);
  const desktopPhotoCtxRef = useRef<{
    canAcceptPhoto: boolean;
    targetType?: string;
    hasPhoto: boolean;
    targetLabel?: string;
    productName?: string;
    barcode?: string;
  } | null>(null);
  const [desktopPhotoCtx, setDesktopPhotoCtx] = useState<{
    canAcceptPhoto: boolean;
    targetType?: string;
    hasPhoto: boolean;
    targetLabel?: string;
    productName?: string;
    barcode?: string;
  } | null>(null);
  const [pendingUnregisteredPhoto, setPendingUnregisteredPhoto] = useState(false);
  const [stockAlertModal, setStockAlertModal] = useState<StockAlertPayload | null>(null);
  const stockAlertModalRef = useRef<StockAlertPayload | null>(null);
  stockAlertModalRef.current = stockAlertModal;
  const isPhotoOnlyMode =
    photoOnlyUrlMode || desktopPhotoCtx?.targetType === 'inventario-modal';
  const isPhotoOnlyModeRef = useRef(isPhotoOnlyMode);
  isPhotoOnlyModeRef.current = isPhotoOnlyMode;

  const notifyUser = useCallback((type: 'found' | 'new' | 'err', text: string, silent = false) => {
    setFeedback({ type, text });
    if (navigator.vibrate) {
      navigator.vibrate(type === 'err' ? [120, 60, 120] : 80);
    }
    if (!silent) {
      playScannerBeep();
    }
  }, []);

  const registerPhone = useCallback(async () => {
    try {
      const res = await fetch('/api/scanner/register', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-StockPro-Companion-Token': 'STOCKPRO_COMPANION_2026',
        },
        body: JSON.stringify({
          deviceId,
          deviceName: deviceNameRef.current.trim() || `Teléfono ${deviceId.slice(-4)}`,
          companionToken: 'STOCKPRO_COMPANION_2026',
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
    fetch(`/api/scanner/photo-context?t=${Date.now()}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then(
        (
          payload: {
            context?: {
              canAcceptPhoto?: boolean;
              targetType?: string;
              hasPhoto?: boolean;
              targetLabel?: string;
              productName?: string;
              barcode?: string;
            };
          } | null
        ) => {
          const ctx = payload?.context;
          if (!ctx) return;
          const nextCtx = {
            canAcceptPhoto: Boolean(ctx.canAcceptPhoto),
            targetType: ctx.targetType || 'none',
            hasPhoto: Boolean(ctx.hasPhoto),
            targetLabel: ctx.targetLabel || undefined,
            productName: ctx.productName || undefined,
            barcode: ctx.barcode || undefined,
          };
          desktopPhotoCtxRef.current = nextCtx;
          setDesktopPhotoCtx(nextCtx);
        }
      )
      .catch(() => {});
    const evtSource = new EventSource(
      `/api/scanner/events?deviceId=${encodeURIComponent(deviceId)}`
    );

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

    evtSource.addEventListener('server-version', (e) => {
      try {
        const data = JSON.parse((e as MessageEvent).data) as {
          buildId?: string;
          scannerUiVersion?: string;
        };
        if (data.scannerUiVersion && data.scannerUiVersion !== CLIENT_SCANNER_UI_VERSION) {
          const url = new URL(window.location.href);
          url.searchParams.set('v', data.buildId || String(Date.now()));
          window.location.replace(url.toString());
          return;
        }
        if (!data.buildId) return;
        if (serverBuildIdRef.current && serverBuildIdRef.current !== data.buildId) {
          window.location.reload();
          return;
        }
        serverBuildIdRef.current = data.buildId;
      } catch {
        // Ignorar
      }
    });

    evtSource.addEventListener('desktop-photo-ctx', (e) => {
      try {
        const ctx = JSON.parse((e as MessageEvent).data) as {
          canAcceptPhoto?: boolean;
          targetType?: string;
          hasPhoto?: boolean;
          targetLabel?: string;
          productName?: string;
          barcode?: string;
        };
        const nextCtx = {
          canAcceptPhoto: Boolean(ctx.canAcceptPhoto),
          targetType: ctx.targetType || 'none',
          hasPhoto: Boolean(ctx.hasPhoto),
          targetLabel: ctx.targetLabel || undefined,
          productName: ctx.productName || undefined,
          barcode: ctx.barcode || undefined,
        };
        const prevTargetType = desktopPhotoCtxRef.current?.targetType;
        const prevCtxCode = desktopPhotoCtxRef.current?.barcode || '';
        desktopPhotoCtxRef.current = nextCtx;
        setDesktopPhotoCtx(nextCtx);
        setPendingUnregisteredPhoto(false);

        if (nextCtx.targetType === 'inventario-modal') {
          const ctxCode = (nextCtx.barcode || '').trim();
          const ctxName = (nextCtx.productName || '').trim();
          if (ctxCode && currentProductRef.current?.code !== ctxCode) {
            savedPhotoRef.current = null;
            setSavedPhoto(null);
            setPendingPhotoConfirm(null);
            const syncedProd = {
              code: ctxCode,
              nombre: ctxName || undefined,
              found: true,
              hasPhoto: nextCtx.hasPhoto,
            };
            currentProductRef.current = syncedProd;
            setActiveProduct(syncedProd);
          }
          if (prevTargetType !== 'inventario-modal' || prevCtxCode !== ctxCode) {
            const msg = ctxName
              ? `Modo solo cámara activo para "${ctxName}"${ctxCode ? ` (${ctxCode})` : ''}. Usa Cámara o Galería.`
              : 'Modo solo cámara activo desde la PC. Usa Cámara o Galería para enviar la foto.';
            notifyUser('found', msg);
            try {
              window.scrollTo({ top: 0, behavior: 'smooth' });
            } catch {
              // ignore
            }
            try {
              if (
                document.hidden &&
                'Notification' in window &&
                Notification.permission === 'granted'
              ) {
                const n = new Notification('StockPro — Tomar foto de producto', {
                  body: msg,
                  tag: 'stockpro-photo-request',
                });
                n.onclick = () => {
                  window.focus();
                  n.close();
                };
              }
            } catch {
              // ignore
            }
          }
        }

        if (!ctx.hasPhoto) {
          setPendingPhotoConfirm(null);
          if (currentProductRef.current) {
            const nextProd = { ...currentProductRef.current, hasPhoto: false };
            currentProductRef.current = nextProd;
            setActiveProduct(nextProd);
          }
        } else if (currentProductRef.current) {
          const nextProd = { ...currentProductRef.current, hasPhoto: true };
          currentProductRef.current = nextProd;
          setActiveProduct(nextProd);
        }
      } catch {
        // Ignorar
      }
    });

    evtSource.addEventListener('active-barcode', (e) => {
      try {
        const data = JSON.parse((e as MessageEvent).data) as {
          barcode?: string;
          nombre?: string;
          found?: boolean;
          hasPhoto?: boolean;
          photoRemoved?: boolean;
          source?: string;
          requestPhoto?: boolean;
        };
        const code = (data.barcode || '').trim();
        const isPhotoRemoved = Boolean(data.photoRemoved);

        if (isPhotoRemoved) {
          savedPhotoRef.current = null;
          setSavedPhoto(null);
          setPendingPhotoConfirm(null);
          if (!code) {
            if (currentProductRef.current) {
              const updatedProd = { ...currentProductRef.current, hasPhoto: false };
              currentProductRef.current = updatedProd;
              setActiveProduct(updatedProd);
            }
            return;
          }
        }

        if (!code) {
          if (data.requestPhoto) {
            setPhotoRequestBanner({
              barcode: '',
              nombre: data.nombre || undefined,
              hasPhoto: Boolean(data.hasPhoto),
            });
            notifyUser(
              'new',
              'Solicitud desde PC: toca "Cámara" o "Galería" para enviar la foto del producto.'
            );
            return;
          }
          if (!currentProductRef.current && savedPhotoRef.current) {
            return;
          }
          currentProductRef.current = null;
          setActiveProduct(null);
          savedPhotoRef.current = null;
          setSavedPhoto(null);
          setPendingPhotoConfirm(null);
          setPhotoRequestBanner(null);
          return;
        }
        const prevCode = currentProductRef.current?.code || '';
        if (prevCode && prevCode !== code) {
          savedPhotoRef.current = null;
          setSavedPhoto(null);
          setPendingPhotoConfirm(null);
        }
        lastCodeSentRef.current = { code, at: Date.now() };
        const nextProduct = {
          code,
          nombre: data.nombre || undefined,
          found: Boolean(data.found),
          hasPhoto: isPhotoRemoved ? false : Boolean(data.hasPhoto),
        };
        currentProductRef.current = nextProduct;
        setActiveProduct(nextProduct);
        if (data.requestPhoto) {
          setPhotoRequestBanner({
            barcode: code,
            nombre: data.nombre || undefined,
            hasPhoto: Boolean(data.hasPhoto),
          });
          notifyUser(
            'found',
            data.nombre
              ? `Solicitud desde PC: toma la foto para "${data.nombre}" (${code}).`
              : `Solicitud desde PC: toma la foto para el código ${code}.`
          );
        }
      } catch {
        // Ignorar
      }
    });

    evtSource.addEventListener('photo-request', (e) => {
      try {
        const data = JSON.parse((e as MessageEvent).data) as {
          barcode?: string;
          nombre?: string;
          hasPhoto?: boolean;
        };
        const code = (data.barcode || '').trim();
        setPhotoRequestBanner({
          barcode: code,
          nombre: data.nombre || undefined,
          hasPhoto: Boolean(data.hasPhoto),
        });
        notifyUser(
          'found',
          data.nombre
            ? `La PC pidió sacar foto para "${data.nombre}". Presiona "Tomar Foto Ahora".`
            : 'La PC pidió sacar la foto del producto. Presiona "Tomar Foto Ahora".'
        );
      } catch {
        // Ignorar
      }
    });

    evtSource.addEventListener('stock-alert', (e) => {
      try {
        const alertData = JSON.parse((e as MessageEvent).data) as StockAlertPayload;
        if (!alertData?.message) return;
        stockAlertModalRef.current = alertData;
        setStockAlertModal(alertData);
        notifyUser('err', `${alertData.title}: ${alertData.message}`);
      } catch {
        // Ignorar
      }
    });

    const hb = window.setInterval(registerPhone, 15000);
    const handleUnload = () => {
      try {
        const payload = JSON.stringify({
          deviceId,
          companionToken: 'STOCKPRO_COMPANION_2026',
        });
        if (navigator.sendBeacon) {
          const blob = new Blob([payload], { type: 'application/json' });
          navigator.sendBeacon('/api/scanner/unregister', blob);
        } else {
          fetch('/api/scanner/unregister', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: payload,
            keepalive: true,
          }).catch(() => {});
        }
      } catch {
        // ignore
      }
    };
    window.addEventListener('beforeunload', handleUnload);
    window.addEventListener('pagehide', handleUnload);

    return () => {
      window.clearInterval(hb);
      evtSource.close();
      window.removeEventListener('beforeunload', handleUnload);
      window.removeEventListener('pagehide', handleUnload);
      handleUnload();
    };
  }, [deviceId, registerPhone, notifyUser]);

  const sendCodeToPc = useCallback(
    async (rawCode: string, format: string, alreadyBeeped = false) => {
      if (stockAlertModalRef.current || isPhotoOnlyModeRef.current) return;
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
          headers: {
            'Content-Type': 'application/json',
            'X-StockPro-Companion-Token': 'STOCKPRO_COMPANION_2026',
          },
          body: JSON.stringify({
            deviceId,
            deviceName: deviceNameRef.current.trim() || `Teléfono ${deviceId.slice(-4)}`,
            code: clean,
            format,
            companionToken: 'STOCKPRO_COMPANION_2026',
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
        if (currentProductRef.current && currentProductRef.current.code !== clean) {
          savedPhotoRef.current = null;
          setSavedPhoto(null);
        }
        const nextProd = {
          code: clean,
          nombre: data.nombre || undefined,
          found: Boolean(data.found),
          hasPhoto: Boolean(data.hasPhoto),
        };
        currentProductRef.current = nextProd;
        setActiveProduct(nextProd);
        if (data.found) {
          setPendingUnregisteredPhoto(false);
          sessionScannedCodesRef.current.add(clean);
          notifyUser(
            'found',
            `El código ${data.codigo} ya fue dado de alta: "${data.nombre}" ($${Number(data.precioVenta || 0).toFixed(2)} MXN).`,
            alreadyBeeped
          );
        } else if (sessionScannedCodesRef.current.has(clean)) {
          setPendingUnregisteredPhoto(true);
          notifyUser(
            'found',
            `El código ${clean} ya fue registrado (ya se pasó anteriormente en esta sesión).`,
            alreadyBeeped
          );
        } else {
          setPendingUnregisteredPhoto(true);
          sessionScannedCodesRef.current.add(clean);
          notifyUser(
            'new',
            data.message || `Código ${clean} enviado al inventario (nuevo producto).`,
            alreadyBeeped
          );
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
    if (isPhotoOnlyModeRef.current) return;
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

      unlockAudioContext();
      const consensusFilter = createCameraConsensusFilter({
        requiredFrames: 2,
        windowMs: 750,
        cooldownMs: 1100,
      });
      const reader = new BrowserMultiFormatReader(buildHints());
      const controls = await reader.decodeFromVideoElement(
        videoRef.current,
        (result) => {
          if (result && !stockAlertModalRef.current) {
            const formatStr = String(result.getBarcodeFormat());
            const confirmedCode = consensusFilter.feed(result.getText(), formatStr);
            if (confirmedCode) {
              playScannerBeep();
              void sendCodeToPc(confirmedCode, formatStr, true);
            }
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
    if (!isPhotoOnlyMode) return;
    readerControlsRef.current?.stop();
    readerControlsRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
    setTorchOn(false);
    setTorchSupported(false);
  }, [isPhotoOnlyMode]);

  useEffect(() => {
    return () => {
      readerControlsRef.current?.stop();
      streamRef.current?.getTracks().forEach((t) => t.stop());
      photoStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const closeInAppPhotoCamera = useCallback(async () => {
    photoStreamRef.current?.getTracks().forEach((t) => t.stop());
    photoStreamRef.current = null;
    if (photoVideoRef.current) {
      photoVideoRef.current.srcObject = null;
    }
    setPhotoCamReady(false);
    setPhotoCamOpen(false);
    if (resumeScannerCamRef.current && !isPhotoOnlyModeRef.current) {
      resumeScannerCamRef.current = false;
      await startCamera();
    } else {
      resumeScannerCamRef.current = false;
    }
  }, []);

  const openInAppPhotoCamera = useCallback(async () => {
    unlockAudioContext();
    if (!navigator.mediaDevices?.getUserMedia) {
      cameraPhotoInputRef.current?.click();
      return;
    }

    const wasScannerRunning = Boolean(streamRef.current);
    if (wasScannerRunning) {
      resumeScannerCamRef.current = true;
      readerControlsRef.current?.stop();
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      setCameraActive(false);
    }

    setPhotoCamReady(false);
    setPhotoCamOpen(true);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1600 },
          height: { ideal: 1200 },
        },
        audio: false,
      });
      photoStreamRef.current = stream;
      window.setTimeout(async () => {
        const vid = photoVideoRef.current;
        if (!vid || !photoStreamRef.current) return;
        vid.srcObject = photoStreamRef.current;
        try {
          await vid.play();
        } catch {
          // ignore autoplay error
        }
        setPhotoCamReady(true);
      }, 40);
    } catch {
      setPhotoCamOpen(false);
      setPhotoCamReady(false);
      if (resumeScannerCamRef.current) {
        resumeScannerCamRef.current = false;
        void startCamera();
      }
      cameraPhotoInputRef.current?.click();
    }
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
    async (dataUrl: string, showSuccessMessage = false) => {
      const activeCode =
        desktopPhotoCtxRef.current?.barcode ||
        currentProductRef.current?.code ||
        lastCodeSentRef.current.code ||
        '';
      const codePart = (activeCode || 'producto').replace(/[^a-zA-Z0-9_-]/g, '');
      const fileName = `StockPro_${codePart || 'producto'}_${Date.now()}.jpg`;

      savedPhotoRef.current = { dataUrl, fileName };
      setSavedPhoto({ dataUrl, fileName });
      if (!showSuccessMessage) {
        setFeedback(null);
      }

      setSendingPhoto(true);
      try {
        const payloadBody = JSON.stringify({
          deviceId,
          deviceName: deviceNameRef.current.trim() || `Teléfono ${deviceId.slice(-4)}`,
          barcode: activeCode,
          fileName,
          imageDataUrl: dataUrl,
          companionToken: 'STOCKPRO_COMPANION_2026',
        });

        let res: Response | null = null;
        let lastErr: unknown = null;
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            res = await fetch(`/api/scanner/push-photo?t=${Date.now()}_${attempt}`, {
              method: 'POST',
              cache: 'no-store',
              headers: {
                'Content-Type': 'application/json',
                'X-StockPro-Companion-Token': 'STOCKPRO_COMPANION_2026',
              },
              body: payloadBody,
            });
            break;
          } catch (err) {
            lastErr = err;
            if (attempt < 2) {
              await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
            }
          }
        }
        if (!res) throw lastErr || new Error('Network error');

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
          setPhotoRequestBanner(null);
          if (showSuccessMessage) {
            notifyUser(
              'found',
              activeCode
                ? `Foto enviada para el código ${activeCode}. Confírmala en la pantalla de la PC.`
                : 'Foto enviada a la PC para confirmación.',
              true
            );
          }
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

  const handleCapturedPhoto = useCallback(
    async (dataUrl: string) => {
      let desktopHasPhoto = false;
      let desktopProductName = currentProductRef.current?.nombre;
      let desktopTargetLabel = desktopPhotoCtxRef.current?.targetLabel;

      try {
        const res = await fetch(`/api/scanner/photo-context?t=${Date.now()}`, {
          cache: 'no-store',
        });
        if (res.ok) {
          const payload = (await res.json()) as {
            context?: {
              canAcceptPhoto?: boolean;
              hasPhoto?: boolean;
              targetLabel?: string;
              productName?: string;
              barcode?: string;
            };
          };
          if (payload.context) {
            desktopPhotoCtxRef.current = {
              canAcceptPhoto: Boolean(payload.context.canAcceptPhoto),
              hasPhoto: Boolean(payload.context.hasPhoto),
              targetLabel: payload.context.targetLabel || undefined,
              productName: payload.context.productName || undefined,
              barcode: payload.context.barcode || undefined,
            };
            desktopHasPhoto = Boolean(payload.context.hasPhoto);
            desktopProductName = payload.context.productName || desktopProductName;
            desktopTargetLabel = payload.context.targetLabel || desktopTargetLabel;
          }
        } else if (desktopPhotoCtxRef.current) {
          desktopHasPhoto = desktopPhotoCtxRef.current.hasPhoto;
          desktopProductName = desktopPhotoCtxRef.current.productName || desktopProductName;
          desktopTargetLabel = desktopPhotoCtxRef.current.targetLabel || desktopTargetLabel;
        }
      } catch {
        if (desktopPhotoCtxRef.current) {
          desktopHasPhoto = desktopPhotoCtxRef.current.hasPhoto;
          desktopProductName = desktopPhotoCtxRef.current.productName || desktopProductName;
          desktopTargetLabel = desktopPhotoCtxRef.current.targetLabel || desktopTargetLabel;
        } else {
          desktopHasPhoto = Boolean(currentProductRef.current?.hasPhoto);
        }
      }

      setPendingPhotoConfirm({
        dataUrl,
        productName: desktopProductName,
        targetLabel: desktopTargetLabel,
        isUpdate: desktopHasPhoto,
      });
    },
    []
  );

  const captureFromInAppPhotoCamera = useCallback(async () => {
    const vid = photoVideoRef.current;
    if (!vid || vid.readyState < 2 || !vid.videoWidth || !vid.videoHeight) return;
    playCameraShutterSound();
    if (navigator.vibrate) navigator.vibrate(45);
    const dataUrl = compressSourceToJpeg(vid, vid.videoWidth, vid.videoHeight);
    await closeInAppPhotoCamera();
    void handleCapturedPhoto(dataUrl);
  }, [closeInAppPhotoCamera, handleCapturedPhoto]);

  const handleProductPhotoFile = (
    e: React.ChangeEvent<HTMLInputElement>,
    source: 'camera' | 'gallery'
  ) => {
    const inputEl = e.target;
    const file = inputEl.files?.[0];
    inputEl.value = '';
    if (!file) return;
    if (source === 'camera') {
      playCameraShutterSound();
      if (navigator.vibrate) {
        navigator.vibrate(45);
      }
    }

    const loadFromSrc = (src: string, revokeUrl: string) => {
      const img = new Image();
      img.onload = () => {
        try {
          const dataUrl = compressSourceToJpeg(img, img.naturalWidth, img.naturalHeight);
          if (revokeUrl) {
            try {
              URL.revokeObjectURL(revokeUrl);
            } catch {
              // ignore
            }
          }
          handleCapturedPhoto(dataUrl);
        } catch {
          if (revokeUrl) {
            try {
              URL.revokeObjectURL(revokeUrl);
            } catch {
              // ignore
            }
          }
          notifyUser('err', 'No se pudo procesar la imagen seleccionada.');
        }
      };
      img.onerror = () => {
        if (revokeUrl) {
          try {
            URL.revokeObjectURL(revokeUrl);
          } catch {
            // ignore
          }
          const reader = new FileReader();
          reader.onload = () => {
            const rawSrc = typeof reader.result === 'string' ? reader.result : '';
            if (rawSrc) loadFromSrc(rawSrc, '');
            else notifyUser('err', 'No se pudo procesar la imagen seleccionada.');
          };
          reader.onerror = () => notifyUser('err', 'No se pudo leer el archivo seleccionado.');
          reader.readAsDataURL(file);
        } else {
          notifyUser('err', 'No se pudo procesar la imagen seleccionada.');
        }
      };
      img.src = src;
    };

    try {
      const objUrl = URL.createObjectURL(file);
      loadFromSrc(objUrl, objUrl);
    } catch {
      const reader = new FileReader();
      reader.onload = () => {
        const rawSrc = typeof reader.result === 'string' ? reader.result : '';
        if (rawSrc) loadFromSrc(rawSrc, '');
        else notifyUser('err', 'No se pudo procesar la imagen seleccionada.');
      };
      reader.onerror = () => {
        notifyUser('err', 'No se pudo leer el archivo seleccionado.');
      };
      reader.readAsDataURL(file);
    }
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

  const isUnregisteredActive = Boolean(activeProduct && !activeProduct.found);
  const pcAllowsPhoto = desktopPhotoCtx
    ? Boolean(desktopPhotoCtx.canAcceptPhoto && desktopPhotoCtx.targetType !== 'venta-rapida')
    : !posScanOnly;
  const showPhotoControls = isPhotoOnlyMode || pcAllowsPhoto || pendingUnregisteredPhoto;
  const photoTargetProductName =
    desktopPhotoCtx?.productName || activeProduct?.nombre || '';
  const photoTargetBarcode =
    desktopPhotoCtx?.barcode || activeProduct?.code || '';

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      <header className="px-4 py-3 bg-slate-900 border-b border-slate-800 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          {isPhotoOnlyMode ? (
            <Camera className="w-5 h-5 text-sky-400 shrink-0" />
          ) : (
            <Smartphone className="w-5 h-5 text-sky-400 shrink-0" />
          )}
          <div className="min-w-0">
            <h1 className="text-sm font-bold truncate">
              {isPhotoOnlyMode
                ? 'Cámara y Galería de Producto — StockPro'
                : 'Escáner Móvil (Wi-Fi / Red Bluetooth) — StockPro'}
            </h1>
            {!isPhotoOnlyMode && (
              <p className="text-[11px] text-slate-400 font-mono">ID: {deviceId}</p>
            )}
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
        {isPhotoOnlyMode && (photoTargetProductName || photoTargetBarcode) && (
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
            <div className="text-[11px] text-slate-400 font-semibold">Producto seleccionado en PC</div>
            {photoTargetProductName && (
              <div className="text-sm font-bold text-white truncate mt-0.5">
                {photoTargetProductName}
              </div>
            )}
            {photoTargetBarcode && (
              <div className="text-xs font-mono text-sky-300 truncate">{photoTargetBarcode}</div>
            )}
          </div>
        )}

        {!isPhotoOnlyMode && (
          <>
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-slate-400 inline-flex items-center gap-1.5">
                  <Barcode className="w-3.5 h-3.5 text-sky-400" />
                  Código de barras activo / registrado
                </span>
                {activeProduct ? (
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                      activeProduct.found
                        ? 'bg-emerald-950 text-emerald-300 border border-emerald-700'
                        : 'bg-amber-950 text-amber-300 border border-amber-700'
                    }`}
                  >
                    {activeProduct.found ? 'Registrado' : 'Nuevo'}
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-800 text-slate-400">
                    Sin código
                  </span>
                )}
              </div>
              {activeProduct ? (
                <div className="bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-mono font-bold text-white truncate">
                      {activeProduct.code}
                    </div>
                    {activeProduct.nombre && (
                      <div className="text-xs text-sky-300 truncate">{activeProduct.nombre}</div>
                    )}
                  </div>
                  {showPhotoControls && (
                    <span className="text-[10px] font-semibold text-slate-400 shrink-0">
                      {activeProduct.hasPhoto || savedPhoto ? 'Con foto' : 'Sin foto'}
                    </span>
                  )}
                </div>
              ) : (
                <p className="text-xs text-slate-500">
                  {showPhotoControls
                    ? 'Productos e Inventario activo en PC: escanea un código o usa Cámara / Galería para enviar su fotografía.'
                    : `PC en ${desktopPhotoCtx?.targetLabel || 'Ventas'}: modo escáner activo. Si el producto no existe o cambias a Productos e Inventario, aparecerán Cámara y Galería.`}
                </p>
              )}
              {showPhotoControls && photoRequestBanner && (
                <div className="bg-sky-950/70 border border-sky-500/60 rounded-lg p-3 space-y-2.5">
                  <div className="text-xs font-bold text-sky-200">
                    Solicitud desde Productos e Inventario:
                    <span className="block font-normal text-sky-100 mt-0.5">
                      {photoRequestBanner.nombre
                        ? `Toma o elige la foto para "${photoRequestBanner.nombre}"`
                        : 'Toma o elige la foto para actualizar el producto en PC'}
                    </span>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        void openInAppPhotoCamera();
                      }}
                      disabled={sendingPhoto}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-[#0F6CBD] hover:bg-[#0c5aa1] text-xs font-bold text-white"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      Tomar Foto Ahora
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        unlockAudioContext();
                        galleryPhotoInputRef.current?.click();
                      }}
                      disabled={sendingPhoto}
                      className="inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-100"
                    >
                      <ImagePlus className="w-3.5 h-3.5" />
                      Galería
                    </button>
                  </div>
                </div>
              )}
            </div>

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
              <div className="pointer-events-none absolute inset-[14%_8%] border-2 border-sky-400/90 rounded-xl overflow-hidden shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]">
                {/* Línea roja láser acelerada por GPU (sin pausas al detectar códigos) */}
                <div className="animate-laser-sweep pointer-events-none absolute inset-[6%_8px]">
                  <div className="absolute left-0 right-0 top-0 h-[2.5px] bg-red-500 shadow-[0_0_12px_3px_rgba(239,68,68,0.95)]" />
                </div>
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

            {showPhotoControls && (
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
            )}
          </>
        )}

        {showPhotoControls && (
          /* Foto de producto: guardar en celular + enviar automática a PC */
          <div
            className={`border rounded-xl p-3 space-y-3 ${
              isUnregisteredActive && !isPhotoOnlyMode
                ? 'bg-amber-950/35 border-amber-600/70'
                : 'bg-slate-900 border-slate-800'
            }`}
          >
            <div className="text-xs text-slate-300">
              <span className="font-semibold text-white block">
                {isPhotoOnlyMode
                  ? 'Tomar o elegir foto del producto'
                  : isUnregisteredActive
                    ? 'Producto no registrado · Foto del producto (Cámara o Galería)'
                    : 'Foto del producto (enviar a PC)'}
              </span>
              <span className="text-[11px] text-slate-400 block mt-0.5">
                {isPhotoOnlyMode
                  ? 'Modo solo cámara activo (escáner deshabilitado). Usa Cámara o Galería para enviar la fotografía directamente al producto en la PC.'
                  : isUnregisteredActive
                    ? 'Este producto no existe en tu catálogo. Ya se abrió Productos e Inventario en la PC: usa Cámara o Galería para agregarle su foto.'
                    : 'El visor superior es exclusivo para escanear códigos. Usa Cámara o Galería para enviar la foto a la PC (solo se guarda en tu celular si tocas "Descargar copia").'}
              </span>
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  void openInAppPhotoCamera();
                }}
                disabled={sendingPhoto}
                className="flex-1 inline-flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg bg-[#0F6CBD] hover:bg-[#0c5aa1] disabled:opacity-60 text-xs font-bold text-white"
              >
                <Camera className="w-4 h-4" />
                {sendingPhoto ? 'Enviando...' : 'Cámara'}
              </button>
              <button
                type="button"
                onClick={() => {
                  unlockAudioContext();
                  galleryPhotoInputRef.current?.click();
                }}
                disabled={sendingPhoto}
                className="flex-1 inline-flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-60 text-xs font-bold text-slate-100"
              >
                <ImagePlus className="w-4 h-4" />
                Galería
              </button>
            </div>

            <input
              ref={cameraPhotoInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={(e) => handleProductPhotoFile(e, 'camera')}
              className="hidden"
            />
            <input
              ref={galleryPhotoInputRef}
              type="file"
              accept="image/*"
              onChange={(e) => handleProductPhotoFile(e, 'gallery')}
              className="hidden"
            />

            {savedPhoto && (
              <div className="rounded-lg bg-slate-950 border border-slate-800 p-2.5 space-y-2">
                <img
                  key={savedPhoto.fileName}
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
        )}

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

        {!isPhotoOnlyMode && (
          <>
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
          </>
        )}
      </main>

      {photoCamOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Cámara integrada para foto de producto"
          className="fixed inset-0 z-50 bg-black flex flex-col"
        >
          <div className="flex items-center justify-between px-4 py-3 bg-slate-950/90 border-b border-slate-800">
            <div>
              <div className="text-sm font-bold text-white">Tomar foto del producto</div>
              <div className="text-[11px] text-emerald-300">
                Captura en memoria · No guarda ni descarga fotos en tu celular
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                void closeInAppPhotoCamera();
              }}
              className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-white"
              aria-label="Cerrar cámara"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          <div className="flex-1 relative bg-black flex items-center justify-center overflow-hidden">
            <video
              ref={photoVideoRef}
              playsInline
              muted
              autoPlay
              className="w-full h-full object-contain"
            />
            {!photoCamReady && (
              <div className="absolute inset-0 flex items-center justify-center text-xs text-slate-300 bg-black/70">
                Iniciando cámara trasera...
              </div>
            )}
          </div>
          <div className="p-5 bg-slate-950/95 border-t border-slate-800 flex items-center justify-center gap-4">
            <button
              type="button"
              onClick={() => {
                void closeInAppPhotoCamera();
              }}
              className="px-4 py-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={!photoCamReady}
              onClick={() => {
                void captureFromInAppPhotoCamera();
              }}
              className="px-7 py-3.5 rounded-full bg-white hover:bg-slate-100 disabled:opacity-50 text-slate-950 text-sm font-bold inline-flex items-center gap-2 shadow-lg"
            >
              <Camera className="w-5 h-5 text-[#0F6CBD]" />
              Tomar Foto
            </button>
          </div>
        </div>
      )}

      {pendingPhotoConfirm && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-950/90 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md bg-slate-900 border border-slate-700 rounded-2xl p-4 space-y-4 shadow-2xl max-h-[92vh] flex flex-col">
            <div className="space-y-1.5">
              <h2 className="text-base font-bold text-white">
                {pendingPhotoConfirm.isUpdate
                  ? '¿Actualizar la foto del producto?'
                  : '¿Deseas agregar esta imagen?'}
              </h2>
              <p className="text-xs text-slate-300 leading-relaxed">
                {pendingPhotoConfirm.isUpdate ? (
                  <>
                    {pendingPhotoConfirm.productName
                      ? `El producto "${pendingPhotoConfirm.productName}" ya tiene una imagen registrada.`
                      : 'Ya hay una imagen agregada en el programa.'}{' '}
                    ¿Deseas actualizarla por esta nueva foto o dejar la actual tal cual?
                  </>
                ) : (
                  <>
                    Revisa cómo salió la foto. ¿Deseas agregar esta imagen nueva
                    {pendingPhotoConfirm.productName
                      ? ` a "${pendingPhotoConfirm.productName}"`
                      : ''}
                    ?
                  </>
                )}
              </p>
              {pendingPhotoConfirm.targetLabel && (
                <div className="text-[11px] text-sky-300 font-medium">
                  Destino: {pendingPhotoConfirm.targetLabel}
                </div>
              )}
            </div>
            <div className="rounded-xl overflow-hidden bg-slate-950 border border-slate-800 flex items-center justify-center p-1.5 flex-1 min-h-0">
              <img
                src={pendingPhotoConfirm.dataUrl}
                alt="Vista previa de foto capturada"
                className="w-full max-h-[58vh] min-h-[220px] object-contain rounded-lg"
              />
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  const wasUpdate = pendingPhotoConfirm.isUpdate;
                  setPendingPhotoConfirm(null);
                  if (wasUpdate) {
                    setFeedback({
                      type: 'found',
                      text: 'Se conservó la foto actual del producto tal cual.',
                    });
                  } else {
                    setFeedback(null);
                  }
                }}
                className="flex-1 py-2.5 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200"
              >
                {pendingPhotoConfirm.isUpdate ? 'No, conservar actual' : 'No'}
              </button>
              <button
                type="button"
                onClick={() => {
                  const newUrl = pendingPhotoConfirm.dataUrl;
                  const wasUpdate = pendingPhotoConfirm.isUpdate;
                  setPendingPhotoConfirm(null);
                  void savePhotoToPhoneAndSendToPc(newUrl, wasUpdate);
                }}
                className="flex-1 py-2.5 px-3 rounded-lg bg-[#0F6CBD] hover:bg-[#0c5aa1] text-xs font-bold text-white"
              >
                {pendingPhotoConfirm.isUpdate ? 'Sí, actualizar' : 'Sí, agregar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {stockAlertModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={stockAlertModal.title}
          className="fixed inset-0 z-[60] bg-slate-950/90 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md bg-slate-900 border border-slate-700 rounded-2xl p-5 space-y-4 shadow-2xl">
            <div className="flex items-start gap-3">
              <div
                className={`p-2.5 rounded-xl shrink-0 ${
                  stockAlertModal.severity === 'danger'
                    ? 'bg-red-950 text-red-300 border border-red-800'
                    : 'bg-amber-950 text-amber-300 border border-amber-800'
                }`}
              >
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="min-w-0 space-y-1">
                <div
                  className={`text-[11px] font-bold uppercase tracking-wider ${
                    stockAlertModal.severity === 'danger' ? 'text-red-300' : 'text-amber-300'
                  }`}
                >
                  {stockAlertModal.kind === 'out_of_stock'
                    ? 'Inventario agotado'
                    : stockAlertModal.kind === 'low_stock'
                      ? 'Stock por debajo del límite mínimo'
                      : stockAlertModal.kind === 'min_reached'
                        ? 'Límite de cantidad mínima'
                        : 'Límite disponible alcanzado'}
                </div>
                <h2 className="text-base font-bold text-white">{stockAlertModal.title}</h2>
              </div>
            </div>

            <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 space-y-2">
              <div>
                <div className="text-sm font-bold text-white">{stockAlertModal.productName}</div>
                {stockAlertModal.barcode && (
                  <div className="text-xs text-slate-400 font-mono">
                    Código: {stockAlertModal.barcode}
                  </div>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5">
                  <div className="text-[10px] text-slate-400">En inventario</div>
                  <div className="font-bold text-white">{stockAlertModal.stockActual} uds.</div>
                </div>
                <div className="bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5">
                  <div className="text-[10px] text-slate-400">En esta venta</div>
                  <div className="font-bold text-sky-300">{stockAlertModal.enCarrito} uds.</div>
                </div>
                <div className="bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5">
                  <div className="text-[10px] text-slate-400">Restantes en stock</div>
                  <div
                    className={`font-bold ${
                      stockAlertModal.stockRestante <= 0 ? 'text-red-400' : 'text-amber-300'
                    }`}
                  >
                    {stockAlertModal.stockRestante} uds.
                  </div>
                </div>
                <div className="bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5">
                  <div className="text-[10px] text-slate-400">Límite mínimo</div>
                  <div className="font-bold text-slate-200">{stockAlertModal.stockMinimo} uds.</div>
                </div>
              </div>
            </div>

            <p className="text-xs text-slate-200 leading-relaxed">{stockAlertModal.message}</p>

            <button
              type="button"
              onClick={() => {
                stockAlertModalRef.current = null;
                setStockAlertModal(null);
              }}
              className="w-full py-3 px-4 rounded-xl bg-[#0F6CBD] hover:bg-[#0c5aa1] text-sm font-bold text-white"
            >
              Aceptar
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
