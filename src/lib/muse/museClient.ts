import { MuseAthenaParser } from './museAthenaParser';

// Muse S (Anthena firmware) BLE protocol, per BrainFlow 5.22.0.
const SERVICE_UUID = 0xfe8d;
const CONTROL_CHAR = '273e0001-4c4d-454d-96be-f03bac821358';
const DATA_CHAR_1 = '273e0013-4c4d-454d-96be-f03bac821358';
const DATA_CHAR_2 = '273e0014-4c4d-454d-96be-f03bac821358';

export interface MuseClientCallbacks {
  onNotification: (dataView: DataView) => void;
  onDisconnect: () => void;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class MuseClient {
  private device: BluetoothDevice | null = null;
  private controlChar: BluetoothRemoteGATTCharacteristic | null = null;
  private parser = new MuseAthenaParser();
  private callbacks: MuseClientCallbacks | null = null;
  private onBatteryCb: ((percent: number) => void) | null = null;
  private onDroppedCb: (() => void) | null = null;

  get connected(): boolean {
    return this.device?.gatt?.connected ?? false;
  }

  get deviceName(): string {
    return this.device?.name ?? 'Muse S';
  }

  setCallbacks(callbacks: {
    onEeg: (sample: { t: number; channels: number[] }) => void;
    onOptics: (sample: { t: number; channels: number[] }) => void;
    onMotion: (sample: { t: number; accel: [number, number, number]; gyro: [number, number, number] }) => void;
    onBattery: (percent: number) => void;
    onRef: (sample: { t: number; channels: number[] }) => void;
    onDroppedPacket: () => void;
    onDisconnect: () => void;
  }): void {
    this.callbacks = {
      onNotification: (dv) =>
        this.parser.handleNotification(dv, {
          onEeg: callbacks.onEeg,
          onOptics: callbacks.onOptics,
          onMotion: callbacks.onMotion,
          onBattery: (p) => callbacks.onBattery(p),
          onRef: callbacks.onRef,
          onDroppedPacket: callbacks.onDroppedPacket,
        }),
      onDisconnect: callbacks.onDisconnect,
    };
    this.onBatteryCb = callbacks.onBattery;
    this.onDroppedCb = callbacks.onDroppedPacket;
  }

  async connect(preset: string): Promise<void> {
    if (!navigator.bluetooth) {
      throw new Error(
        'This browser does not support Web Bluetooth. Use Chrome or Edge on desktop or Android.'
      );
    }

    try {
      const device = await navigator.bluetooth.requestDevice({
        filters: [{ services: [SERVICE_UUID] }],
        optionalServices: [SERVICE_UUID],
      });
      this.device = device;
    } catch {
      throw new Error('No headband selected or Bluetooth request failed.');
    }

    this.device.addEventListener('gattserverdisconnected', () => {
      this.controlChar = null;
      this.callbacks?.onDisconnect();
    });

    let gatt: BluetoothRemoteGATTServer;
    try {
      gatt = await this.device.gatt!.connect();
    } catch {
      this.device = null;
      throw new Error('Could not connect to the headband. Put it on charge and try again.');
    }

    const service = await gatt.getPrimaryService(SERVICE_UUID);
    const control = await service.getCharacteristic(CONTROL_CHAR);
    const data1 = await service.getCharacteristic(DATA_CHAR_1);
    const data2 = await service.getCharacteristic(DATA_CHAR_2);
    this.controlChar = control;

    const handleData = (event: Event) => {
      const target = event.target as BluetoothRemoteGATTCharacteristic;
      if (target.value) {
        this.callbacks?.onNotification(target.value);
      }
    };
    await data1.startNotifications();
    data1.addEventListener('characteristicvaluechanged', handleData);
    await data2.startNotifications();
    data2.addEventListener('characteristicvaluechanged', handleData);

    // Startup sequence mirrors BrainFlow prepare_session: v6, s, h, preset, s.
    await this.sendCommand('v6');
    await sleep(200);
    await this.sendCommand('s');
    await sleep(200);
    await this.sendCommand('h');
    await sleep(200);
    await this.sendCommand(preset);
    await sleep(200);
    await this.sendCommand('s');
    await sleep(200);
  }

  async startStream(): Promise<void> {
    // BrainFlow start_stream: dc001 twice, optional L1 (low latency), then status.
    await this.sendCommand('dc001');
    await sleep(50);
    await this.sendCommand('dc001');
    await sleep(100);
    await this.sendCommand('L1');
    await sleep(300);
    await this.sendCommand('s');
    await sleep(200);
    this.parser.reset();
  }

  async stopStream(): Promise<void> {
    await this.sendCommand('h');
    await sleep(200);
  }

  async disconnect(): Promise<void> {
    try {
      if (this.connected) {
        await this.sendCommand('h');
        await sleep(200);
      }
    } catch {
      // best effort — the device may already be gone
    }
    this.controlChar = null;
    if (this.device?.gatt?.connected) {
      this.device.gatt.disconnect();
    }
    this.device = null;
  }

  private async sendCommand(command: string): Promise<void> {
    if (!this.controlChar) {
      throw new Error('Not connected to headband.');
    }
    const encoder = new TextEncoder();
    const payload = encoder.encode(command + '\n');
    const message = new Uint8Array(payload.length + 1);
    message[0] = payload.length + 1;
    message.set(payload, 1);
    try {
      await this.controlChar.writeValueWithoutResponse(message);
    } catch {
      await this.controlChar.writeValue(message);
    }
  }

  // Calibration phase: just stream with callbacks already wired; the hook tracks per-sensor liveness.
  batteryReporter(): ((percent: number) => void) | null {
    return this.onBatteryCb;
  }

  droppedReporter(): (() => void) | null {
    return this.onDroppedCb;
  }
}
