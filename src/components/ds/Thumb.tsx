import { useLayoutEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { cx } from './cx';
import { formatDuration } from './format';
import { PlatformBadge } from './PlatformBadge';

export type ThumbProps = {
  src?: string | null;
  alt: string;
  duration?: number | null;
  platform?: string;
  aspect?: 'square' | 'reel' | 'wide';
  state?: 'default' | 'done' | 'pending';
  className?: string;
  /** Called once when the image fails to load, so a caller can swap in its own fallback. */
  onLoadError?: () => void;
};

const ASPECT = { square: '1 / 1', reel: '9 / 14', wide: '16 / 9' } as const;

export function Thumb({ src, alt, duration, platform, aspect = 'square', state = 'default', className, onLoadError }: ThumbProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const showImg = !!src && failedSrc !== src && state !== 'pending';

  // Server-rendered images can fail before hydration attaches onError; catch that here.
  useLayoutEffect(() => {
    const img = imgRef.current;
    if (src && img && img.complete && img.naturalWidth === 0) {
      setFailedSrc(src);
      onLoadError?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src]);

  const dur = formatDuration(duration);
  const done = state === 'done';
  const pending = state === 'pending';

  return (
    <div
      className={cx('relative w-full rounded-[12px]', pending && 'bg-je-item', className)}
      style={{ aspectRatio: ASPECT[aspect] }}
    >
      <div
        className="absolute inset-0 overflow-hidden rounded-[inherit]"
        style={{
          opacity: done ? 0.5 : undefined,
          filter: done ? 'saturate(.4)' : undefined,
          border: pending ? '1.5px dashed var(--je-faint)' : undefined,
        }}
      >
        {showImg ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            ref={imgRef}
            src={src!}
            alt={alt}
            loading="lazy"
            onError={() => {
              setFailedSrc(src!);
              onLoadError?.();
            }}
            className="h-full w-full object-cover"
          />
        ) : pending ? null : (
          alt === '' ? (
            <div aria-hidden="true" className="h-full w-full" style={{ background: 'var(--je-thumb)' }} />
          ) : (
            <div role="img" aria-label={alt} className="h-full w-full" style={{ background: 'var(--je-thumb)' }} />
          )
        )}
        {pending && (
          <span
            aria-hidden="true"
            className="absolute inset-0"
            style={{
              background: 'linear-gradient(90deg,transparent,var(--je-faint),transparent)',
              animation: 'je-shimmer 1.4s linear infinite',
            }}
          />
        )}
      </div>
      {done && (
        <span aria-hidden="true" className="absolute inset-0 flex items-center justify-center text-white drop-shadow-[0_1px_2px_rgba(0,0,0,.6)]">
          <Check size={18} strokeWidth={1.7} />
        </span>
      )}
      {done && <span className="je-sr-only">Posted</span>}
      {pending && <span className="je-sr-only">Loading</span>}
      {dur && (
        <span
          className="je-mono absolute bottom-1 left-1 rounded-[5px] px-1 text-[10px] leading-4 text-white"
          style={{ background: 'rgba(0,0,0,.55)' }}
        >
          {dur}
        </span>
      )}
      {platform && <PlatformBadge platform={platform} className="absolute -bottom-1 -right-1" />}
    </div>
  );
}
