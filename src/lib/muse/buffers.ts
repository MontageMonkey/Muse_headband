import type { MotionSample, OpticsSample, SensorCounts } from './types';
import { OPTICS_GROUPS_16 } from './types';

// Fixed-capacity ring buffers of recent samples, written at sensor rates
// (EEG 256 Hz, optics 64 Hz, motion 52 Hz) and read by canvas charts on rAF.

export class SampleBuffer {
  private t: Float64Array;
  private values: Float32Array[]; // one row per channel
  private capacity: number;
  private head = 0; // next write index
  private size = 0;
  readonly nChannels: number;

  constructor(nChannels: number, capacity = 4096) {
    this.nChannels = nChannels;
    this.capacity = capacity;
    this.t = new Float64Array(capacity);
    this.values = Array.from({ length: nChannels }, () => new Float32Array(capacity));
  }

  push(sample: { t: number; channels: number[] | [number, number, number] }): void {
    const i = this.head;
    this.t[i] = sample.t;
    for (let c = 0; c < this.nChannels; c++) {
      this.values[c][i] = sample.channels[c] ?? 0;
    }
    this.head = (this.head + 1) % this.capacity;
    if (this.size < this.capacity) this.size++;
  }

  get length(): number {
    return this.size;
  }

  newestTime(): number {
    if (this.size === 0) return 0;
    return this.t[(this.head - 1 + this.capacity) % this.capacity];
  }

  // Iterate samples within [tFrom, tTo] oldest-first. Iteration is O(window).
  forEachInWindow(
    tFrom: number,
    cb: (t: number, channelValues: Float32Array, index: number) => void
  ): void {
    for (let k = this.size; k > 0; k--) {
      const i = (this.head - k + this.capacity) % this.capacity;
      if (this.t[i] < tFrom) continue;
      cb(this.t[i], this.valuesAsRow(i), i);
    }
  }

  private rowCache: { index: number; row: Float32Array } | null = null;

  private valuesAsRow(i: number): Float32Array {
    // Return a virtual row view: we build one contiguous row per call only when needed.
    // For performance, we return a lazily assembled row (charts read channel by channel anyway).
    if (!this.rowCache || this.rowCache.index !== i) {
      const row = new Float32Array(this.nChannels);
      for (let c = 0; c < this.nChannels; c++) row[c] = this.values[c][i];
      this.rowCache = { index: i, row };
    }
    return this.rowCache.row;
  }

  minMaxInWindow(tFrom: number, channel: number): { min: number; max: number } {
    let min = Infinity;
    let max = -Infinity;
    for (let k = this.size; k > 0; k--) {
      const i = (this.head - k + this.capacity) % this.capacity;
      if (this.t[i] < tFrom) continue;
      const v = this.values[channel][i];
      if (v < min) min = v;
      if (v > max) max = v;
    }
    return { min, max };
  }
}

// Derived 16-channel view of the optics stream: each wavelength channel has its
// group's ambient channel subtracted, then divided by OPTICS_DISPLAY_GAIN. Because the
// on-screen charts auto-scale each group to fill its panel, storing (signal-ambient)/GAIN
// makes the drawn traces G times taller than raw signal variations — i.e. the requested
// 10x vertical magnification. Ambient channels are kept unsubtracted (also /GAIN) as a
// reference. Raw recorded/exported data is untouched; this is display-only.
export const OPTICS_DISPLAY_GAIN = 10;

export class CorrectedOpticsBuffer {
  readonly buffer: SampleBuffer;

  constructor(capacity = 4096) {
    this.buffer = new SampleBuffer(16, capacity);
  }

  push(sample: OpticsSample): void {
    const out = new Array<number>(16);
    for (let c = 0; c < 16; c++) out[c] = (sample.channels[c] ?? 0) / OPTICS_DISPLAY_GAIN;
    for (const g of OPTICS_GROUPS_16) {
      const amb = sample.channels[g.ambient] ?? 0;
      for (const idx of [g.red, g.nm730, g.nm850]) {
        out[idx] = ((sample.channels[idx] ?? 0) - amb) / OPTICS_DISPLAY_GAIN;
      }
    }
    this.buffer.push({ t: sample.t, channels: out });
  }
}

export class MotionBuffer {
  private t: Float64Array;
  private accel: Float32Array[];
  private gyro: Float32Array[];
  private capacity: number;
  private head = 0;
  private size = 0;

  constructor(capacity = 1024) {
    this.capacity = capacity;
    this.t = new Float64Array(capacity);
    this.accel = Array.from({ length: 3 }, () => new Float32Array(capacity));
    this.gyro = Array.from({ length: 3 }, () => new Float32Array(capacity));
  }

  push(sample: MotionSample): void {
    const i = this.head;
    this.t[i] = sample.t;
    for (let c = 0; c < 3; c++) {
      this.accel[c][i] = sample.accel[c];
      this.gyro[c][i] = sample.gyro[c];
    }
    this.head = (this.head + 1) % this.capacity;
    if (this.size < this.capacity) this.size++;
  }

  get length(): number {
    return this.size;
  }

  newestTime(): number {
    if (this.size === 0) return 0;
    return this.t[(this.head - 1 + this.capacity) % this.capacity];
  }

  forEachInWindow(tFrom: number, cb: (t: number, index: number) => void): void {
    for (let k = this.size; k > 0; k--) {
      const i = (this.head - k + this.capacity) % this.capacity;
      if (this.t[i] < tFrom) continue;
      cb(this.t[i], i);
    }
  }

  accelAt(index: number, axis: number): number {
    return this.accel[axis][index];
  }

  gyroAt(index: number, axis: number): number {
    return this.gyro[axis][index];
  }
}

export class StatsTracker {
  counts: SensorCounts = {
    eegPackets: 0,
    opticsPackets: 0,
    motionPackets: 0,
    batteryPackets: 0,
    droppedPackets: 0,
    lastPacketTime: null,
  };

  noteEeg() {
    this.counts.eegPackets++;
    this.counts.lastPacketTime = Date.now();
  }
  noteOptics() {
    this.counts.opticsPackets++;
    this.counts.lastPacketTime = Date.now();
  }
  noteMotion() {
    this.counts.motionPackets++;
    this.counts.lastPacketTime = Date.now();
  }
  noteBattery() {
    this.counts.batteryPackets++;
  }
  noteDropped() {
    this.counts.droppedPackets++;
  }
}
