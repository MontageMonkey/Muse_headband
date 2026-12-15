// Per-sensor signal-quality analysis, modeled on BrainFlow's SignalQualityFlags
// (GOOD / NONFINITE / CLIPPED / FLATLINE) and its railed-percentage measure, plus
// Muse community practice for contact heuristics.
//
// The point is to distinguish a headband that is streaming from one that is actually
// on a head: packets arrive either way. Off-head EEG is typically flatlined; a loose
// fit is extremely noisy; a pressed/saturated sensor rails. Optics off-head returns
// almost no light (near-zero counts) or saturates.

import { stdDev } from './dsp';

export type QualityState = 'no-signal' | 'poor' | 'good';

export interface EegChannelQuality {
  state: QualityState;
  // diagnostics, in microvolts
  std: number;
  railedPct: number;
  flatline: boolean;
  clipped: boolean;
}

export interface OpticsSideQuality {
  state: QualityState;
  // diagnostics
  meanLevel: number;
  saturatedPct: number;
  pulseWobble: boolean;
}

// ---- Tunable thresholds (microvolts unless noted). Likely need a tuning pass
// against real hardware; all in one place for that reason.

// Flatline: std below this means the channel carries no meaningful signal.
export const EEG_FLATLINE_STD_UV = 1.5;
// Excessive noise: std above this means loose fit / hair / EMG dominating.
export const EEG_NOISY_STD_UV = 90;
// Clipped: fraction of samples within EEG_CLIP_NEAR_MIDPOINT_UV of the amplifier
// rails (14-bit ADC midpoint ±(8192-ε)·scale → ±~725 mV, i.e. ±725 µV here).
export const EEG_RAIL_LIMIT_UV = 700;
export const EEG_RAILED_PCT_MAX = 5; // percent of samples at/over the rail
// Window analyzed per tick.
export const EEG_QUALITY_WINDOW_SECONDS = 6;

// Optics: 20-bit counts. Off-head gives near-zero light return; saturated sensors pin
// near the top of the range.
export const OPTICS_MIN_LIGHT_RETURN = 50_000;
export const OPTICS_SATURATION_LEVEL = 1_000_000;
export const OPTICS_SATURATION_PCT_MAX = 10; // percent of samples saturated

export function assessEegChannel(
  data: Float64Array, // recent samples, oldest-first, µV
  samplingRate: number
): EegChannelQuality | null {
  const n = Math.floor(EEG_QUALITY_WINDOW_SECONDS * samplingRate);
  if (data.length < Math.min(n, Math.floor(samplingRate * 2))) return null;

  const recent = data.subarray(Math.max(0, data.length - n));
  const std = stdDev(recent);

  let railed = 0;
  for (let i = 0; i < recent.length; i++) {
    if (Math.abs(recent[i]) >= EEG_RAIL_LIMIT_UV) railed++;
  }
  const railedPct = (railed / recent.length) * 100;

  let state: QualityState;
  if (std < EEG_FLATLINE_STD_UV) {
    state = 'no-signal';
  } else if (railedPct > EEG_RAILED_PCT_MAX || std > EEG_NOISY_STD_UV) {
    state = 'poor';
  } else {
    state = 'good';
  }
  return { state, std, railedPct, flatline: std < EEG_FLATLINE_STD_UV, clipped: railedPct > EEG_RAILED_PCT_MAX };
}

// Optics come in red/IR pairs per sensor site (even index = red, odd = IR). Each side
// of the head has several sites; assess the mean light return across its sites.
export function assessOpticsSide(
  channels: Float64Array[], // ALL optics channels for the recent window
  siteIndices: number[], // channel indices belonging to this hemisphere
  samplingRate: number
): OpticsSideQuality | null {
  if (siteIndices.length === 0 || samplingRate <= 0) return null;
  const minLen = Math.min(...siteIndices.map((i) => channels[i]?.length ?? 0));
  if (minLen < samplingRate * 4) return null;

  let totalMean = 0;
  let totalSat = 0;
  let counted = 0;
  for (const idx of siteIndices) {
    const ch = channels[idx];
    if (!ch || ch.length === 0) continue;
    let sum = 0;
    let sat = 0;
    for (let i = 0; i < ch.length; i++) {
      sum += ch[i];
      if (ch[i] >= OPTICS_SATURATION_LEVEL) sat++;
    }
    totalMean += sum / ch.length;
    totalSat += (sat / ch.length) * 100;
    counted++;
  }
  if (counted === 0) return null;
  const meanLevel = totalMean / counted;
  const saturatedPct = totalSat / counted;

  // Heartbeat-rate wobble: pulse-band std on the channel mean must be non-trivial
  // relative to its DC level (a dead sensor gives a flat constant value).
  const pulseWobble = opticsHasPulse(channels, siteIndices, samplingRate);

  let state: QualityState;
  if (meanLevel < OPTICS_MIN_LIGHT_RETURN || saturatedPct > OPTICS_SATURATION_PCT_MAX) {
    state = 'no-signal';
  } else if (!pulseWobble) {
    state = 'poor';
  } else {
    state = 'good';
  }
  return { state, meanLevel, saturatedPct, pulseWobble };
}

function opticsHasPulse(channels: Float64Array[], siteIndices: number[], samplingRate: number): boolean {
  // Average the sites' channels (cheap 1 Hz check): enough residual wobble in the
  // pulse band means blood flow is being sensed. Simple successive-difference energy
  // in a band-passed copy would be more exact; this heuristic is deliberately cheap.
  const len = Math.min(...siteIndices.map((i) => channels[i].length));
  if (len < samplingRate * 8) return false;
  const n = Math.min(len, Math.floor(samplingRate * 10));
  const acc = new Float64Array(n);
  for (const idx of siteIndices) {
    const ch = channels[idx];
    for (let i = 0; i < n; i++) acc[i] += ch[ch.length - n + i] / siteIndices.length;
  }
  // zero-mean, then look at slow-changing energy (respiratory/pulse band proxy)
  let m = 0;
  for (let i = 0; i < n; i++) m += acc[i];
  m /= n;
  let diffEnergy = 0;
  for (let i = 1; i < n; i++) diffEnergy += (acc[i] - acc[i - 1]) * (acc[i] - acc[i - 1]);
  const stdAcc = Math.sqrt(diffEnergy / (n - 1));
  const dc = Math.abs(m) || 1;
  // relative fluctuation over ~1/64 s steps: on-head pulse gives >~1e-4 relative jitter
  return stdAcc / dc > 1e-4;
}
