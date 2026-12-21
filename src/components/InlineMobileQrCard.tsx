import { useEffect, useRef, useState } from 'react';
import { BrowserQRCodeSvgWriter } from '@zxing/browser';
import { Check, Copy, Smartphone } from 'lucide-react';

interface InlineMobileQrCardProps {
  url?: string;
  compact?: boolean;
  scanOnly?: boolean;
  photoOnly?: boolean;
}

export function InlineMobileQrCard({
  url,
  compact = false,
  scanOnly = false,
  photoOnly = false,
}: InlineMobileQrCardProps) {
  const [resolvedUrl, setResolvedUrl] = useState<string>(url || '');
  const [copied, setCopied] = useState(false);
  const qrHostRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const withMode = (base: string) => {
      if (!base) return base;
      if (scanOnly) {
        if (/[?&]mode=pos(&|$)/.test(base)) return base;
        return `${base}${base.includes('?') ? '&' : '?'}mode=pos`;
      }
      if (photoOnly) {
        if (/[?&]mode=photo(&|$)/.test(base)) return base;
        return `${base}${base.includes('?') ? '&' : '?'}mode=photo`;
      }
      return base;
    };
    if (url) {
      setResolvedUrl(withMode(url));
      return;
    }
    let active = true;
    fetch('/api/scanner/network-info')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { primaryUrl?: string } | null) => {
        if (!active) return;
        const isLocal =
          window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
        if (isLocal && data?.primaryUrl) {
          setResolvedUrl(withMode(data.primaryUrl));
        } else {
          setResolvedUrl(withMode(`${window.location.origin}/mobile-scanner`));
        }
      })
      .catch(() => {
        if (active) {
          setResolvedUrl(withMode(`${window.location.origin}/mobile-scanner`));
        }
      });
    return () => {
      active = false;
    };
  }, [url, scanOnly, photoOnly]);

  const qrSize = compact ? 92 : 108;

  useEffect(() => {
    const container = qrHostRef.current;
    if (!container || !resolvedUrl) return;
    container.innerHTML = '';
    try {
      const writer = new BrowserQRCodeSvgWriter();
      const svg = writer.write(resolvedUrl, qrSize, qrSize);
      container.appendChild(svg);
    } catch {
      // Ignorar si falla renderizado SVG
    }
  }, [resolvedUrl, qrSize]);

  return (
    <div className="rounded-lg border border-blue-200 bg-white p-2.5 flex items-center gap-3 shadow-2xs">
      <div
        ref={qrHostRef}
        className="shrink-0 bg-white p-1 rounded border border-slate-200 flex items-center justify-center"
        style={{ width: qrSize + 10, height: qrSize + 10 }}
        aria-label={scanOnly ? "Código QR para usar celular como escáner" : "Código QR para tomar foto con celular"}
      />
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-900">
          <Smartphone className="w-3.5 h-3.5 text-[#0F6CBD] shrink-0" />
          <span>{scanOnly ? "QR PARA USAR CELULAR COMO ESCANER" : "QR para tomar foto desde celular"}</span>
        </div>
        <p className="text-[10px] text-slate-600 leading-snug">
          {scanOnly
            ? "Escanea este código con tu teléfono para usarlo como escáner en la venta de productos sin tomar fotos."
            : photoOnly
              ? "Escanea este código con tu teléfono para abrir solo Cámara y Galería (sin escáner) y enviar la foto directamente."
              : "Escanea este código con tu teléfono para abrir el escáner y subir o actualizar la foto directamente sin salir de esta pantalla."}
        </p>
        {resolvedUrl && (
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] font-mono text-slate-500 truncate flex-1">
              {resolvedUrl}
            </span>
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(resolvedUrl);
                  setCopied(true);
                  window.setTimeout(() => setCopied(false), 1800);
                } catch {
                  setCopied(false);
                }
              }}
              className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-semibold text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-300 rounded transition-colors shrink-0"
            >
              {copied ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
              {copied ? 'Copiado' : 'Copiar'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
