// Focus Wave: a momentum-style smoothed focus curve.
//
// Behavior: when the live focus score is positive the wave rises; when negative it
// falls. Each rise/fall segment lasts a minimum of MIN_SEGMENT_SECONDS and follows an
// S-shaped (sigmoid) progress curve — slow start, fast middle, flattened end — so the
// plotted line never zigzags.
//
// Two refinements keep the curve sinuous:
// - After the minimum duration, if the direction is unchanged the wave keeps moving in
//   the same direction but at a much slower rate (CONTINUATION_TRAVEL per segment)
//   instead of re-aiming at the far bound, which made it level off.
// - When the direction changes, the first EASE_IN_SECONDS of the new segment gently
//   ease into the slope: a soft gate ramps the progress up from ~flat.

export const MIN_SEGMENT_SECONDS = 6;
export const EASE_IN_SECONDS = 3;
// Total travel (fraction of the -1..1 range) of a same-direction continuation segment.
// Much smaller than a fresh direction-change segment (which spans up to the full range).
export const CONTINUATION_TRAVEL = 0.12;

export interface WavePoint {
  t: number; // seconds
  value: number;
}

interface WaveSegment {
  startTime: number;
  duration: number; // >= MIN_SEGMENT_SECONDS
  startValue: number;
  endValue: number;
  direction: 1 | -1;
  easeIn: boolean; // gently ramp into the slope over EASE_IN_SECONDS
}

// Sigmoid-shaped ease-in-out used for segment progress. Symmetric: f(0)=0, f(1)=1,
// flat at both ends.
function sigmoidEase(u: number): number {
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  // logistic mapped to [0,1]; k controls steepness (higher = more S-like)
  const k = 6;
  const s = 1 / (1 + Math.exp(-k * (u - 0.5)));
  const s0 = 1 / (1 + Math.exp(-k * (0 - 0.5)));
  const s1 = 1 / (1 + Math.exp(-k * (1 - 0.5)));
  return (s - s0) / (s1 - s0);
}

// Monotonic 0→1 ramp over the segment's first EASE_IN_SECONDS; multiplication by this
// keeps the start of a direction change nearly flat, then hands over to the sigmoid.
function easeInGate(elapsedSec: number): number {
  return sigmoidEase(Math.min(1, Math.max(0, elapsedSec / EASE_IN_SECONDS)));
}

function segmentValue(seg: WaveSegment, t: number): number {
  const elapsed = t - seg.startTime;
  const u = Math.min(1, Math.max(0, elapsed / seg.duration));
  const progress = seg.easeIn
    ? sigmoidEase(u) * easeInGate(elapsed)
    : sigmoidEase(u);
  return seg.startValue + (seg.endValue - seg.startValue) * progress;
}

export class FocusWave {
  private segments: WaveSegment[] = [];
  private currentValue = 0;
  private lastTime: number | null = null;

  reset(): void {
    this.segments = [];
    this.currentValue = 0;
    this.lastTime = null;
  }

  // Called ~1 Hz with the combined focus score.
  update(focusScore: number | null, nowSec: number): void {
    if (focusScore === null) return;

    const direction: 1 | -1 = focusScore >= 0 ? 1 : -1;
    const last = this.segments[this.segments.length - 1];

    if (!last) {
      this.pushSegment(nowSec, this.currentValue, direction, false);
      this.lastTime = nowSec;
      return;
    }

    this.currentValue = segmentValue(last, nowSec);

    const directionChanged = direction !== last.direction;
    const minDurationMet = nowSec - last.startTime >= MIN_SEGMENT_SECONDS;

    if (directionChanged && minDurationMet) {
      // New direction: ease in gently over the first few seconds, then follow the
      // sigmoid toward the far bound.
      this.pushSegment(nowSec, this.currentValue, direction, true);
    } else if (!directionChanged && minDurationMet) {
      // Same direction past the minimum: keep drifting, but much slower, and stay
      // within the -1..1 band.
      const target = direction === 1
        ? Math.min(1, this.currentValue + CONTINUATION_TRAVEL)
        : Math.max(-1, this.currentValue - CONTINUATION_TRAVEL);
      this.segments.push({
        startTime: nowSec,
        duration: MIN_SEGMENT_SECONDS,
        startValue: this.currentValue,
        endValue: target,
        direction,
        easeIn: false,
      });
    }
    // If direction changed but the minimum duration has not elapsed, keep the current
    // segment (this enforces the minimum X-second rise/fall).

    if (this.segments.length > 600) this.segments = this.segments.slice(-300);
    this.lastTime = nowSec;
  }

  private pushSegment(startTime: number, fromValue: number, direction: 1 | -1, easeIn: boolean): void {
    this.segments.push({
      startTime,
      duration: MIN_SEGMENT_SECONDS,
      startValue: fromValue,
      endValue: direction === 1 ? 1 : -1,
      direction,
      easeIn,
    });
  }

  // Sample the wave as a series of points over the last `windowSeconds`.
  sample(windowSeconds: number, points: number): WavePoint[] {
    const out: WavePoint[] = [];
    const now = this.lastTime ?? 0;
    const tFrom = now - windowSeconds;
    for (let i = 0; i < points; i++) {
      const t = tFrom + (windowSeconds * i) / (points - 1);
      out.push({ t, value: this.valueAt(t) });
    }
    return out;
  }

  private valueAt(t: number): number {
    if (this.segments.length === 0) return 0;
    if (t <= this.segments[0].startTime) return this.segments[0].startValue;
    for (let i = this.segments.length - 1; i >= 0; i--) {
      const seg = this.segments[i];
      if (t >= seg.startTime) return segmentValue(seg, t);
    }
    return this.segments[0].startValue;
  }

  get current(): number {
    return this.currentValue;
  }
}
