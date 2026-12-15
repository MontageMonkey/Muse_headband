// Lightweight DSP helpers: FFT, Welch PSD, Butterworth biquad filters,
// robust statistics, and peak detection. All operate on Float64Array.

export function nextPowerOfTwo(n: number): number {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

// In-place iterative radix-2 Cooley-Tukey FFT on re/im arrays (length must be a power of two).
export function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  // bit reversal
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wRe = Math.cos(ang);
    const wIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let curRe = 1;
      let curIm = 0;
      for (let k = 0; k < len / 2; k++) {
        const uRe = re[i + k];
        const uIm = im[i + k];
        const vRe = re[i + k + len / 2] * curRe - im[i + k + len / 2] * curIm;
        const vIm = re[i + k + len / 2] * curIm + im[i + k + len / 2] * curRe;
        re[i + k] = uRe + vRe;
        im[i + k] = uIm + vIm;
        re[i + k + len / 2] = uRe - vRe;
        im[i + k + len / 2] = uIm - vIm;
        const nextRe = curRe * wRe - curIm * wIm;
        curIm = curRe * wIm + curIm * wRe;
        curRe = nextRe;
      }
    }
  }
}

export function hannWindow(n: number): Float64Array {
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (n - 1)));
  return w;
}

// Blackman-Harris window (BrainFlow's default for Welch).
export function blackmanHarrisWindow(n: number): Float64Array {
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const x = (2 * Math.PI * i) / (n - 1);
    w[i] = 0.35875 - 0.48829 * Math.cos(x) + 0.14128 * Math.cos(2 * x) - 0.01168 * Math.cos(3 * x);
  }
  return w;
}

// Welch PSD: detrends (removes best-fit line), windows, averages periodograms.
// Returns { freqs, power } with power in (signal units)^2 per Hz.
export function welchPsd(
  data: Float64Array,
  samplingRate: number,
  segmentSize: number
): { freqs: Float64Array; power: Float64Array } {
  const nfft = nextPowerOfTwo(segmentSize);
  const window = blackmanHarrisWindow(segmentSize);
  const hop = segmentSize >> 1; // 50% overlap
  const segments: Array<{ re: Float64Array; im: Float64Array }> = [];

  // linear detrend per segment
  const detrended = linearDetrend(data);

  for (let start = 0; start + segmentSize <= detrended.length; start += hop) {
    const re = new Float64Array(nfft);
    const im = new Float64Array(nfft);
    for (let i = 0; i < segmentSize; i++) re[i] = detrended[start + i] * window[i];
    segments.push({ re, im });
  }
  if (segments.length === 0) {
    const re = new Float64Array(nfft);
    const im = new Float64Array(nfft);
    for (let i = 0; i < Math.min(segmentSize, detrended.length); i++) {
      re[i] = detrended[i] * window[i];
    }
    segments.push({ re, im });
  }

  for (const s of segments) fft(s.re, s.im);

  const nBins = nfft / 2 + 1;
  const power = new Float64Array(nBins);
  for (const s of segments) {
    for (let k = 0; k < nBins; k++) {
      power[k] += (s.re[k] * s.re[k] + s.im[k] * s.im[k]) / (nfft * nfft);
    }
  }
  const scale = samplingRate * segments.length;
  for (let k = 0; k < nBins; k++) {
    power[k] = (power[k] * 2) / scale; // x2 for negative freqs except DC/Nyquist (minor, ignored)
  }
  const freqs = new Float64Array(nBins);
  for (let k = 0; k < nBins; k++) freqs[k] = (k * samplingRate) / nfft;
  return { freqs, power };
}

export function linearDetrend(data: Float64Array): Float64Array {
  const n = data.length;
  const out = new Float64Array(n);
  if (n < 2) {
    out.set(data);
    return out;
  }
  let sumX = 0, sumY = 0, sumXY = 0, sumXX = 0;
  for (let i = 0; i < n; i++) {
    sumX += i;
    sumY += data[i];
    sumXY += i * data[i];
    sumXX += i * i;
  }
  const denom = n * sumXX - sumX * sumX;
  if (denom === 0) {
    out.set(data);
    return out;
  }
  const slope = (n * sumXY - sumX * sumY) / denom;
  const intercept = (sumY - slope * sumX) / n;
  for (let i = 0; i < n; i++) out[i] = data[i] - (slope * i + intercept);
  return out;
}

// Band power: mean power within [fLow, fHigh] (BrainFlow get_band_power semantics).
export function bandPower(psd: { freqs: Float64Array; power: Float64Array }, fLow: number, fHigh: number): number {
  let sum = 0;
  let count = 0;
  for (let i = 0; i < psd.freqs.length; i++) {
    const f = psd.freqs[i];
    if (f >= fLow && f <= fHigh) {
      sum += psd.power[i];
      count++;
    }
  }
  return count === 0 ? 0 : sum / count;
}

export interface BiquadCoeffs {
  b0: number; b1: number; b2: number; a1: number; a2: number;
}

// RBJ biquad design. For bandpass use Q from desired bandwidth.
export function bandpassCoeffs(fLow: number, fHigh: number, fs: number): BiquadCoeffs {
  const f0 = Math.sqrt(fLow * fHigh);
  const bw = Math.log2(fHigh / fLow);
  const Q = f0 / (fHigh - fLow) / Math.max(0.1, bw / Math.log2(fHigh / fLow));
  const w0 = 2 * Math.PI * Math.min(f0, fs * 0.45) / fs;
  const alpha = Math.sin(w0) / (2 * Math.min(20, Math.max(0.1, Q)));
  const cosW0 = Math.cos(w0);
  const b0 = alpha;
  const b1 = 0;
  const b2 = -alpha;
  const a0 = 1 + alpha;
  const a1 = -2 * cosW0;
  const a2 = 1 - alpha;
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

// Low-pass Butterworth-ish biquad.
export function lowpassCoeffs(cutoff: number, fs: number): BiquadCoeffs {
  const w0 = (2 * Math.PI * Math.min(cutoff, fs * 0.45)) / fs;
  const cosW0 = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * Math.SQRT1_2);
  const a0 = 1 + alpha;
  return {
    b0: ((1 - cosW0) / 2) / a0,
    b1: (1 - cosW0) / a0,
    b2: ((1 - cosW0) / 2) / a0,
    a1: (-2 * cosW0) / a0,
    a2: (1 - alpha) / a0,
  };
}

// Zero-phase filtering: forward then reverse pass (cancels phase delay).
export function zeroPhaseFilter(data: Float64Array, c: BiquadCoeffs): Float64Array {
  const forward = biquadFilter(data, c);
  const reversed = new Float64Array(forward.length);
  for (let i = 0; i < forward.length; i++) reversed[i] = forward[forward.length - 1 - i];
  const back = biquadFilter(reversed, c);
  const out = new Float64Array(back.length);
  for (let i = 0; i < back.length; i++) out[i] = back[back.length - 1 - i];
  return out;
}

function biquadFilter(data: Float64Array, c: BiquadCoeffs): Float64Array {
  const out = new Float64Array(data.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < data.length; i++) {
    const x0 = data[i];
    const y0 = c.b0 * x0 + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
    out[i] = y0;
    x2 = x1; x1 = x0;
    y2 = y1; y1 = y0;
  }
  return out;
}

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function mean(values: Float64Array | number[]): number {
  let sum = 0;
  const n = values.length;
  for (let i = 0; i < n; i++) sum += values[i];
  return n === 0 ? 0 : sum / n;
}

export function stdDev(values: Float64Array | number[]): number {
  const m = mean(values);
  let acc = 0;
  const n = values.length;
  for (let i = 0; i < n; i++) {
    const d = values[i] - m;
    acc += d * d;
  }
  return n === 0 ? 0 : Math.sqrt(acc / n);
}

// Median absolute deviation — robust spike-resistant spread measure.
export function mad(values: number[]): number {
  const m = median(values);
  const deviations = values.map((v) => Math.abs(v - m));
  return median(deviations);
}

// Detect local peaks with a minimum spacing (in samples) and prominence threshold.
export function findPeaks(signal: Float64Array, minSpacingSamples: number, prominenceSigma: number): number[] {
  const sd = stdDev(signal);
  const threshold = sd * prominenceSigma;
  const peaks: number[] = [];
  for (let i = 1; i < signal.length - 1; i++) {
    if (signal[i] > signal[i - 1] && signal[i] >= signal[i + 1] && signal[i] > threshold) {
      const last = peaks[peaks.length - 1];
      if (last !== undefined && i - last < minSpacingSamples) {
        if (signal[i] > signal[last]) peaks[peaks.length - 1] = i;
      } else {
        peaks.push(i);
      }
    }
  }
  return peaks;
}
