import {
  decodeRawCanFrames,
  normalizeTelemetryFrame,
  type NormalizedTelemetry,
  type Obd2MetricInput,
  type TelematicsSource,
} from '../shared/obd2.ts';
import {
  extractMode22PollCommands,
  type CanPidMappingRule,
} from '../shared/canPidMappings.ts';

interface SerialPortLike {
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
}

interface BluetoothCharacteristicLike {
  properties: { notify?: boolean; indicate?: boolean; write?: boolean; writeWithoutResponse?: boolean };
  startNotifications(): Promise<BluetoothCharacteristicLike>;
  addEventListener(type: string, listener: (event: any) => void): void;
  removeEventListener(type: string, listener: (event: any) => void): void;
  writeValue(value: BufferSource): Promise<void>;
}

interface BluetoothServiceLike {
  getCharacteristics(): Promise<BluetoothCharacteristicLike[]>;
}

interface BluetoothServerLike {
  connected: boolean;
  disconnect(): void;
  getPrimaryServices(): Promise<BluetoothServiceLike[]>;
}

interface BluetoothDeviceLike {
  name?: string;
  gatt?: {
    connect(): Promise<BluetoothServerLike>;
  };
  addEventListener(type: string, listener: () => void): void;
}

const ELM327_BLE_OPTIONAL_SERVICES = [
  '0000fff0-0000-1000-8000-00805f9b34fb',
  '0000ffe0-0000-1000-8000-00805f9b34fb',
  '000018f0-0000-1000-8000-00805f9b34fb',
  '6e400001-b5a3-f393-e0a9-e50e24dcca9e',
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
];

const QUEUE_STORAGE_KEY = 'fleetcore_telematics_offline_queue_v1';
const MAX_QUEUED_FRAMES = 120;

export interface QueuedTelematicsFrame {
  id: string;
  organizationId: string;
  payload: Obd2MetricInput & { vehicleId: string };
  queuedAt: string;
}

export function getBrowserObdCapabilities() {
  if (typeof navigator === 'undefined') {
    return { bluetooth: false, serial: false };
  }
  const nav = navigator as any;
  return {
    bluetooth: Boolean(nav.bluetooth && typeof nav.bluetooth.requestDevice === 'function'),
    serial: Boolean(nav.serial && typeof nav.serial.requestPort === 'function'),
  };
}

export function readOfflineTelematicsQueue(organizationId?: string): QueuedTelematicsFrame[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(QUEUE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return organizationId ? parsed.filter((item) => item?.organizationId === organizationId) : parsed;
  } catch {
    return [];
  }
}

export function enqueueOfflineTelematicsFrame(
  organizationId: string,
  payload: Obd2MetricInput & { vehicleId: string }
): QueuedTelematicsFrame[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  const all = readOfflineTelematicsQueue();
  const next: QueuedTelematicsFrame[] = [
    ...all,
    {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      organizationId,
      payload: {
        ...payload,
        recordedAt: payload.recordedAt || new Date().toISOString(),
      },
      queuedAt: new Date().toISOString(),
    },
  ].slice(-MAX_QUEUED_FRAMES);
  try {
    window.localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
  return organizationId ? next.filter((f) => f.organizationId === organizationId) : next;
}

export function removeOfflineTelematicsFrames(ids: string[]) {
  if (typeof window === 'undefined' || !window.localStorage || ids.length === 0) return;
  const idSet = new Set(ids);
  const remaining = readOfflineTelematicsQueue().filter((f) => !idSet.has(f.id));
  try {
    window.localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(remaining));
  } catch {
    // Ignore storage quota errors
  }
}

export const ELM327_POLL_PIDS = [
  '010C', // Engine RPM
  '010D', // Vehicle Speed
  '0105', // Coolant Temp
  '0104', // Engine Load
  '0110', // MAF Rate
  '015E', // Engine Fuel Rate
  '012F', // Fuel Tank Level
  '0142', // Control Module Voltage
  '0101', // MIL Status
  '03',   // Stored DTCs
] as const;

export interface Elm327ConnectionState {
  connected: boolean;
  transport: 'BLE' | 'SERIAL' | null;
  deviceLabel: string;
  source: TelematicsSource | null;
}

export class Elm327AdapterSession {
  private transport: 'BLE' | 'SERIAL' | null = null;
  private deviceLabel = '';
  private bleServer: BluetoothServerLike | null = null;
  private bleWriteChar: BluetoothCharacteristicLike | null = null;
  private bleNotifyChar: BluetoothCharacteristicLike | null = null;
  private serialPort: SerialPortLike | null = null;
  private serialReader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private serialWriter: WritableStreamDefaultWriter<Uint8Array> | null = null;
  private rxBuffer = '';
  private pendingResolve: ((resp: string) => void) | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private pollingInFlight = false;
  private commandQueue: Promise<unknown> = Promise.resolve();
  private bleListener: ((e: any) => void) | null = null;
  private customRules: CanPidMappingRule[] = [];

  setCustomPidMappings(rules: CanPidMappingRule[]) {
    this.customRules = rules.filter((r) => r.isActive);
  }

  getState(): Elm327ConnectionState {
    return {
      connected: Boolean(this.transport),
      transport: this.transport,
      deviceLabel: this.deviceLabel,
      source: this.transport === 'BLE' ? 'ELM327_BLE' : this.transport === 'SERIAL' ? 'ELM327_SERIAL' : null,
    };
  }

  private handleIncomingChunk(chunk: string) {
    this.rxBuffer += chunk;
    if (this.rxBuffer.includes('>') && this.pendingResolve) {
      const idx = this.rxBuffer.indexOf('>');
      const message = this.rxBuffer.slice(0, idx).trim();
      this.rxBuffer = this.rxBuffer.slice(idx + 1);
      const resolve = this.pendingResolve;
      this.pendingResolve = null;
      resolve(message);
    }
  }

  private async writeRaw(command: string) {
    const encoded = new TextEncoder().encode(`${command.trim()}\r`);
    if (this.transport === 'BLE' && this.bleWriteChar) {
      await this.bleWriteChar.writeValue(encoded);
      return;
    }
    if (this.transport === 'SERIAL' && this.serialWriter) {
      await this.serialWriter.write(encoded);
      return;
    }
    throw new Error('ELM327 adapter is not connected');
  }

  sendCommand(command: string, timeoutMs = 2400): Promise<string> {
    const task = this.commandQueue.then(
      () =>
        new Promise<string>((resolve) => {
          this.rxBuffer = '';
          const timer = setTimeout(() => {
            const partial = this.rxBuffer.trim();
            this.rxBuffer = '';
            this.pendingResolve = null;
            resolve(partial || 'NO DATA');
          }, timeoutMs);

          this.pendingResolve = (response) => {
            clearTimeout(timer);
            resolve(response);
          };

          this.writeRaw(command).catch(() => {
            clearTimeout(timer);
            this.pendingResolve = null;
            resolve('NO DATA');
          });
        })
    );
    this.commandQueue = task.catch(() => undefined);
    return task;
  }

  async connectBluetooth(onDisconnect?: () => void): Promise<Elm327ConnectionState> {
    const nav = navigator as any;
    if (!nav?.bluetooth) {
      throw new Error('Web Bluetooth is not supported in this browser. Use Chrome/Edge over HTTPS or Serial/Gateway.');
    }

    const device: BluetoothDeviceLike = await nav.bluetooth.requestDevice({
      acceptAllDevices: true,
      optionalServices: ELM327_BLE_OPTIONAL_SERVICES,
    });

    if (!device.gatt) {
      throw new Error('Selected Bluetooth device does not expose GATT services.');
    }

    const server = await device.gatt.connect();
    const services = await server.getPrimaryServices();
    let writeChar: BluetoothCharacteristicLike | null = null;
    let notifyChar: BluetoothCharacteristicLike | null = null;

    for (const svc of services) {
      const chars = await svc.getCharacteristics();
      for (const ch of chars) {
        if (!writeChar && (ch.properties.write || ch.properties.writeWithoutResponse)) {
          writeChar = ch;
        }
        if (!notifyChar && (ch.properties.notify || ch.properties.indicate)) {
          notifyChar = ch;
        }
      }
      if (writeChar && notifyChar) break;
    }

    if (!writeChar || !notifyChar) {
      server.disconnect();
      throw new Error('Connected BLE device does not expose ELM327 UART write/notify characteristics.');
    }

    this.bleServer = server;
    this.bleWriteChar = writeChar;
    this.bleNotifyChar = notifyChar;
    this.transport = 'BLE';
    this.deviceLabel = device.name || 'ELM327 Bluetooth';

    const decoder = new TextDecoder();
    this.bleListener = (event: any) => {
      const value: DataView | undefined = event?.target?.value;
      if (!value) return;
      this.handleIncomingChunk(decoder.decode(value));
    };
    await notifyChar.startNotifications();
    notifyChar.addEventListener('characteristicvaluechanged', this.bleListener);

    device.addEventListener('gattserverdisconnected', () => {
      void this.disconnect();
      onDisconnect?.();
    });

    await this.initializeAdapter();
    return this.getState();
  }

  async connectSerial(baudRate = 38400, onDisconnect?: () => void): Promise<Elm327ConnectionState> {
    const nav = navigator as any;
    if (!nav?.serial) {
      throw new Error('Web Serial is not supported in this browser. Use Chrome/Edge desktop or Bluetooth/Gateway.');
    }

    const port: SerialPortLike = await nav.serial.requestPort();
    await port.open({ baudRate });
    if (!port.readable || !port.writable) {
      await port.close();
      throw new Error('Serial port opened without readable/writable streams.');
    }

    this.serialPort = port;
    this.serialReader = port.readable.getReader();
    this.serialWriter = port.writable.getWriter();
    this.transport = 'SERIAL';
    this.deviceLabel = `USB/Serial ELM327 (${baudRate} baud)`;

    const decoder = new TextDecoder();
    const reader = this.serialReader;
    void (async () => {
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          if (value) this.handleIncomingChunk(decoder.decode(value));
        }
      } catch {
        // Port closed
      } finally {
        if (this.transport === 'SERIAL') {
          await this.disconnect();
          onDisconnect?.();
        }
      }
    })();

    await this.initializeAdapter();
    return this.getState();
  }

  private async initializeAdapter() {
    await this.sendCommand('ATZ', 1800);
    await this.sendCommand('ATE0', 800);
    await this.sendCommand('ATL0', 800);
    await this.sendCommand('ATS1', 800);
    await this.sendCommand('ATH1', 800);
    await this.sendCommand('ATSP0', 1200);
  }

  async pollOnce(fuelType = 'Diesel'): Promise<{ telemetry: NormalizedTelemetry; rawLines: string[] }> {
    const rawLines: string[] = [];
    const customMode22Cmds = extractMode22PollCommands(this.customRules);
    const pollCommands = [...ELM327_POLL_PIDS, ...customMode22Cmds];

    for (const pid of pollCommands) {
      const resp = await this.sendCommand(pid, 1200);
      for (const line of resp.split(/[\r\n]+/)) {
        const trimmed = line.trim();
        if (trimmed) rawLines.push(trimmed);
      }
    }

    const decoded = decodeRawCanFrames(rawLines, this.customRules);
    const source: TelematicsSource = this.transport === 'BLE' ? 'ELM327_BLE' : 'ELM327_SERIAL';
    const telemetry = normalizeTelemetryFrame(
      {
        ...decoded,
        source,
        fuelType,
        rawFrames: rawLines,
      },
      this.customRules
    );
    return { telemetry, rawLines };
  }

  startPolling(
    intervalMs: number,
    fuelType: string,
    onFrame: (telemetry: NormalizedTelemetry, rawLines: string[]) => void | Promise<void>
  ) {
    this.stopPolling();
    const run = async () => {
      if (this.pollingInFlight || !this.transport) return;
      this.pollingInFlight = true;
      try {
        const result = await this.pollOnce(fuelType);
        await onFrame(result.telemetry, result.rawLines);
      } finally {
        this.pollingInFlight = false;
      }
    };
    void run();
    this.pollTimer = setInterval(() => {
      void run();
    }, Math.max(1500, intervalMs));
  }

  stopPolling() {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  async disconnect() {
    this.stopPolling();
    if (this.bleNotifyChar && this.bleListener) {
      try {
        this.bleNotifyChar.removeEventListener('characteristicvaluechanged', this.bleListener);
      } catch {
        // ignore
      }
    }
    if (this.bleServer?.connected) {
      try {
        this.bleServer.disconnect();
      } catch {
        // ignore
      }
    }
    if (this.serialReader) {
      try {
        await this.serialReader.cancel();
      } catch {
        // ignore
      }
    }
    if (this.serialWriter) {
      try {
        this.serialWriter.releaseLock();
      } catch {
        // ignore
      }
    }
    if (this.serialPort) {
      try {
        await this.serialPort.close();
      } catch {
        // ignore
      }
    }
    this.transport = null;
    this.deviceLabel = '';
    this.bleServer = null;
    this.bleWriteChar = null;
    this.bleNotifyChar = null;
    this.bleListener = null;
    this.serialPort = null;
    this.serialReader = null;
    this.serialWriter = null;
  }
}
