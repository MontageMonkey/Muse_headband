import { useEffect, useRef } from 'react';

export interface LineSeries {
  buffer: SampleBufferLike;
  channel: number;
  color: string;
  label: string;
  scale?: number; // multiply values before drawing
  offset?: number; // vertical offset per series in units of amplitude window
}

export interface SampleBufferLike {
  length: number;
  newestTime: () => number;
  forEachInWindow: (tFrom: number, cb: (t: number, row: Float32Array, index: number) => void) => void;
  minMaxInWindow: (tFrom: number, channel: number) => { min: number; max: number };
}

interface MultiTraceChartProps {
  buffers: Array<{ buffer: SampleBufferLike; channel: number; color: string; label: string; autoScale?: boolean }>;
  windowSeconds: number;
  paused: boolean;
  units?: string;
  className?: string;
  zeroLine?: boolean;
}

// High-frequency multi-trace oscilloscope-style chart drawn on canvas.
// Redraws on requestAnimationFrame while not paused; ignores React re-renders.
export function MultiTraceChart({
  buffers,
  windowSeconds,
  paused,
  units,
  className,
  zeroLine = false,
}: MultiTraceChartProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const buffersRef = useRef(buffers);
  buffersRef.current = buffers;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  useEffect(() => {
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const canvas = canvasRef.current;
      if (!canvas || pausedRef.current) return;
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

      const bs = buffersRef.current;
      const live = bs.length > 0 ? bs[0].buffer : null;
      if (!live || live.length === 0) {
        ctx.fillStyle = '#0b1220';
        ctx.fillRect(0, 0, width, height);
        ctx.fillStyle = '#64748b';
        ctx.font = '12px ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.fillText('waiting for data…', width / 2, height / 2);
        return;
      }

      const newest = live.newestTime();
      const tFrom = newest - windowSeconds;
      const span = windowSeconds;
      const margin = { left: 8, right: 8, top: 8, bottom: 8 };
      const plotW = width - margin.left - margin.right;
      const plotH = height - margin.top - margin.bottom;
      const n = bs.length;
      const laneH = plotH / n;

      ctx.fillStyle = '#0b1220';
      ctx.fillRect(0, 0, width, height);

      // grid
      ctx.strokeStyle = 'rgba(148,163,184,0.12)';
      ctx.lineWidth = 1;
      for (let s = 0; s <= 4; s++) {
        const x = margin.left + (plotW * s) / 4;
        ctx.beginPath();
        ctx.moveTo(x, margin.top);
        ctx.lineTo(x, margin.top + plotH);
        ctx.stroke();
      }

      bs.forEach((series, i) => {
        const yTop = margin.top + i * laneH;
        const mid = yTop + laneH / 2;

        // lane separators
        if (i > 0) {
          ctx.strokeStyle = 'rgba(148,163,184,0.15)';
          ctx.beginPath();
          ctx.moveTo(margin.left, yTop);
          ctx.lineTo(width - margin.right, yTop);
          ctx.stroke();
        }

        const { min, max } = series.buffer.minMaxInWindow(tFrom, series.channel);
        let halfRange = Math.max(Math.abs(min), Math.abs(max), 1e-6) * 1.15;
        if (!isFinite(halfRange) || halfRange <= 0) halfRange = 1;

        const toXY = (t: number, v: number): [number, number] => {
          const x = margin.left + ((t - tFrom) / span) * plotW;
          const y = mid - (v / halfRange) * (laneH / 2 - 4);
          return [x, y];
        };

        if (zeroLine) {
          ctx.strokeStyle = 'rgba(148,163,184,0.2)';
          ctx.beginPath();
          const [x0, y0] = toXY(tFrom, 0);
          ctx.moveTo(x0, y0);
          const [x1, y1] = toXY(newest, 0);
          ctx.lineTo(x1, y1);
          ctx.stroke();
        }

        ctx.strokeStyle = series.color;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        let started = false;
        let lastX = -1;
        series.buffer.forEachInWindow(tFrom, (t, row) => {
          const value = row[series.channel];
          const [x, y] = toXY(t, value);
          if (!started || x - lastX > 0.75) {
            if (!started) {
              ctx.moveTo(x, y);
              started = true;
            } else {
              ctx.lineTo(x, y);
            }
            lastX = x;
          }
        });
        ctx.stroke();

        // label
        ctx.fillStyle = series.color;
        ctx.font = '600 11px ui-monospace, monospace';
        ctx.textAlign = 'left';
        ctx.fillText(series.label, margin.left + 4, yTop + 13);
      });

      // units badge
      if (units) {
        ctx.fillStyle = 'rgba(148,163,184,0.7)';
        ctx.font = '10px ui-monospace, monospace';
        ctx.textAlign = 'right';
        ctx.fillText(units, width - margin.right, margin.top + 11);
      }
    };

    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [windowSeconds, units, zeroLine]);

  return <canvas ref={canvasRef} className={className} style={{ display: 'block', width: '100%', height: '100%' }} />;
}

interface GroupedTraceChartProps {
  buffer: SampleBufferLike | null;
  // channel indices within the buffer, drawn together on one shared scale
  channels: Array<{ channel: number; color: string; label: string }>;
  windowSeconds: number;
  paused: boolean;
  className?: string;
}

// One chart, several traces sharing a single scale, so relative amplitudes between
// channels stay honest (unlike one-lane-per-trace charts). Used per optics group.
export function GroupedTraceChart({ buffer, channels, windowSeconds, paused, className }: GroupedTraceChartProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const bufferRef = useRef(buffer);
  bufferRef.current = buffer;
  const channelsRef = useRef(channels);
  channelsRef.current = channels;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  useEffect(() => {
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const canvas = canvasRef.current;
      if (!canvas || pausedRef.current) return;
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

      const buf = bufferRef.current;
      const chans = channelsRef.current;
      ctx.fillStyle = '#0b1220';
      ctx.fillRect(0, 0, width, height);

      if (!buf || buf.length === 0) {
        ctx.fillStyle = '#64748b';
        ctx.font = '12px ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.fillText('waiting for data…', width / 2, height / 2);
        return;
      }

      const newest = buf.newestTime();
      const tFrom = newest - windowSeconds;
      const margin = { left: 8, right: 8, top: 8, bottom: 8 };
      const plotW = width - margin.left - margin.right;
      const plotH = height - margin.top - margin.bottom;
      const mid = margin.top + plotH / 2;

      // shared scale across all channels in this group
      let halfRange = 1e-6;
      for (const c of chans) {
        const { min, max } = buf.minMaxInWindow(tFrom, c.channel);
        halfRange = Math.max(halfRange, Math.abs(min), Math.abs(max));
      }
      halfRange = halfRange * 1.15;
      if (!isFinite(halfRange) || halfRange <= 0) halfRange = 1;

      const toXY = (t: number, v: number): [number, number] => {
        const x = margin.left + ((t - tFrom) / windowSeconds) * plotW;
        const y = mid - (v / halfRange) * (plotH / 2 - 6);
        return [x, y];
      };

      ctx.strokeStyle = 'rgba(148,163,184,0.2)';
      ctx.beginPath();
      ctx.moveTo(margin.left, mid);
      ctx.lineTo(width - margin.right, mid);
      ctx.stroke();

      for (const c of chans) {
        ctx.strokeStyle = c.color;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        let started = false;
        let lastX = -1;
        buf.forEachInWindow(tFrom, (t, row) => {
          const [x, y] = toXY(t, row[c.channel]);
          if (!started || x - lastX > 0.75) {
            if (!started) {
              ctx.moveTo(x, y);
              started = true;
            } else {
              ctx.lineTo(x, y);
            }
            lastX = x;
          }
        });
        ctx.stroke();
      }

      // legend
      ctx.font = '600 10px ui-monospace, monospace';
      ctx.textAlign = 'left';
      let lx = margin.left + 4;
      for (const c of chans) {
        ctx.fillStyle = c.color;
        ctx.fillText(c.label, lx, margin.top + 11);
        lx += ctx.measureText(c.label).width + 10;
      }
    };

    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [windowSeconds]);

  return <canvas ref={canvasRef} className={className} style={{ display: 'block', width: '100%', height: '100%' }} />;
}

export interface MotionBufferLike {
  length: number;
  newestTime: () => number;
  forEachInWindow: (tFrom: number, cb: (t: number, index: number) => void) => void;
  accelAt: (index: number, axis: number) => number;
  gyroAt: (index: number, axis: number) => number;
}

interface MotionChartProps {
  buffer: MotionBufferLike | null;
  windowSeconds: number;
  paused: boolean;
  className?: string;
}

const AXIS_COLORS = ['#38bdf8', '#4ade80', '#fbbf24'];

export function MotionChart({ buffer, windowSeconds, paused, className }: MotionChartProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const bufferRef = useRef(buffer);
  bufferRef.current = buffer;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  useEffect(() => {
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const canvas = canvasRef.current;
      if (!canvas || pausedRef.current) return;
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

      const buf = bufferRef.current;
      ctx.fillStyle = '#0b1220';
      ctx.fillRect(0, 0, width, height);

      if (!buf || buf.length === 0) {
        ctx.fillStyle = '#64748b';
        ctx.font = '12px ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.fillText('waiting for data…', width / 2, height / 2);
        return;
      }

      const newest = buf.newestTime();
      const tFrom = newest - windowSeconds;
      const margin = { left: 8, right: 8, top: 8, bottom: 8 };
      const plotW = width - margin.left - margin.right;
      const plotH = height - margin.top - margin.bottom;
      const mid = margin.top + plotH / 2;

      // fixed scale: accel in g (±2), gyro in deg/s (±250) compressed into the same lane
      const toXY = (t: number, vAccel: number, vGyro: number): [number, number] => {
        const x = margin.left + ((t - tFrom) / windowSeconds) * plotW;
        const a = (vAccel / 2) * (plotH / 2 - 4);
        const g = (vGyro / 250) * (plotH / 2 - 4);
        const y = mid - a - g;
        return [x, y];
      };

      ctx.strokeStyle = 'rgba(148,163,184,0.2)';
      ctx.beginPath();
      ctx.moveTo(margin.left, mid);
      ctx.lineTo(width - margin.right, mid);
      ctx.stroke();

      for (let axis = 0; axis < 3; axis++) {
        ctx.strokeStyle = AXIS_COLORS[axis];
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        let started = false;
        buf.forEachInWindow(tFrom, (t: number, index: number) => {
          const [x, y] = toXY(t, buf.accelAt(index, axis), buf.gyroAt(index, axis));
          if (!started) {
            ctx.moveTo(x, y);
            started = true;
          } else {
            ctx.lineTo(x, y);
          }
        });
        ctx.stroke();
      }

      ctx.fillStyle = 'rgba(148,163,184,0.7)';
      ctx.font = '10px ui-monospace, monospace';
      ctx.textAlign = 'right';
      ctx.fillText('accel (g) + gyro', width - margin.right, margin.top + 11);
    };

    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [windowSeconds]);

  return <canvas ref={canvasRef} className={className} style={{ display: 'block', width: '100%', height: '100%' }} />;
}
