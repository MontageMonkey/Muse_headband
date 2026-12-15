import type { ReactNode } from 'react';
import { useEffect, useRef } from 'react';
import { TrendingDown, TrendingUp, Minus } from 'lucide-react';

export function MetricCard({
  label,
  value,
  unit,
  sub,
  tone = 'default',
}: {
  label: string;
  value: string;
  unit?: string;
  sub?: ReactNode;
  tone?: 'default' | 'good' | 'warn' | 'muted';
}) {
  const toneClass =
    tone === 'good'
      ? 'border-emerald-500/40 bg-emerald-500/10'
      : tone === 'warn'
        ? 'border-amber-500/40 bg-amber-500/10'
        : tone === 'muted'
          ? 'border-slate-800 bg-slate-900/50 opacity-60'
          : 'border-slate-800 bg-slate-900/50';
  return (
    <div className={`rounded-xl border px-4 py-3 ${toneClass}`}>
      <div className="text-xs font-medium uppercase tracking-wide text-slate-400">{label}</div>
      <div className="mt-1 flex items-baseline gap-1">
        <span className="text-2xl font-semibold tabular-nums text-slate-100">{value}</span>
        {unit && <span className="text-xs text-slate-400">{unit}</span>}
      </div>
      {sub && <div className="mt-0.5 text-xs text-slate-500">{sub}</div>}
    </div>
  );
}

export function TrendArrow({ trend }: { trend: 'rising' | 'falling' | 'steady' }) {
  if (trend === 'rising')
    return (
      <span className="inline-flex items-center gap-1 text-emerald-400">
        <TrendingUp className="h-4 w-4" /> rising
      </span>
    );
  if (trend === 'falling')
    return (
      <span className="inline-flex items-center gap-1 text-red-400">
        <TrendingDown className="h-4 w-4" /> falling
      </span>
    );
  return (
    <span className="inline-flex items-center gap-1 text-slate-400">
      <Minus className="h-4 w-4" /> steady
    </span>
  );
}

// Slow line chart for the focus trend (values updated ~1/s, drawn on canvas).
export function FocusTrendChart({
  history,
  className,
}: {
  history: Array<{ t: number; value: number }>;
  className?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const historyRef = useRef(history);
  historyRef.current = history;

  useEffect(() => {
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const dpr = window.devicePixelRatio || 1;
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
        canvas.width = width * dpr;
        canvas.height = height * dpr;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#0b1220';
      ctx.fillRect(0, 0, width, height);

      const data = historyRef.current;
      if (data.length < 2) {
        ctx.fillStyle = '#64748b';
        ctx.font = '12px ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.fillText('collecting…', width / 2, height / 2);
        return;
      }

      // last 120 s
      const now = data[data.length - 1].t;
      const tFrom = now - 120;
      const visible = data.filter((d) => d.t >= tFrom);
      if (visible.length < 2) return;
      const values = visible.map((d) => d.value);
      let min = Math.min(...values);
      let max = Math.max(...values);
      if (max - min < 0.4) {
        const mid = (max + min) / 2;
        min = mid - 0.2;
        max = mid + 0.2;
      }
      const pad = (max - min) * 0.15;
      min -= pad;
      max += pad;

      const margin = { left: 8, right: 8, top: 10, bottom: 8 };
      const plotW = width - margin.left - margin.right;
      const plotH = height - margin.top - margin.bottom;

      // zero line
      if (min < 0 && max > 0) {
        const y0 = margin.top + ((max - 0) / (max - min)) * plotH;
        ctx.strokeStyle = 'rgba(148,163,184,0.25)';
        ctx.beginPath();
        ctx.moveTo(margin.left, y0);
        ctx.lineTo(width - margin.right, y0);
        ctx.stroke();
      }

      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2;
      ctx.beginPath();
      visible.forEach((d, i) => {
        const x = margin.left + ((d.t - tFrom) / 120) * plotW;
        const y = margin.top + ((max - d.value) / (max - min)) * plotH;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();

      // current value dot
      const last = visible[visible.length - 1];
      const lx = margin.left + ((last.t - tFrom) / 120) * plotW;
      const ly = margin.top + ((max - last.value) / (max - min)) * plotH;
      ctx.fillStyle = '#38bdf8';
      ctx.beginPath();
      ctx.arc(lx, ly, 4, 0, Math.PI * 2);
      ctx.fill();
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);

  return <canvas ref={canvasRef} className={className} style={{ display: 'block', width: '100%', height: '100%' }} />;
}

export function BandPowerBars({
  bands,
}: {
  bands: { delta: number; theta: number; alpha: number; beta: number; gamma: number; relative: { delta: number; theta: number; alpha: number; beta: number; gamma: number } };
}) {
  const entries: Array<[string, number, number, string]> = [
    ['Delta', bands.delta, bands.relative.delta, '#818cf8'],
    ['Theta', bands.theta, bands.relative.theta, '#38bdf8'],
    ['Alpha', bands.alpha, bands.relative.alpha, '#4ade80'],
    ['Beta', bands.beta, bands.relative.beta, '#fbbf24'],
    ['Gamma', bands.gamma, bands.relative.gamma, '#f472b6'],
  ];
  const maxAbs = Math.max(...entries.map(([, abs]) => abs), 1e-9);
  return (
    <div className="space-y-2">
      {entries.map(([name, abs, rel, color]) => (
        <div key={name} className="flex items-center gap-3">
          <span className="w-14 text-xs font-medium text-slate-300">{name}</span>
          <div className="h-3 flex-1 overflow-hidden rounded-full bg-slate-800">
            <div
              className="h-full rounded-full transition-[width] duration-700"
              style={{ width: `${Math.max(2, (abs / maxAbs) * 100)}%`, backgroundColor: color }}
            />
          </div>
          <span className="w-14 text-right text-xs tabular-nums text-slate-400">
            {(rel * 100).toFixed(1)}%
          </span>
        </div>
      ))}
    </div>
  );
}

export function OxygenationBars({
  oxygenation,
  colorRange,
}: {
  oxygenation: { left: { hbo: number; hbr: number; valid: boolean }; right: { hbo: number; hbr: number; valid: boolean } } | null;
  colorRange: number;
}) {
  if (!oxygenation || !oxygenation.left.valid) {
    return (
      <p className="text-xs text-slate-500">
        Building baseline… (~20 s after stream start) then shows left/right oxygenation changes.
      </p>
    );
  }
  const sides: Array<[string, { hbo: number; hbr: number }]> = [
    ['Left', oxygenation.left],
    ['Right', oxygenation.right],
  ];
  const maxAbs = Math.max(colorRange, 0.0025);
  return (
    <div className="grid grid-cols-2 gap-4">
      {sides.map(([name, s]) => (
        <div key={name}>
          <div className="mb-1 text-xs font-medium text-slate-300">{name} hemisphere</div>
          {(
            [
              ['HbO', s.hbo, '#f87171'],
              ['HbR', s.hbr, '#38bdf8'],
            ] as Array<[string, number, string]>
          ).map(([label, v, color]) => (
            <div key={label} className="mb-1.5 flex items-center gap-2">
              <span className="w-8 text-xs text-slate-400">{label}</span>
              <div className="relative h-3 flex-1 rounded-full bg-slate-800">
                <div
                  className="absolute top-0 h-full rounded-full transition-all duration-700"
                  style={{
                    backgroundColor: color,
                    left: v >= 0 ? '50%' : `${50 - (Math.abs(v) / maxAbs) * 50}%`,
                    width: `${(Math.abs(v) / maxAbs) * 50}%`,
                  }}
                />
                <div className="absolute left-1/2 top-0 h-full w-px bg-slate-600" />
              </div>
              <span className="w-12 text-right text-xs tabular-nums text-slate-400">
                {v >= 0 ? '+' : ''}
                {v.toFixed(3)}
              </span>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
