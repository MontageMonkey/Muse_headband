import type { EegSample, MotionSample, OpticsSample } from './types';

// Port of BrainFlow's MuseAthena packet parser
// (src/board_controller/muse/muse_athena.cpp, BrainFlow 5.22.0).

const PACKET_HEADER_SIZE = 14;
const SUBPACKET_HEADER_SIZE = 5;

const EEG_SCALE = 1450.0 / 16383.0;
const EEG_MIDPOINT = 8192.0;
const ACCEL_SCALE = 0.00006103515625;
const GYRO_SCALE = -0.007476806640625;
const BATTERY_SCALE = 1.0 / 512.0;

interface SensorConfig {
  type: 'eeg' | 'acc_gyro' | 'optics' | 'battery' | 'ref' | 'skip';
  nChannels: number;
  nSamples: number;
  samplingRate: number;
  dataLen: number;
}

// tag -> sensor config, mirrors get_sensor_config in muse_athena.cpp
const SENSOR_CONFIGS: Record<number, SensorConfig> = {
  0x11: { type: 'eeg', nChannels: 4, nSamples: 4, samplingRate: 256, dataLen: 28 },
  0x12: { type: 'eeg', nChannels: 8, nSamples: 2, samplingRate: 256, dataLen: 28 },
  0x34: { type: 'optics', nChannels: 4, nSamples: 3, samplingRate: 64, dataLen: 30 },
  0x35: { type: 'optics', nChannels: 8, nSamples: 2, samplingRate: 64, dataLen: 40 },
  0x36: { type: 'optics', nChannels: 16, nSamples: 1, samplingRate: 64, dataLen: 40 },
  0x47: { type: 'acc_gyro', nChannels: 6, nSamples: 3, samplingRate: 52, dataLen: 36 },
  // 0x53 carries the DRL/reference electrode (center forehead). BrainFlow skips it;
  // we decode it for the center signal-quality dot. Same 14-bit packing as EEG.
  0x53: { type: 'ref', nChannels: 2, nSamples: 6, samplingRate: 32, dataLen: 24 },
  0x88: { type: 'battery', nChannels: 10, nSamples: 1, samplingRate: 1, dataLen: 20 },
  0x98: { type: 'battery', nChannels: 10, nSamples: 1, samplingRate: 0.1, dataLen: 20 },
};

function extractLsbBits(data: Uint8Array, bitStart: number, bitWidth: number): number {
  let value = 0;
  for (let bit = 0; bit < bitWidth; bit++) {
    const absoluteBit = bitStart + bit;
    if ((data[absoluteBit >> 3] >> (absoluteBit & 7)) & 0x01) {
      value |= 1 << bit;
    }
  }
  return value;
}

function int16LittleEndian(data: Uint8Array, offset: number): number {
  const raw = data[offset] | (data[offset + 1] << 8);
  return raw > 0x7fff ? raw - 0x10000 : raw;
}

function uint16LittleEndian(data: Uint8Array, offset: number): number {
  return data[offset] | (data[offset + 1] << 8);
}

export interface ParsedCallbacks {
  onEeg: (sample: EegSample) => void;
  onOptics: (sample: OpticsSample) => void;
  onMotion: (sample: MotionSample) => void;
  onBattery: (percent: number) => void;
  onRef: (sample: { t: number; channels: number[] }) => void;
  onDroppedPacket: () => void;
}

export class MuseAthenaParser {
  private lastEegTimestamp = 0;
  private lastAuxTimestamp = 0;
  private lastAncTimestamp = 0;
  private lastRefTimestamp = 0;

  reset(): void {
    this.lastEegTimestamp = 0;
    this.lastAuxTimestamp = 0;
    this.lastAncTimestamp = 0;
    this.lastRefTimestamp = 0;
  }

  // One BLE notification can carry several concatenated packets.
  handleNotification(dataView: DataView, cb: ParsedCallbacks): void {
    const data = new Uint8Array(dataView.buffer, dataView.byteOffset, dataView.byteLength);
    const size = data.length;
    let offset = 0;

    while (offset < size) {
      if (size - offset < PACKET_HEADER_SIZE) {
        cb.onDroppedPacket();
        return;
      }

      const packetLen = data[offset];
      if (packetLen < PACKET_HEADER_SIZE || offset + packetLen > size) {
        cb.onDroppedPacket();
        return;
      }

      const packetIndex = uint16LittleEndian(data, offset + 1);
      const hostTimestamp = Date.now() / 1000;
      const primaryTag = data[offset + 9];
      const primaryBlockIndex = data[offset + 10];
      const packageNum = (packetIndex << 8) | primaryBlockIndex;
      const packetData = data.subarray(offset + PACKET_HEADER_SIZE, offset + packetLen);

      let consumed = 0;
      const primaryConfig = SENSOR_CONFIGS[primaryTag];
      if (primaryConfig && primaryConfig.dataLen <= packetData.length) {
        this.parseSensorPayload(primaryTag, packageNum, hostTimestamp, packetData, cb);
        consumed = primaryConfig.dataLen;
      } else if (primaryConfig) {
        cb.onDroppedPacket();
        consumed = packetData.length;
      } else {
        consumed = packetData.length;
      }

      while (consumed + SUBPACKET_HEADER_SIZE <= packetData.length) {
        const tag = packetData[consumed];
        const subpacketIndex = packetData[consumed + 1];
        const subPackageNum = (packetIndex << 8) | subpacketIndex;
        const config = SENSOR_CONFIGS[tag];
        if (!config) {
          break;
        }
        const remaining = packetData.length - consumed - SUBPACKET_HEADER_SIZE;
        if (config.dataLen === 0 || config.dataLen > remaining) {
          cb.onDroppedPacket();
          break;
        }
        this.parseSensorPayload(
          tag,
          subPackageNum,
          hostTimestamp,
          packetData.subarray(consumed + SUBPACKET_HEADER_SIZE, consumed + SUBPACKET_HEADER_SIZE + config.dataLen),
          cb
        );
        consumed += SUBPACKET_HEADER_SIZE + config.dataLen;
      }

      offset += packetLen;
    }
  }

  private sampleTimestamp(
    lastTimestamp: number,
    currentTimestamp: number,
    sampleIndex: number,
    nSamples: number,
    samplingRate: number
  ): { timestamp: number; last: number } {
    if (nSamples <= 0 || samplingRate <= 0) {
      return { timestamp: currentTimestamp, last: lastTimestamp };
    }
    if (lastTimestamp <= 0) {
      return {
        timestamp: currentTimestamp - (nSamples - sampleIndex - 1) / samplingRate,
        last: currentTimestamp,
      };
    }
    if (currentTimestamp <= lastTimestamp) {
      return { timestamp: currentTimestamp, last: lastTimestamp };
    }
    const linear = lastTimestamp + (sampleIndex + 1) / samplingRate;
    if (linear <= currentTimestamp) {
      return { timestamp: linear, last: currentTimestamp };
    }
    const step = (currentTimestamp - lastTimestamp) / nSamples;
    return { timestamp: lastTimestamp + step * (sampleIndex + 1), last: currentTimestamp };
  }

  private parseSensorPayload(
    tag: number,
    packageNum: number,
    hostTimestamp: number,
    data: Uint8Array,
    cb: ParsedCallbacks
  ): void {
    const config = SENSOR_CONFIGS[tag];
    if (!config) return;

    if (config.type === 'skip') return;

    if (config.type === 'ref') {
      for (let sample = 0; sample < config.nSamples; sample++) {
        const channels: number[] = new Array(config.nChannels);
        for (let channel = 0; channel < config.nChannels; channel++) {
          const bitStart = (sample * config.nChannels + channel) * 14;
          const raw = extractLsbBits(data, bitStart, 14);
          channels[channel] = (raw - EEG_MIDPOINT) * EEG_SCALE;
        }
        const { timestamp, last } = this.sampleTimestamp(
          this.lastRefTimestamp,
          hostTimestamp,
          sample,
          config.nSamples,
          config.samplingRate
        );
        this.lastRefTimestamp = last;
        cb.onRef({ t: timestamp, channels });
      }
      return;
    }

    if (config.type === 'battery') {
      if (data.length >= 2) {
        cb.onBattery(uint16LittleEndian(data, 0) * BATTERY_SCALE);
      }
      return;
    }

    if (config.type === 'eeg') {
      for (let sample = 0; sample < config.nSamples; sample++) {
        const channels: number[] = new Array(config.nChannels);
        for (let channel = 0; channel < config.nChannels; channel++) {
          const bitStart = (sample * config.nChannels + channel) * 14;
          const raw = extractLsbBits(data, bitStart, 14);
          channels[channel] = (raw - EEG_MIDPOINT) * EEG_SCALE;
        }
        const { timestamp, last } = this.sampleTimestamp(
          this.lastEegTimestamp,
          hostTimestamp,
          sample,
          config.nSamples,
          config.samplingRate
        );
        this.lastEegTimestamp = last;
        cb.onEeg({ t: timestamp, channels });
      }
      return;
    }

    if (config.type === 'acc_gyro') {
      for (let sample = 0; sample < config.nSamples; sample++) {
        const accel: [number, number, number] = [0, 0, 0];
        const gyro: [number, number, number] = [0, 0, 0];
        for (let channel = 0; channel < 3; channel++) {
          accel[channel] =
            int16LittleEndian(data, (sample * config.nChannels + channel) * 2) * ACCEL_SCALE;
        }
        for (let channel = 0; channel < 3; channel++) {
          gyro[channel] =
            int16LittleEndian(data, (sample * config.nChannels + channel + 3) * 2) * GYRO_SCALE;
        }
        const { timestamp, last } = this.sampleTimestamp(
          this.lastAuxTimestamp,
          hostTimestamp,
          sample,
          config.nSamples,
          config.samplingRate
        );
        this.lastAuxTimestamp = last;
        cb.onMotion({ t: timestamp, accel, gyro });
      }
      return;
    }

    if (config.type === 'optics') {
      for (let sample = 0; sample < config.nSamples; sample++) {
        const channels: number[] = new Array(config.nChannels);
        for (let channel = 0; channel < config.nChannels; channel++) {
          const bitStart = (sample * config.nChannels + channel) * 20;
          channels[channel] = extractLsbBits(data, bitStart, 20);
        }
        const { timestamp, last } = this.sampleTimestamp(
          this.lastAncTimestamp,
          hostTimestamp,
          sample,
          config.nSamples,
          config.samplingRate
        );
        this.lastAncTimestamp = last;
        cb.onOptics({ t: timestamp, channels });
      }
    }
  }
}
