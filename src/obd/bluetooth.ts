import type { Transport } from "./transport";

/**
 * Bekannte GATT-Services von BLE-ELM327-Adaptern, in der Reihenfolge, in der
 * sie probiert werden. Manche Adapter bieten mehrere davon an; der erste mit
 * passenden Merkmalen (Benachrichtigen + Schreiben) wird verwendet.
 */
// Immer in voller 128-Bit-Schreibweise: Bluefy (iOS) verarbeitet Kurzformen
// wie 0xFFF0 nicht zuverlässig.
const KNOWN_SERVICES: string[] = [
  "e7810a71-73ae-499d-8c15-faa9aef0c3f2", // Vgate iCar Pro BLE / 2S, vLinker, Veepeak
  "000018f0-0000-1000-8000-00805f9b34fb", // OBDLink CX / MX+ (BLE)
  "0000fff0-0000-1000-8000-00805f9b34fb", // viele China-Klone
  "0000ffe0-0000-1000-8000-00805f9b34fb", // HM-10-basierte Adapter
];

const BLE_CHUNK = 20;

type Char = BluetoothRemoteGATTCharacteristic;

/** Lesbare Beschreibung eines Fehlers – Bluefy (iOS) wirft teils nur Zahlencodes. */
function describe(e: unknown): string {
  if (e instanceof DOMException) return `${e.name}${e.message ? `: ${e.message}` : ""}`;
  if (e instanceof Error) return e.message;
  return `Fehlercode ${String(e)}`;
}

function props(c: Char): string {
  const p = c.properties;
  return [p.read && "read", p.write && "write", p.writeWithoutResponse && "writeNoResp", p.notify && "notify", p.indicate && "indicate"]
    .filter(Boolean)
    .join(",");
}

export class BluetoothTransport implements Transport {
  label = "Bluetooth LE";
  onData: ((chunk: string) => void) | null = null;
  onDisconnect: (() => void) | null = null;
  onLog: ((text: string) => void) | null = null;

  private device: BluetoothDevice | null = null;
  private writeChar: Char | null = null;
  private notifyChar: Char | null = null;
  /** Schreibverfahren in Wunschreihenfolge; bei Fehlern wird auf das nächste gewechselt. */
  private writeMethods: { name: string; fn: (c: Char, data: Uint8Array<ArrayBuffer>) => Promise<void> }[] = [];
  private decoder = new TextDecoder();
  private encoder = new TextEncoder();

  static isSupported(): boolean {
    return typeof navigator !== "undefined" && "bluetooth" in navigator;
  }

  private log(text: string) {
    this.onLog?.(`BLE: ${text}`);
  }

  /** Führt einen Schritt aus und nennt ihn in der Fehlermeldung. */
  private async step<T>(label: string, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      this.log(`${label} fehlgeschlagen – ${describe(e)}`);
      throw new Error(`${label} fehlgeschlagen (${describe(e)})`);
    }
  }

  async connect(): Promise<void> {
    try {
      this.device = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: KNOWN_SERVICES });
    } catch (e) {
      if (e instanceof DOMException && e.name === "NotFoundError") throw e; // Auswahl abgebrochen
      throw new Error(`Gerätesuche fehlgeschlagen (${describe(e)})`);
    }
    this.label = `Bluetooth: ${this.device.name ?? "Unbekannter Adapter"}`;
    this.log(`Gerät gewählt: ${this.device.name ?? "(ohne Namen)"}`);
    this.device.addEventListener("gattserverdisconnected", this.handleDisconnect);

    const server = await this.step("Verbindung zum Adapter", () => this.device!.gatt!.connect());
    this.log("GATT verbunden");

    // Alle passenden Kombinationen sammeln, damit wir bei Problemen ausweichen können
    const candidates: { service: string; notify: Char; write: Char }[] = [];
    for (const uuid of KNOWN_SERVICES) {
      let service: BluetoothRemoteGATTService;
      try {
        service = await server.getPrimaryService(uuid);
      } catch {
        continue; // Dienst gibt es an diesem Adapter nicht
      }
      let chars: Char[];
      try {
        chars = await service.getCharacteristics();
      } catch (e) {
        this.log(`Dienst ${service.uuid}: Merkmale nicht lesbar – ${describe(e)}`);
        continue;
      }
      this.log(`Dienst ${service.uuid}: ${chars.map((c) => `${c.uuid.slice(0, 8)}[${props(c)}]`).join(" ") || "keine Merkmale"}`);
      const canNotify = (c: Char) => c.properties.notify || c.properties.indicate;
      const canWrite = (c: Char) => c.properties.write || c.properties.writeWithoutResponse;
      // Bevorzugt ein Merkmal, das beides kann (so arbeiten die Vgate-Adapter)
      const both = chars.find((c) => canNotify(c) && canWrite(c));
      const notify = both ?? chars.find(canNotify);
      const write = both ?? chars.find(canWrite);
      if (notify && write) candidates.push({ service: service.uuid, notify, write });
    }
    if (candidates.length === 0) {
      server.disconnect();
      throw new Error("Am Gerät wurde kein passender OBD-Dienst gefunden. Ist es wirklich ein BLE-ELM327-Adapter?");
    }

    let lastError: unknown = null;
    for (const c of candidates) {
      try {
        c.notify.addEventListener("characteristicvaluechanged", this.handleValue);
        await c.notify.startNotifications();
        this.notifyChar = c.notify;
        this.writeChar = c.write;
        this.writeMethods = this.buildWriteMethods(c.write);
        this.log(`Verwende Dienst ${c.service}, Schreiben: ${this.writeMethods.map((m) => m.name).join(" → ")}`);
        return;
      } catch (e) {
        c.notify.removeEventListener("characteristicvaluechanged", this.handleValue);
        this.log(`Benachrichtigungen bei ${c.service} nicht möglich – ${describe(e)}`);
        lastError = e;
      }
    }
    server.disconnect();
    throw new Error(`Benachrichtigungen aktivieren fehlgeschlagen (${describe(lastError)})`);
  }

  private buildWriteMethods(c: Char) {
    const methods: { name: string; fn: (c: Char, data: Uint8Array<ArrayBuffer>) => Promise<void> }[] = [];
    if (c.properties.writeWithoutResponse && typeof c.writeValueWithoutResponse === "function") {
      methods.push({ name: "ohne Antwort", fn: (ch, d) => ch.writeValueWithoutResponse(d) });
    }
    if (c.properties.write && typeof c.writeValueWithResponse === "function") {
      methods.push({ name: "mit Antwort", fn: (ch, d) => ch.writeValueWithResponse(d) });
    }
    if (typeof c.writeValue === "function") {
      methods.push({ name: "klassisch", fn: (ch, d) => ch.writeValue(d) });
    }
    return methods;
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
      await this.writeChunk(bytes.slice(i, i + BLE_CHUNK));
    }
  }

  private async writeChunk(chunk: Uint8Array<ArrayBuffer>): Promise<void> {
    while (this.writeMethods.length > 0) {
      const m = this.writeMethods[0];
      try {
        await m.fn(this.writeChar!, chunk);
        return;
      } catch (e) {
        if (this.writeMethods.length === 1) throw new Error(`Senden fehlgeschlagen (${describe(e)})`);
        this.log(`Schreiben „${m.name}“ fehlgeschlagen – ${describe(e)}, wechsle Verfahren`);
        this.writeMethods.shift();
      }
    }
    throw new Error("Kein Schreibverfahren verfügbar");
  }

  private handleValue = (event: Event) => {
    const value = (event.target as Char).value;
    if (value) this.onData?.(this.decoder.decode(value, { stream: true }));
  };

  private handleDisconnect = () => {
    this.log("Verbindung getrennt");
    this.writeChar = null;
    this.notifyChar = null;
    this.onDisconnect?.();
  };
}
