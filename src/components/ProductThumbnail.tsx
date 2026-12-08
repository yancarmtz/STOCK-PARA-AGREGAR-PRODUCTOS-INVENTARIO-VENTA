import { useEffect, useState } from 'react';
import { Package } from 'lucide-react';

interface ProductThumbnailProps {
  src: string | null;
  alt: string;
  size?: 'sm' | 'md' | 'lg';
}

export function ProductThumbnail({ src, alt, size = 'sm' }: ProductThumbnailProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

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
        title={alt}
      >
        <Package className={size === 'lg' ? 'w-7 h-7' : 'w-4 h-4'} />
      </div>
    );
  }

  return (
    <div
      className={`${dims} shrink-0 border border-slate-200 bg-white overflow-hidden flex items-center justify-center p-0.5`}
      title={alt}
    >
      <img
        src={src}
        alt={alt}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="w-full h-full object-contain"
      />
    </div>
  );
}
