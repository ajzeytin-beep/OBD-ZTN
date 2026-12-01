import type { Transport } from "./transport";

/**
 * Bekannte GATT-Services von BLE-ELM327-Adaptern, in der Reihenfolge, in der
 * sie probiert werden. Manche Adapter bieten mehrere davon an; der erste mit
 * passenden Merkmalen (Benachrichtigen + Schreiben) wird verwendet.
 */
const KNOWN_SERVICES: BluetoothServiceUUID[] = [
  "e7810a71-73ae-499d-8c15-faa9aef0c3f2", // Vgate iCar Pro BLE / 2S, vLinker, Veepeak
  0x18f0, // OBDLink CX / MX+ (BLE)
  0xfff0, // viele China-Klone
  0xffe0, // HM-10-basierte Adapter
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
    for (const uuid of KNOWN_SERVICES) {
      let service: BluetoothRemoteGATTService;
      try {
        service = await server.getPrimaryService(uuid);
      } catch {
        continue; // Dienst gibt es an diesem Adapter nicht
      }
      const chars = await service.getCharacteristics();
      const canNotify = (c: BluetoothRemoteGATTCharacteristic) => c.properties.notify || c.properties.indicate;
      const canWrite = (c: BluetoothRemoteGATTCharacteristic) => c.properties.write || c.properties.writeWithoutResponse;
      // Bevorzugt ein Merkmal, das beides kann (so arbeiten die Vgate-Adapter)
      const both = chars.find((c) => canNotify(c) && canWrite(c));
      const notify = both ?? chars.find(canNotify);
      const write = both ?? chars.find(canWrite);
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
