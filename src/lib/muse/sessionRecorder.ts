import type { EegSample, MotionSample, OpticsSample } from './types';
import { EEG_CHANNEL_LABELS_8, OPTICS_CHANNEL_LABELS_16 } from './types';

export type StreamKind = 'eeg' | 'optics' | 'motion';

const MOTION_CSV_COLUMNS = ['accel_x_g', 'accel_y_g', 'accel_z_g', 'gyro_x_dps', 'gyro_y_dps', 'gyro_z_dps'];

function csvColumns(kind: StreamKind): string[] {
  if (kind === 'eeg') return ['timestamp_sec', ...EEG_CHANNEL_LABELS_8.map((l) => l.toLowerCase())];
  if (kind === 'optics') {
    return ['timestamp_sec', ...OPTICS_CHANNEL_LABELS_16.map((l) => l.toLowerCase().replace(/ /g, '_'))];
  }
  return ['timestamp_sec', ...MOTION_CSV_COLUMNS];
}

// Accumulates raw, unprocessed samples in browser memory while recording, so a full
// session can be exported as CSV (the on-screen ring buffers only hold ~12 seconds).
export class SessionRecorder {
  private recording = false;
  private eeg: EegSample[] = [];
  private optics: OpticsSample[] = [];
  private motion: MotionSample[] = [];

  start(): void {
    this.clear();
    this.recording = true;
  }

  stop(): void {
    this.recording = false;
  }

  get isRecording(): boolean {
    return this.recording;
  }

  clear(): void {
    this.eeg = [];
    this.optics = [];
    this.motion = [];
  }

  recordEeg(sample: EegSample): void {
    if (this.recording) this.eeg.push(sample);
  }

  recordOptics(sample: OpticsSample): void {
    if (this.recording) this.optics.push(sample);
  }

  recordMotion(sample: MotionSample): void {
    if (this.recording) this.motion.push(sample);
  }

  counts(): Record<StreamKind, number> {
    return { eeg: this.eeg.length, optics: this.optics.length, motion: this.motion.length };
  }

  buildCsv(kind: StreamKind): string {
    const src: Array<EegSample | OpticsSample | MotionSample> =
      kind === 'eeg' ? this.eeg : kind === 'optics' ? this.optics : this.motion;
    if (src.length === 0) return '';
    const rows: string[] = new Array(src.length + 1);
    rows[0] = csvColumns(kind).join(',');
    for (let i = 0; i < src.length; i++) {
      const s = src[i];
      const values = 'channels' in s ? s.channels : [...s.accel, ...s.gyro];
      rows[i + 1] = `${s.t.toFixed(3)},${values.join(',')}`;
    }
    return rows.join('\n');
  }
}

export function timestampTag(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

export function downloadCsv(filename: string, csv: string): void {
  const blob = new Blob([csv], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
