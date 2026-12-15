import { useEffect, useState } from 'react';
import { buildOxygenationColorScale, mixRgb, type OxygenationColorScale } from '@/lib/muse/oxygenationColor';

// User's assets hosted in their public Supabase storage bucket.
const BRAIN_LOGO_URL =
  'https://opcwxjbjhtlxoudcwvln.supabase.co/storage/v1/object/public/logos/abrainlogo61.svg';
const MUSE_LOGO_URL =
  'https://opcwxjbjhtlxoudcwvln.supabase.co/storage/v1/object/public/logos/muselogowhite2.png';

interface BrainLogoProps {
  leftLevel: number | null;
  rightLevel: number | null;
  colorRange: number;
  sizePx?: number;
}

function recolorableMaskSvg(source: string): string {
  const document = new DOMParser().parseFromString(source, 'image/svg+xml');
  const root = document.documentElement;
  if (root.tagName.toLowerCase() !== 'svg') throw new Error('Invalid brain SVG');

  document.querySelectorAll('parsererror, text').forEach((node) => node.remove());
  root.setAttribute('fill', 'white');
  root.setAttribute('stroke', 'white');
  document
    .querySelectorAll('path, circle, ellipse, rect, polygon, polyline, line')
    .forEach((node) => {
      node.setAttribute('fill', 'white');
      node.setAttribute('stroke', 'white');
      const style = node.getAttribute('style');
      if (style) {
        node.setAttribute(
          'style',
          style
            .replace(/fill\s*:[^;]+;?/gi, 'fill:white;')
            .replace(/stroke\s*:[^;]+;?/gi, 'stroke:white;')
        );
      }
    });
  return new XMLSerializer().serializeToString(root);
}

function colorStops(scale: OxygenationColorScale): string {
  const left = scale.left.match(/\d+/g)?.map(Number) ?? [99, 102, 241];
  const right = scale.right.match(/\d+/g)?.map(Number) ?? [99, 102, 241];
  const neutral = [99, 102, 241];
  const leftMid = `rgb(${mixRgb(left, neutral, 0.55).join(',')})`;
  const rightMid = `rgb(${mixRgb(neutral, right, 0.55).join(',')})`;
  return `linear-gradient(90deg, ${scale.left} 0%, ${scale.left} 18%, ${leftMid} 36%, ${scale.neutral} 50%, ${rightMid} 64%, ${scale.right} 82%, ${scale.right} 100%)`;
}

// Pulsating brain logo with a soft, live HbO gradient. The SVG is fetched as text and
// converted to a same-origin white mask so the permanent blue/red artwork cannot win.
export function BrainLogo({ leftLevel, rightLevel, colorRange, sizePx = 40 }: BrainLogoProps) {
  const [maskUrl, setMaskUrl] = useState<string | null>(null);
  const scale = buildOxygenationColorScale(
    [leftLevel ?? 0, rightLevel ?? 0],
    colorRange
  );
  const gradient = colorStops(scale);

  useEffect(() => {
    let objectUrl: string | null = null;
    let cancelled = false;
    fetch(BRAIN_LOGO_URL, { mode: 'cors' })
      .then((response) => (response.ok ? response.text() : Promise.reject(new Error(String(response.status)))))
      .then((source) => {
        if (cancelled) return;
        const maskSvg = recolorableMaskSvg(source);
        objectUrl = URL.createObjectURL(new Blob([maskSvg], { type: 'image/svg+xml' }));
        setMaskUrl(objectUrl);
      })
      .catch(() => {
        // A visible raw artwork fallback remains below if the asset cannot be fetched.
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, []);

  return (
    <div
      className="brain-logo-pulse relative"
      style={{ width: sizePx, height: sizePx }}
      title="Brain color follows live left/right HbO oxygenation: blue low, indigo neutral, red high"
    >
      {maskUrl && (
        <div
          className="absolute inset-0"
          style={{
            WebkitMaskImage: `url(${maskUrl})`,
            maskImage: `url(${maskUrl})`,
            WebkitMaskSize: 'contain',
            maskSize: 'contain',
            WebkitMaskRepeat: 'no-repeat',
            maskRepeat: 'no-repeat',
            WebkitMaskPosition: 'center',
            maskPosition: 'center',
            background: gradient,
            transition: 'background 1.2s ease-in-out',
          }}
        />
      )}
      {!maskUrl && (
        <img
          src={BRAIN_LOGO_URL}
          alt="Brain"
          className="absolute inset-0 h-full w-full"
          style={{ objectFit: 'contain' }}
        />
      )}
      <div
        className="brain-logo-glow pointer-events-none absolute -inset-1 rounded-xl"
        style={{
          background: `radial-gradient(circle at 30% 50%, ${scale.left}55, transparent 60%), radial-gradient(circle at 70% 50%, ${scale.right}55, transparent 60%)`,
          transition: 'background 1.2s ease-in-out',
        }}
      />
    </div>
  );
}

interface ConnectButtonProps {
  onClick: () => void;
  disabled?: boolean;
  connecting?: boolean;
  size?: 'lg' | 'sm';
}

// Circular indigo button with the user's white Muse logo centered.
export function ConnectButton({ onClick, disabled, connecting, size = 'lg' }: ConnectButtonProps) {
  const dims = size === 'lg' ? 'h-28 w-28' : 'h-10 w-10';
  const logoSize = size === 'lg' ? 'h-14' : 'h-6';
  return (
    <button
      onClick={onClick}
      disabled={disabled || connecting}
      aria-label="Connect headband"
      className={`group relative inline-flex ${dims} items-center justify-center rounded-full bg-indigo-600 shadow-lg shadow-indigo-900/50 transition-transform hover:scale-105 hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:scale-100`}
    >
      <img src={MUSE_LOGO_URL} alt="Muse" className={`${logoSize} object-contain`} />
      {connecting && (
        <span className="absolute inset-0 animate-spin rounded-full border-4 border-transparent border-t-white/80" />
      )}
      {size === 'lg' && !connecting && (
        <span className="absolute -bottom-8 whitespace-nowrap text-sm font-medium text-slate-300">
          Connect headband
        </span>
      )}
    </button>
  );
}
