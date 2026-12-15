export type ConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'configuring'
  | 'connected'
  | 'streaming';

export type PresetId = 'p1041' | 'p1042' | 'p1035';

export interface PresetInfo {
  id: PresetId;
  label: string;
  description: string;
  eegChannels: number;
  opticsChannels: number;
}

export const PRESETS: PresetInfo[] = [
  {
    id: 'p1041',
    label: 'Full — 8 EEG + 16 optics',
    description: '8 EEG channels, all 16 optical channels, bright LED',
    eegChannels: 8,
    opticsChannels: 16,
  },
  {
    id: 'p1042',
    label: 'Full — 8 EEG + 16 optics (alt)',
    description: 'Same as p1041, alternate variant, bright LED',
    eegChannels: 8,
    opticsChannels: 16,
  },
  {
    id: 'p1035',
    label: 'Light — 4 EEG + 4 optics',
    description: '4 EEG channels, 4 optical channels, dim LED',
    eegChannels: 4,
    opticsChannels: 4,
  },
];

export const EEG_CHANNEL_LABELS_8 = ['TP9', 'AF7', 'AF8', 'TP10', 'AUX1', 'AUX2', 'AUX3', 'AUX4'];
export const EEG_CHANNEL_LABELS_4 = ['TP9', 'AF7', 'AF8', 'TP10'];
// Optical channel pairs: odd index = infrared (IR), even index = visible red (R).
export const OPTICS_CHANNEL_LABELS_16 = Array.from({ length: 16 }, (_, i) =>
  i % 2 === 0 ? `R${i / 2 + 1}` : `IR${(i + 1) / 2}`
);
export const OPTICS_CHANNEL_LABELS_4 = ['R1', 'IR1', 'R2', 'IR2'];

export interface EegSample {
  t: number;
  channels: number[];
}

export interface OpticsSample {
  t: number;
  channels: number[];
}

// Reference electrode (center forehead, DRL/REF stream). Not brain data — used
// for the center signal-quality dot.
export interface RefSample {
  t: number;
  channels: number[];
}

export interface MotionSample {
  t: number;
  accel: [number, number, number];
  gyro: [number, number, number];
}

export interface BatteryReading {
  t: number;
  percent: number;
}

export interface SensorCounts {
  eegPackets: number;
  opticsPackets: number;
  motionPackets: number;
  batteryPackets: number;
  droppedPackets: number;
  lastPacketTime: number | null;
}
