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
// 16 optical channels, Mind Monitor / Zenodo mapping (EEGLAB import order):
// LO_730, RO_730, LO_850, RO_850, LI_730, RI_730, LI_850, RI_850,
// LO_Red, RO_Red, LO_Amb, RO_Amb, LI_Red, RI_Red, LI_Amb, RI_Amb.
// 1-indexed device channels: LO Red=9, 730=1, 850=3, Amb=11; LI Red=13, 730=5, 850=7, Amb=15;
// RI Red=14, 730=6, 850=8, Amb=16; RO Red=10, 730=2, 850=4, Amb=12.
export const OPTICS_CHANNEL_LABELS_16 = [
  'LO 730', 'RO 730', 'LO 850', 'RO 850',
  'LI 730', 'RI 730', 'LI 850', 'RI 850',
  'LO Red', 'RO Red', 'LO Amb', 'RO Amb',
  'LI Red', 'RI Red', 'LI Amb', 'RI Amb',
];
export const OPTICS_CHANNEL_LABELS_4 = ['R1', 'IR1', 'R2', 'IR2'];

export type OpticsWavelength = 'red' | 'nm730' | 'nm850' | 'ambient';

export interface OpticsGroupDef {
  key: 'LO' | 'LI' | 'RI' | 'RO';
  label: string;
  shortLabel: string;
  pathLengthCm: 1 | 3;
  // 0-indexed channel positions within the 16-channel optics stream.
  red: number;
  nm730: number;
  nm850: number;
  ambient: number;
}

// Physical sensor groups. Outer sensors ≈ 3 cm path length, inner ≈ 1 cm.
// Display order: left to right across the forehead.
export const OPTICS_GROUPS_16: OpticsGroupDef[] = [
  { key: 'LO', label: 'Left Outer', shortLabel: 'LO', pathLengthCm: 3, red: 8, nm730: 0, nm850: 2, ambient: 10 },
  { key: 'LI', label: 'Left Inner', shortLabel: 'LI', pathLengthCm: 1, red: 12, nm730: 4, nm850: 6, ambient: 14 },
  { key: 'RI', label: 'Right Inner', shortLabel: 'RI', pathLengthCm: 1, red: 13, nm730: 5, nm850: 7, ambient: 15 },
  { key: 'RO', label: 'Right Outer', shortLabel: 'RO', pathLengthCm: 3, red: 9, nm730: 1, nm850: 3, ambient: 11 },
];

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
