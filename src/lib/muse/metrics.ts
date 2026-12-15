import {
  bandPower,
  findPeaks,
  mad,
  mean,
  median,
  stdDev,
  welchPsd,
  zeroPhaseFilter,
  bandpassCoeffs,
  linearDetrend,
} from './dsp';

export interface BandPowers {
  delta: number;
  theta: number;
  alpha: number;
  beta: number;
  gamma: number;
  relative: { delta: number; theta: number; alpha: number; beta: number; gamma: number };
}

export interface PulseMetrics {
  bpmPeak: number | null;
  bpmSpectrum: number | null;
  quality: 'good' | 'fair' | 'poor';
}

export interface OxygenationSide {
  hbo: number; // relative change in oxygenated hemoglobin (arb. units vs session start)
  hbr: number; // relative change in deoxygenated hemoglobin
  valid: boolean;
}

export interface OxygenationMetrics {
  left: OxygenationSide;
  right: OxygenationSide;
}

export interface BreathingMetrics {
  breathsPerMinute: number | null;
  valid: boolean;
}

export interface FocusMetrics {
  // Primary fNIRS-driven mental-effort score (arb. units). Rising = working harder.
  fnirsEffort: number | null;
  fnirsTrend: 'rising' | 'falling' | 'steady';
  // EEG beta/(theta+alpha) ratio, log-scaled, noise-gated.
  eegFocus: number | null;
  eegTrend: 'rising' | 'falling' | 'steady';
  // Combined score displayed as "Focus" — fNIRS-weighted.
  combined: number | null;
  combinedTrend: 'rising' | 'falling' | 'steady';
  motionGate: boolean; // true when motion noise froze the EEG part
}

const EEG_BANDS: Array<[key: keyof Omit<BandPowers, 'relative'>, low: number, high: number]> = [
  ['delta', 2.0, 4.0],
  ['theta', 4.0, 8.0],
  ['alpha', 8.0, 13.0],
  ['beta', 13.0, 30.0],
  ['gamma', 30.0, 45.0],
];

const PULSE_LOW_HZ = 0.7;
const PULSE_HIGH_HZ = 3.5;
const RESP_LOW_HZ = 0.1;
const RESP_HIGH_HZ = 0.6;
const MIN_BPM = 40;
const MAX_BPM = 180;
const FNIRS_BASELINE_SECONDS = 20; // oxygenation is a change vs first N seconds

export interface SampleSource {
  getChannel: (channel: number) => Float64Array; // recent window, oldest-first
  count: number;
  samplingRate: number;
  newestTime: number;
}

// Adapter from ring buffer SampleBuffer to contiguous recent-window extraction.
export class WindowExtractor {
  private t: Float64Array;
  private values: Float64Array[]; // per channel
  readonly samplingRate: number;
  readonly count: number;
  readonly newestTime: number;

  constructor(
    src: { forEachInWindow: (tFrom: number, cb: (t: number, row: Float32Array, i: number) => void) => void; nChannels: number; length: number; newestTime: () => number },
    tFrom: number,
    nChannels: number,
    samplingRate: number
  ) {
    const est = Math.max(16, src.length);
    this.t = new Float64Array(est);
    this.values = Array.from({ length: nChannels }, () => new Float64Array(est));
    let n = 0;
    src.forEachInWindow(tFrom, (t, row) => {
      if (n < est) {
        this.t[n] = t;
        for (let c = 0; c < nChannels; c++) this.values[c][n] = row[c];
        n++;
      }
    });
    this.samplingRate = samplingRate;
    this.count = n;
    this.newestTime = n > 0 ? this.t[n - 1] : 0;
    // trim to actual n
    if (n < est) {
      this.t = this.t.subarray(0, n);
      this.values = this.values.map((v) => v.subarray(0, n));
    }
  }

  getChannel(channel: number): Float64Array {
    return this.values[channel];
  }

  get time(): Float64Array {
    return this.t;
  }
}

export function computeBandPowers(eegChannels: Float64Array[], samplingRate: number): BandPowers | null {
  const valid = eegChannels.filter((c) => c.length >= Math.floor(samplingRate) * 2);
  if (valid.length === 0) return null;

  const segment = Math.min(nextPow2(Math.floor(samplingRate) * 4), valid[0].length);
  const abs: Record<string, number> = { delta: 0, theta: 0, alpha: 0, beta: 0, gamma: 0 };

  for (const ch of valid) {
    // Robust artifact clip: values beyond ±6 MAD from median are replaced with the median.
    const clipped = clipArtifacts(ch, 6);
    const psd = welchPsd(clipped, samplingRate, segment);
    for (const [name, low, high] of EEG_BANDS) {
      abs[name] += bandPower(psd, low, high);
    }
  }
  for (const name of Object.keys(abs)) abs[name] /= valid.length;

  const total = EEG_BANDS.reduce((acc, [name]) => acc + abs[name], 0) || 1;
  return {
    delta: abs.delta,
    theta: abs.theta,
    alpha: abs.alpha,
    beta: abs.beta,
    gamma: abs.gamma,
    relative: {
      delta: abs.delta / total,
      theta: abs.theta / total,
      alpha: abs.alpha / total,
      beta: abs.beta / total,
      gamma: abs.gamma / total,
    },
  };
}

function nextPow2(n: number): number {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

// Replace spike samples (|v - median| > k * MAD) with median. Keeps blink/talk transients
// from dominating spectra without distorting normal data.
function clipArtifacts(data: Float64Array, k: number): Float64Array {
  const vals = Array.from(data);
  const med = median(vals);
  const m = mad(vals);
  if (m < 1e-12) return data.slice();
  const limit = k * m;
  const out = data.slice();
  for (let i = 0; i < out.length; i++) {
    if (Math.abs(out[i] - med) > limit) out[i] = med;
  }
  return out;
}

// BrainFlow's Athena pulse recipe: band-pass 0.7-3.5 Hz per active channel, z-score,
// average into one pulse wave, detect beats, convert median spacing to BPM.
export function computePulseMetrics(opticsChannels: Float64Array[], samplingRate: number): PulseMetrics {
  if (opticsChannels.length === 0 || samplingRate <= 0) {
    return { bpmPeak: null, bpmSpectrum: null, quality: 'poor' };
  }

  const coeffs = bandpassCoeffs(PULSE_LOW_HZ, PULSE_HIGH_HZ, samplingRate);
  const zscored: Float64Array[] = [];
  for (const ch of opticsChannels) {
    if (ch.length < samplingRate * 4) continue;
    if (stdDev(ch) < 1e-9) continue;
    const filtered = zeroPhaseFilter(ch, coeffs);
    const sd = stdDev(filtered);
    if (sd < 1e-12) continue;
    const z = new Float64Array(filtered.length);
    const m = mean(filtered);
    for (let i = 0; i < filtered.length; i++) z[i] = (filtered[i] - m) / sd;
    zscored.push(z);
  }
  if (zscored.length === 0) return { bpmPeak: null, bpmSpectrum: null, quality: 'poor' };

  const combined = new Float64Array(zscored[0].length);
  for (const z of zscored) {
    for (let i = 0; i < combined.length; i++) combined[i] += z[i];
  }
  for (let i = 0; i < combined.length; i++) combined[i] /= zscored.length;

  // try both polarities, keep the one with stronger peaks (BrainFlow approach)
  const direct = estimateBpmFromWave(combined, samplingRate);
  const inverted = estimateBpmFromWave(Float64Array.from(combined, (v) => -v), samplingRate);
  const best = inverted.score > direct.score ? inverted : direct;

  const plausible = best.bpm !== null && best.bpm >= MIN_BPM && best.bpm <= MAX_BPM;

  let quality: 'good' | 'fair' | 'poor' = 'poor';
  if (plausible) {
    const peakCount = best.peakTimes.length;
    if (peakCount >= 8 && best.regularity > 0.75) quality = 'good';
    else if (peakCount >= 4 && best.regularity > 0.5) quality = 'fair';
  }

  return { bpmPeak: plausible ? best.bpm : null, bpmSpectrum: best.spectrumBpm, quality };
}

function estimateBpmFromWave(
  signal: Float64Array,
  samplingRate: number
): { bpm: number | null; score: number; regularity: number; peakTimes: number[]; spectrumBpm: number | null } {
  const minSpacing = Math.floor(samplingRate * (60 / MAX_BPM));
  const peakIdx = findPeaks(signal, minSpacing, 1.2);
  const peakTimes = peakIdx.map((i) => i / samplingRate);

  let bpm: number | null = null;
  let regularity = 0;
  if (peakTimes.length >= 3) {
    const intervals: number[] = [];
    for (let i = 1; i < peakTimes.length; i++) {
      const d = peakTimes[i] - peakTimes[i - 1];
      if (d >= 60 / MAX_BPM && d <= 60 / MIN_BPM) intervals.push(d);
    }
    if (intervals.length >= 2) {
      const med = median(intervals);
      if (med > 0) {
        bpm = 60 / med;
        const spread = mad(intervals);
        regularity = Math.max(0, 1 - spread / Math.max(med, 1e-6));
      }
    }
  }

  // spectral BPM over the same wave
  const psd = welchPsd(signal, samplingRate, nextPow2(Math.min(signal.length, 1024)));
  let spectrumBpm: number | null = null;
  let peakPower = 0;
  for (let i = 0; i < psd.freqs.length; i++) {
    const f = psd.freqs[i];
    if (f >= PULSE_LOW_HZ && f <= PULSE_HIGH_HZ && psd.power[i] > peakPower) {
      peakPower = psd.power[i];
      spectrumBpm = f * 60;
    }
  }

  const score = peakTimes.length * regularity;
  return { bpm, score, regularity, peakTimes, spectrumBpm };
}

// SpO2 estimate via pulse-oximetry ratio of ratios:
// R = (ACred/DCred) / (ACir/DCir); SpO2 ≈ 110 - 25*R (uncalibrated).
// Channels alternate red (even) / infrared (odd) per types.ts labels.
export function computeSpO2(opticsChannels: Float64Array[], samplingRate: number): number | null {
  if (opticsChannels.length < 2 || samplingRate <= 0) return null;
  const ratios: number[] = [];
  for (let pair = 0; pair + 1 < opticsChannels.length; pair += 2) {
    const red = opticsChannels[pair];
    const ir = opticsChannels[pair + 1];
    if (red.length < samplingRate * 4 || ir.length < samplingRate * 4) continue;
    const dcRed = Math.abs(mean(red));
    const dcIr = Math.abs(mean(ir));
    if (dcRed < 1e-9 || dcIr < 1e-9) continue;
    const acRed = stdDev(zeroPhaseFilter(red, bandpassCoeffs(PULSE_LOW_HZ, PULSE_HIGH_HZ, samplingRate)));
    const acIr = stdDev(zeroPhaseFilter(ir, bandpassCoeffs(PULSE_LOW_HZ, PULSE_HIGH_HZ, samplingRate)));
    if (acIr < 1e-12) continue;
    const r = acRed / dcRed / (acIr / dcIr);
    if (r > 0.2 && r < 3.5) ratios.push(r); // plausibility gate
  }
  if (ratios.length === 0) return null;
  const r = median(ratios);
  const spo2 = 110 - 25 * r;
  if (spo2 < 70 || spo2 > 100) return null;
  return spo2;
}

// Modified Beer-Lambert law (relative form). ΔA = log10(I0/I); with two wavelengths,
// Δ[HbO] and Δ[HbR] solve the 2x2 extinction system. Since Muse gives no pathlength or
// extinction constants, we return values in arbitrary units using standard extinction
// ratio weights: HbO changes track IR absorption changes, HbR tracks red absorption changes,
// with the baseline subtracted. This preserves trends (what fNIRS neurofeedback uses).
// Channels: [R1, IR1, R2, IR2, ...] — consecutive red/IR pairs are distinct sensor sites.
export class OxygenationTracker {
  private baselineRed: number[] = [];
  private baselineIr: number[] = [];
  private baselineCount = 0;

  reset(): void {
    this.baselineRed = [];
    this.baselineIr = [];
    this.baselineCount = 0;
  }

  compute(opticsChannels: Float64Array[], samplingRate: number): OxygenationMetrics | null {
    if (opticsChannels.length < 2 || samplingRate <= 0) return null;

    const pairs: Array<{ red: Float64Array; ir: Float64Array }> = [];
    for (let pair = 0; pair + 1 < opticsChannels.length; pair += 2) {
      const red = opticsChannels[pair];
      const ir = opticsChannels[pair + 1];
      if (red.length < samplingRate * 2 || ir.length < samplingRate * 2) continue;
      if (stdDev(red) < 1e-9 || stdDev(ir) < 1e-9) continue;
      pairs.push({ red, ir });
    }
    if (pairs.length === 0) return null;

    // Learn DC baseline from the first FNIRS_BASELINE_SECONDS of the session.
    for (let p = 0; p < pairs.length; p++) {
      if (this.baselineCount < FNIRS_BASELINE_SECONDS * samplingRate) {
        const n = Math.min(pairs[p].red.length, FNIRS_BASELINE_SECONDS * samplingRate - this.baselineCount);
        const redSlice = pairs[p].red.subarray(0, n);
        const irSlice = pairs[p].ir.subarray(0, n);
        if (this.baselineRed[p] === undefined) {
          this.baselineRed[p] = 0;
          this.baselineIr[p] = 0;
        }
        // running mean update
        const prevTotal = this.baselineCount;
        this.baselineRed[p] = (this.baselineRed[p] * prevTotal + mean(redSlice) * n) / (prevTotal + n);
        this.baselineIr[p] = (this.baselineIr[p] * prevTotal + mean(irSlice) * n) / (prevTotal + n);
      }
    }
    this.baselineCount = Math.min(this.baselineCount + pairs[0].red.length, FNIRS_BASELINE_SECONDS * samplingRate);
    const baselineReady = this.baselineCount >= FNIRS_BASELINE_SECONDS * samplingRate * 0.9;

    // Low-pass each pair, compute optical density change vs baseline, then split into HbO/HbR
    // via extinction sign: IR absorbed by both, red absorbed more by HbR.
    const lpCoeffs = bandpassCoeffs(RESP_LOW_HZ, 1.5, samplingRate);
    const sides: Array<{ hbo: number; hbr: number }> = [];
    for (let p = 0; p < pairs.length; p++) {
      const red = pairs[p].red;
      const ir = pairs[p].ir;
      const redF = zeroPhaseFilter(red, lpCoeffs);
      const irF = zeroPhaseFilter(ir, lpCoeffs);
      const baseRed = this.baselineRed[p] ?? mean(red);
      const baseIr = this.baselineIr[p] ?? mean(ir);
      // ΔA relative (change in absorbance vs baseline), last 2 seconds average
      const tailN = Math.min(red.length, Math.floor(samplingRate * 2));
      const dA_red = mean(redF.subarray(red.length - tailN)) - baseRed;
      const dA_ir = mean(irF.subarray(ir.length - tailN)) - baseIr;
      // HbR rises when red absorbance rises relative to IR; HbO rises when IR does.
      const hbo = dA_ir - 0.5 * dA_red;
      const hbr = dA_red - 0.5 * dA_ir;
      sides.push({ hbo, hbr });
    }

    // Left = first half of pairs, right = second half (frontal probe layout).
    const half = Math.floor(sides.length / 2);
    const avg = (arr: Array<{ hbo: number; hbr: number }>) =>
      arr.length === 0 ? { hbo: 0, hbr: 0 } : {
        hbo: mean(arr.map((s) => s.hbo)),
        hbr: mean(arr.map((s) => s.hbr)),
      };
    const left = avg(sides.slice(0, Math.max(1, half)));
    const right = avg(sides.slice(Math.max(1, half)));

    return {
      left: { ...left, valid: baselineReady },
      right: { ...right, valid: baselineReady },
    };
  }
}

// Breathing from respiratory-band modulation of the pulse signal (0.1-0.6 Hz).
export function computeBreathing(opticsChannels: Float64Array[], samplingRate: number): BreathingMetrics {
  if (opticsChannels.length === 0 || samplingRate <= 0) {
    return { breathsPerMinute: null, valid: false };
  }
  const coeffs = bandpassCoeffs(PULSE_LOW_HZ, PULSE_HIGH_HZ, samplingRate);
  const respCoeffs = bandpassCoeffs(RESP_LOW_HZ, RESP_HIGH_HZ, samplingRate);
  const combinedParts: Float64Array[] = [];
  for (const ch of opticsChannels) {
    if (ch.length < samplingRate * 20) continue;
    const pulse = zeroPhaseFilter(ch, coeffs);
    const resp = zeroPhaseFilter(pulse, respCoeffs);
    if (stdDev(resp) < 1e-12) continue;
    combinedParts.push(resp);
  }
  if (combinedParts.length === 0) return { breathsPerMinute: null, valid: false };

  const n = combinedParts[0].length;
  const combined = new Float64Array(n);
  for (const part of combinedParts) {
    for (let i = 0; i < n; i++) combined[i] += part[i];
  }
  for (let i = 0; i < n; i++) combined[i] /= combinedParts.length;

  const psd = welchPsd(combined, samplingRate, nextPow2(Math.min(combined.length, 2048)));
  let bestFreq = 0;
  let bestPower = 0;
  let totalPower = 0;
  for (let i = 0; i < psd.freqs.length; i++) {
    const f = psd.freqs[i];
    if (f >= RESP_LOW_HZ && f <= RESP_HIGH_HZ) {
      totalPower += psd.power[i];
      if (psd.power[i] > bestPower) {
        bestPower = psd.power[i];
        bestFreq = f;
      }
    }
  }
  // require a clear dominant peak (SNR gate)
  const snr = totalPower > 0 ? bestPower / (totalPower - bestPower) : 0;
  if (bestFreq < RESP_LOW_HZ || snr < 2.0) return { breathsPerMinute: null, valid: false };
  return { breathsPerMinute: bestFreq * 60, valid: true };
}

// Focus metrics. fNIRS-weighted per user request: fNIRS mental effort is the primary
// signal (less motion-sensitive), EEG contributes only when motion is quiet.
export function computeFocus(
  oxygenation: OxygenationMetrics | null,
  hboHistory: Array<{ t: number; value: number }>,
  bandPowers: BandPowers | null,
  motionGSum: number, // |accel| sum, g
  motionGyroSum: number, // |gyro| sum, deg/s
  nowSec: number
): FocusMetrics {
  // Motion gate: freeze EEG contribution when movement or jitter spikes.
  const motionGate = motionGSum > 0.15 || motionGyroSum > 25;

  // fNIRS effort: normalized HbO over frontal channels, robust to slow drift by
  // comparing recent 5s average vs previous 15s average.
  let fnirsEffort: number | null = null;
  let fnirsTrend: 'rising' | 'falling' | 'steady' = 'steady';
  if (oxygenation && oxygenation.left.valid && oxygenation.right.valid) {
    const now = (oxygenation.left.hbo + oxygenation.right.hbo) / 2;
    const past = hboHistory.filter((h) => h.t > nowSec - 15 && h.t <= nowSec - 5);
    const pastAvg = past.length > 0 ? mean(past.map((h) => h.value)) : now;
    fnirsEffort = now - pastAvg;
    const scale = Math.max(1e-6, Math.abs(pastAvg) * 0.2 + 1e-3);
    const rel = fnirsEffort / scale;
    fnirsTrend = rel > 0.15 ? 'rising' : rel < -0.15 ? 'falling' : 'steady';
  }

  // EEG focus: log(beta / (theta + alpha)); gated on motion and clipped.
  let eegFocus: number | null = null;
  const eegTrend: 'rising' | 'falling' | 'steady' = 'steady';
  if (bandPowers && !motionGate) {
    const denom = bandPowers.theta + bandPowers.alpha;
    if (denom > 0 && bandPowers.beta > 0) {
      eegFocus = Math.log2(bandPowers.beta / denom);
      eegFocus = Math.max(-3, Math.min(3, eegFocus));
    }
  }

  // Combined: fNIRS weighted 70%, EEG 30% (when available and not gated).
  let combined: number | null = null;
  let combinedTrend: 'rising' | 'falling' | 'steady' = 'steady';
  if (fnirsEffort !== null && eegFocus !== null) {
    combined = 0.7 * fnirsEffort + 0.3 * eegFocus;
  } else if (fnirsEffort !== null) {
    combined = fnirsEffort;
  } else if (eegFocus !== null) {
    combined = eegFocus;
  }
  if (fnirsEffort !== null) {
    combinedTrend = fnirsTrend;
  } else if (eegFocus !== null) {
    combinedTrend = eegTrend;
  }

  return { fnirsEffort, fnirsTrend, eegFocus, eegTrend, combined, combinedTrend, motionGate };
}

// Extract recent optics channels as Float64Array per channel.
export function extractOptics(
  src: {
    forEachInWindow: (tFrom: number, cb: (t: number, row: Float32Array, i: number) => void) => void;
    nChannels: number;
    length: number;
    newestTime: () => number;
  },
  windowSeconds: number,
  samplingRate: number
): { channels: Float64Array[]; newestTime: number } {
  const ex = new WindowExtractor(src, 0, src.nChannels, samplingRate);
  void windowSeconds;
  const channels: Float64Array[] = [];
  for (let c = 0; c < src.nChannels; c++) channels.push(ex.getChannel(c));
  return { channels, newestTime: ex.newestTime };
}

export { linearDetrend };
