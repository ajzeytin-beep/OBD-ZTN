import type { Transport } from "./transport";

/**
 * Bekannte GATT-Services von BLE-ELM327-Adaptern. Die Hersteller verwenden
 * unterschiedliche UUIDs, deshalb probieren wir alle der Reihe nach.
 */
const KNOWN_SERVICES: BluetoothServiceUUID[] = [
  0xfff0, // viele China-Klone, Vgate iCar Pro BLE
  0xffe0, // HM-10-basierte Adapter
  0x18f0, // OBDLink CX / MX+ (BLE)
  "e7810a71-73ae-499d-8c15-faa9aef0c3f2", // Vgate / Veepeak
  "0000fff0-0000-1000-8000-00805f9b34fb",
];

const BLE_CHUNK = 20;

export class BluetoothTransport implements Transport {
  label = "Bluetooth LE";
  onData: ((chunk: string) => void) | null = null;
  onDisconnect: (() => void) | null = null;

  private device: BluetoothDevice | null = null;
  private writeChar: BluetoothRemoteGATTCharacteristic | null = null;
  private notifyChar: BluetoothRemoteGATTCharacteristic | null = null;
  private decoder = new TextDecoder();
  private encoder = new TextEncoder();

  static isSupported(): boolean {
    return typeof navigator !== "undefined" && "bluetooth" in navigator;
  }

  async connect(): Promise<void> {
    this.device = await navigator.bluetooth.requestDevice({
      acceptAllDevices: true,
      optionalServices: KNOWN_SERVICES,
    });
    this.label = `Bluetooth: ${this.device.name ?? "Unbekannter Adapter"}`;
    this.device.addEventListener("gattserverdisconnected", this.handleDisconnect);

    const server = await this.device.gatt!.connect();
    const services = await server.getPrimaryServices();
    for (const service of services) {
      const chars = await service.getCharacteristics();
      const notify = chars.find((c) => c.properties.notify || c.properties.indicate);
      const write = chars.find((c) => c.properties.write || c.properties.writeWithoutResponse);
      if (notify && write) {
        this.notifyChar = notify;
        this.writeChar = write;
        break;
      }
    }
    if (!this.notifyChar || !this.writeChar) {
      server.disconnect();
      throw new Error(
        "Am Gerät wurde kein passender OBD-Dienst gefunden. Ist es wirklich ein BLE-ELM327-Adapter?",
      );
    }
    this.notifyChar.addEventListener("characteristicvaluechanged", this.handleValue);
    await this.notifyChar.startNotifications();
  }

  async disconnect(): Promise<void> {
    this.device?.removeEventListener("gattserverdisconnected", this.handleDisconnect);
    try {
      await this.notifyChar?.stopNotifications();
    } catch {
      /* Gerät evtl. schon weg */
    }
    this.device?.gatt?.disconnect();
    this.device = null;
    this.writeChar = null;
    this.notifyChar = null;
  }

  async write(data: string): Promise<void> {
    if (!this.writeChar) throw new Error("Nicht verbunden");
    const bytes = this.encoder.encode(data);
    for (let i = 0; i < bytes.length; i += BLE_CHUNK) {
      const chunk = bytes.slice(i, i + BLE_CHUNK);
      if (this.writeChar.properties.writeWithoutResponse) {
        await this.writeChar.writeValueWithoutResponse(chunk);
      } else {
        await this.writeChar.writeValueWithResponse(chunk);
      }
    }
  }

  private handleValue = (event: Event) => {
    const value = (event.target as BluetoothRemoteGATTCharacteristic).value;
    if (value) this.onData?.(this.decoder.decode(value, { stream: true }));
  };

  private handleDisconnect = () => {
    this.writeChar = null;
    this.notifyChar = null;
    this.onDisconnect?.();
  };
}
