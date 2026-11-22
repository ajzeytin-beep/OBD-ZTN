import type { Transport } from "./transport";
import { bytesToHex } from "./hex";
import { PIDS, pidHex } from "./pids";

/**
 * Simuliert einen ELM327 an einem Benziner mit CAN-Bus (11 Bit, 500 kBaud),
 * damit die App ohne Fahrzeug und Adapter entwickelt und getestet werden kann.
 *
 * Simulierter Zustand: Zündaussetzer Zylinder 1 (P0301) und mageres Gemisch
 * (P0171), passend dazu erhöhte Langzeit-Gemischanpassung.
 */
export class SimulatorTransport implements Transport {
  label = "Simulator (Benziner, CAN)";
  onData: ((chunk: string) => void) | null = null;
  onDisconnect: (() => void) | null = null;

  /** Antwortverzögerung in ms (0 für Tests). */
  constructor(private readonly latencyMs = 25) {}

  private connected = false;
  private echo = true;
  private start = Date.now();
  storedDtcs = ["P0301", "P0171"];
  pendingDtcs = ["P0302"];
  vin = "WVWZZZ1KZ8W123456";
  supported = new Set<number>([0x01, ...PIDS.map((p) => p.pid)]);

  async connect(): Promise<void> {
    this.connected = true;
    this.start = Date.now();
  }

  async disconnect(): Promise<void> {
    this.connected = false;
  }

  async write(data: string): Promise<void> {
    if (!this.connected) throw new Error("Simulator nicht verbunden");
    const cmd = data.replace(/[\s\r\n]/g, "").toUpperCase();
    const reply = this.respond(cmd);
    const text = (this.echo ? cmd + "\r" : "") + reply.join("\r") + "\r\r>";
    // In zwei Stücken ausliefern, damit das Puffern im Treiber mitgetestet wird
    const mid = Math.floor(text.length / 2);
    const deliver = () => {
      this.onData?.(text.slice(0, mid));
      this.onData?.(text.slice(mid));
    };
    if (this.latencyMs > 0) setTimeout(deliver, this.latencyMs);
    else queueMicrotask(deliver);
  }

  private respond(cmd: string): string[] {
    if (cmd === "ATZ") {
      this.echo = true;
      return ["", "ELM327 v1.5 (Simulator)"];
    }
    if (cmd === "ATE0") {
      this.echo = false;
      return ["OK"];
    }
    if (cmd === "ATE1") {
      this.echo = true;
      return ["OK"];
    }
    if (cmd === "ATDPN") return ["A6"];
    if (cmd === "ATRV") return [`${(12.4 + Math.random() * 0.3 + (this.rpm() > 0 ? 1.7 : 0)).toFixed(1)}V`];
    if (cmd.startsWith("AT")) return ["OK"];

    if (cmd === "03") return [this.dtcFrame(0x43, this.storedDtcs)];
    if (cmd === "07") return [this.dtcFrame(0x47, this.pendingDtcs)];
    if (cmd === "0A") return ["4A00"];
    if (cmd === "04") {
      this.storedDtcs = [];
      this.pendingDtcs = [];
      return ["44"];
    }
    if (cmd === "0902") return this.vinFrames();

    if (cmd.startsWith("01") && cmd.length === 4) {
      const pid = parseInt(cmd.slice(2), 16);
      if (pid % 0x20 === 0) return [`41${cmd.slice(2)}${this.supportMask(pid)}`];
      const data = this.pidData(pid);
      return data ? [`41${pidHex(pid)}${bytesToHex(data)}`] : ["NO DATA"];
    }
    return ["?"];
  }

  private supportMask(base: number): string {
    const bytes = [0, 0, 0, 0];
    for (let i = 0; i < 32; i++) {
      const pid = base + i + 1;
      const hasNextRange = i === 31 && [...this.supported].some((p) => p > base + 32);
      if (this.supported.has(pid) || hasNextRange) bytes[Math.floor(i / 8)] |= 0x80 >> i % 8;
    }
    return bytesToHex(bytes);
  }

  private dtcFrame(response: number, codes: string[]): string {
    const bytes = [response, codes.length];
    for (const code of codes) {
      const sys = "PCBU".indexOf(code[0]);
      const a = (sys << 6) | (parseInt(code[1], 16) << 4) | parseInt(code[2], 16);
      bytes.push(a, parseInt(code.slice(3), 16));
    }
    return bytesToHex(bytes);
  }

  private vinFrames(): string[] {
    const payload = [0x49, 0x02, 0x01, ...[...this.vin].map((c) => c.charCodeAt(0))];
    const lines = [payload.length.toString(16).toUpperCase().padStart(3, "0")];
    lines.push(`0:${bytesToHex(payload.slice(0, 6))}`);
    for (let i = 6, n = 1; i < payload.length; i += 7, n++) {
      const chunk = payload.slice(i, i + 7);
      while (chunk.length < 7) chunk.push(0);
      lines.push(`${n.toString(16).toUpperCase()}:${bytesToHex(chunk)}`);
    }
    return lines;
  }

  /** Ein simulierter Fahrzyklus: Leerlauf, Beschleunigen, Konstantfahrt. */
  private phase(): number {
    return ((Date.now() - this.start) / 1000) % 60;
  }

  private rpm(): number {
    const t = this.phase();
    const jitter = (Math.random() - 0.5) * 60;
    if (t < 15) return 780 + jitter + (Math.random() < 0.08 ? -150 : 0); // Aussetzer
    if (t < 25) return 800 + (t - 15) * 280 + jitter;
    if (t < 50) return 2400 + Math.sin(t) * 150 + jitter;
    return 1500 - (t - 50) * 70 + jitter;
  }

  private speed(): number {
    const t = this.phase();
    if (t < 15) return 0;
    if (t < 25) return (t - 15) * 9;
    if (t < 50) return 90 + Math.sin(t / 3) * 4;
    return Math.max(0, 90 - (t - 50) * 9);
  }

  private warmup(): number {
    return Math.min(1, (Date.now() - this.start) / 120000);
  }

  private pidData(pid: number): number[] | null {
    if (!this.supported.has(pid)) return null;
    const rpm = this.rpm();
    const load = Math.min(100, 18 + (rpm - 750) / 40);
    const u8 = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
    const u16 = (v: number) => {
      const n = Math.max(0, Math.min(65535, Math.round(v)));
      return [n >> 8, n & 0xff];
    };
    const pctB = (p: number) => u8((p * 255) / 100);
    const trimB = (p: number) => u8((p * 128) / 100 + 128);
    switch (pid) {
      case 0x01: {
        const count = this.storedDtcs.length;
        return [(count > 0 ? 0x80 : 0) | count, 0x07, 0xe5, 0x00];
      }
      case 0x04: return [pctB(load)];
      case 0x05: return [u8(20 + this.warmup() * 70 + 40)];
      case 0x06: return [trimB(4 + (Math.random() - 0.5) * 6)];
      case 0x07: return [trimB(14.8)];
      case 0x08: return [trimB((Math.random() - 0.5) * 4)];
      case 0x09: return [trimB(1.6)];
      case 0x0b: return [u8(30 + load * 0.6)];
      case 0x0c: return u16(rpm * 4);
      case 0x0d: return [u8(this.speed())];
      case 0x0e: return [u8((12 + load / 10 + 64) * 2)];
      case 0x0f: return [u8(28 + 40)];
      case 0x10: return u16((2.5 + (rpm - 750) / 120) * 100);
      case 0x11: return [pctB(14 + load / 3)];
      case 0x1f: return u16((Date.now() - this.start) / 1000);
      case 0x21: return u16(37);
      case 0x2c: return [pctB(rpm < 1000 ? 0 : 12)];
      case 0x2f: return [pctB(62)];
      case 0x31: return u16(1240);
      case 0x33: return [101];
      case 0x42: return u16((rpm > 0 ? 14.1 : 12.5) * 1000);
      case 0x46: return [u8(12 + 40)];
      case 0x5c: return [u8(15 + this.warmup() * 80 + 40)];
      case 0x5e: return u16((0.7 + load / 12) * 20);
      default: return null;
    }
  }
}
