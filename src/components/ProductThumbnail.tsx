import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Package } from 'lucide-react';

interface ProductThumbnailProps {
  src: string | null;
  alt: string;
  caption?: string;
  size?: 'sm' | 'md' | 'lg';
  zoomOnHover?: boolean;
}

export function ProductThumbnail({
  src,
  alt,
  caption,
  size = 'sm',
  zoomOnHover = true,
}: ProductThumbnailProps) {
  const displayName = (caption ?? alt).trim() || 'Producto';
  const [failed, setFailed] = useState(false);
  const [hoverOpen, setHoverOpen] = useState(false);
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const previewCardRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setFailed(false);
    setHoverOpen(false);
  }, [src]);

  const updatePreviewPosition = useCallback(() => {
    const anchor = anchorRef.current;
    const card = previewCardRef.current;
    if (!anchor || !card || typeof window === 'undefined') return;

    const rect = anchor.getBoundingClientRect();
    const cardW = card.offsetWidth || 288;
    const cardH = card.offsetHeight || 344;
    const gap = 12;

    const spaceRight = window.innerWidth - rect.right;
    const left =
      spaceRight >= cardW + gap + 12
        ? rect.right + gap
        : Math.max(12, rect.left - cardW - gap);

    const idealTop = rect.top + rect.height / 2 - cardH / 2;
    const top = Math.max(12, Math.min(window.innerHeight - cardH - 12, idealTop));

    card.style.left = `${Math.round(left)}px`;
    card.style.top = `${Math.round(top)}px`;
  }, []);

  useLayoutEffect(() => {
    if (!hoverOpen) return;
    updatePreviewPosition();
    const handleScrollOrResize = () => setHoverOpen(false);
    window.addEventListener('scroll', handleScrollOrResize, true);
    window.addEventListener('resize', handleScrollOrResize);
    return () => {
      window.removeEventListener('scroll', handleScrollOrResize, true);
      window.removeEventListener('resize', handleScrollOrResize);
    };
  }, [hoverOpen, displayName, src, updatePreviewPosition]);

  const dims =
    size === 'lg'
      ? 'w-24 h-24 rounded-lg'
      : size === 'md'
        ? 'w-14 h-14 rounded-lg'
        : 'w-10 h-10 rounded-md';

  if (!src || failed) {
    return (
      <div
        className={`${dims} shrink-0 bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-400`}
        title={displayName}
      >
        <Package className={size === 'lg' ? 'w-7 h-7' : 'w-4 h-4'} />
      </div>
    );
  }

  return (
    <>
      <div
        ref={anchorRef}
        onMouseEnter={() => {
          if (zoomOnHover) setHoverOpen(true);
        }}
        onMouseMove={() => {
          if (hoverOpen) updatePreviewPosition();
        }}
        onMouseLeave={() => setHoverOpen(false)}
        className={`${dims} shrink-0 border border-slate-200 bg-white overflow-hidden flex items-center justify-center p-0.5 transition-transform duration-150 ${
          zoomOnHover ? 'hover:scale-105 hover:border-[#0F6CBD] hover:shadow-xs' : ''
        }`}
        aria-label={displayName}
      >
        <img
          key={src}
          src={src}
          alt={displayName}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="w-full h-full object-contain"
        />
      </div>

      {hoverOpen &&
        zoomOnHover &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={previewCardRef}
            role="tooltip"
            className="fixed z-[9999] pointer-events-none w-72 bg-white border border-slate-300 rounded-xl shadow-2xl p-2.5 space-y-2"
          >
            <div className="w-full h-64 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-center overflow-hidden p-2">
              <img
                key={src}
                src={src}
                alt={displayName}
                referrerPolicy="no-referrer"
                className="w-full h-full object-contain"
              />
            </div>
            <div className="w-full rounded-lg bg-slate-50 border border-slate-200 px-2.5 py-2 text-center">
              <div className="text-sm font-bold text-slate-900 leading-snug break-words line-clamp-2">
                {displayName}
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
