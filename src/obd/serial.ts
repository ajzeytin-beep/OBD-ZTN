import type { Transport } from "./transport";

/**
 * Verbindung über die Web Serial API: USB-ELM327-Adapter oder ein am
 * Laptop gekoppelter Bluetooth-Classic-Adapter (erscheint als COM-/rfcomm-Port).
 */
export class SerialTransport implements Transport {
  label = "Seriell";
  onData: ((chunk: string) => void) | null = null;
  onDisconnect: (() => void) | null = null;

  private port: SerialPort | null = null;
  private reader: ReadableStreamDefaultReader<string> | null = null;
  private readLoop: Promise<void> | null = null;
  private encoder = new TextEncoder();
  private closing = false;

  constructor(private readonly baudRate = 38400) {}

  static isSupported(): boolean {
    return typeof navigator !== "undefined" && "serial" in navigator;
  }

  async connect(): Promise<void> {
    this.port = await navigator.serial.requestPort();
    await this.port.open({ baudRate: this.baudRate });
    const info = this.port.getInfo();
    this.label = `Seriell (${this.baudRate} Baud${info.usbVendorId ? `, USB ${info.usbVendorId.toString(16)}` : ""})`;
    this.closing = false;

    const decoder = new TextDecoderStream();
    // Fehler der Pipe werden über den Reader sichtbar.
    void this.port.readable!.pipeTo(decoder.writable as WritableStream<Uint8Array>).catch(() => {});
    this.reader = decoder.readable.getReader();
    this.readLoop = this.runReadLoop();
  }

  private async runReadLoop(): Promise<void> {
    try {
      while (this.reader) {
        const { value, done } = await this.reader.read();
        if (done) break;
        if (value) this.onData?.(value);
      }
    } catch {
      /* Port getrennt */
    }
    if (!this.closing) this.onDisconnect?.();
  }

  async disconnect(): Promise<void> {
    this.closing = true;
    try {
      await this.reader?.cancel();
    } catch {
      /* ignorieren */
    }
    this.reader = null;
    await this.readLoop;
    try {
      await this.port?.close();
    } catch {
      /* ignorieren */
    }
    this.port = null;
  }

  async write(data: string): Promise<void> {
    if (!this.port?.writable) throw new Error("Nicht verbunden");
    const writer = this.port.writable.getWriter();
    try {
      await writer.write(this.encoder.encode(data));
    } finally {
      writer.releaseLock();
    }
  }
}
