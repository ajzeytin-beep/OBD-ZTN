import type { Transport } from "./transport";
import { assembleMessages, compact } from "./hex";
import { PID_BY_NUMBER, parseMonitorStatus, parseSupportedPids, pidHex } from "./pids";
import { type Dtc, isCanProtocol, parseDtcResponse, parseVinResponse, protocolName } from "./dtc";

export interface AdapterInfo {
  version: string;
  protocol: string;
  protocolName: string;
  isCan: boolean;
}

export interface PidReading {
  pid: number;
  value: number;
}

/** Antworten, bei denen das Fahrzeug nichts geliefert hat (keine echten Fehler). */
const NO_DATA = ["NO DATA", "NODATA"];
const ERRORS = [
  "UNABLE TO CONNECT",
  "CAN ERROR",
  "BUS ERROR",
  "BUS INIT: ...ERROR",
  "FB ERROR",
  "DATA ERROR",
  "BUFFER FULL",
  "STOPPED",
  "?",
];

export class ObdError extends Error {}

type Logger = (direction: "tx" | "rx", text: string) => void;

/**
 * Spricht das ELM327-Befehlsprotokoll über einen beliebigen Transport.
 * Befehle werden strikt nacheinander gesendet; die Antwort ist komplett,
 * sobald der Adapter das Prompt-Zeichen ">" schickt.
 */
export class Elm327 {
  private buffer = "";
  private pending: { resolve: (lines: string[]) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> } | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  info: AdapterInfo | null = null;
  supportedPids = new Set<number>();
  logger: Logger | null = null;

  constructor(readonly transport: Transport) {
    transport.onData = (chunk) => this.handleData(chunk);
  }

  private handleData(chunk: string) {
    this.buffer += chunk;
    const idx = this.buffer.indexOf(">");
    if (idx === -1) return;
    if (!this.pending) {
      // Verspätete Antwort auf einen bereits abgelaufenen Befehl: verwerfen,
      // sonst würde sie dem nächsten Befehl zugeordnet.
      this.logger?.("rx", `(verspätet, verworfen) ${this.buffer.slice(0, idx).trim()}`);
      this.buffer = this.buffer.slice(idx + 1);
      return;
    }
    const raw = this.buffer.slice(0, idx);
    this.buffer = this.buffer.slice(idx + 1);
    this.logger?.("rx", raw.trim());
    const lines = raw
      .split(/[\r\n]+/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && l !== "SEARCHING..." && !l.startsWith("BUS INIT"));
    const { resolve, timer } = this.pending;
    clearTimeout(timer);
    this.pending = null;
    resolve(lines);
  }

  /** Sendet einen Befehl und liefert die bereinigten Antwortzeilen. */
  send(command: string, timeoutMs = 5000): Promise<string[]> {
    const run = () =>
      new Promise<string[]>((resolve, reject) => {
        const timer = setTimeout(() => {
          this.pending = null;
          this.buffer = "";
          reject(new ObdError(`Zeitüberschreitung bei "${command}"`));
        }, timeoutMs);
        this.pending = { resolve, reject, timer };
        this.logger?.("tx", command);
        this.transport.write(command + "\r").catch((e: unknown) => {
          clearTimeout(timer);
          this.pending = null;
          reject(e instanceof Error ? e : new ObdError(String(e)));
        });
      });
    const result = this.queue.then(run, run);
    this.queue = result.catch(() => undefined);
    return result;
  }

  /** Wie send(), wirft aber bei Fehlermeldungen des Adapters. Leeres Array = keine Daten. */
  async query(command: string, timeoutMs?: number): Promise<string[]> {
    const lines = await this.send(command, timeoutMs);
    // Echo entfernen, falls ATE0 (noch) nicht aktiv ist
    const filtered = lines.filter((l) => compact(l) !== compact(command));
    const joined = filtered.join(" ").toUpperCase();
    if (NO_DATA.some((n) => joined.includes(n))) return [];
    const err = ERRORS.find((e) => joined === e || (e.length > 1 && joined.includes(e)));
    if (err) throw new ObdError(`Adapter meldet "${err}" bei "${command}"`);
    return filtered;
  }

  /** Verbindet den Transport und initialisiert den Adapter. */
  async initialize(): Promise<AdapterInfo> {
    await this.transport.connect();
    // Reset dauert bei manchen Adaptern ~1 s
    const reset = await this.send("ATZ", 4000).catch(() => [] as string[]);
    const version = reset.find((l) => /ELM|STN|OBD/i.test(l)) ?? "ELM327 (unbekannte Version)";
    for (const cmd of ["ATE0", "ATL0", "ATS0", "ATH0", "ATAT1", "ATSP0"]) {
      await this.send(cmd, 2000);
    }
    // Erster OBD-Befehl startet die automatische Protokollsuche (kann dauern)
    const supported0 = await this.query("0100", 15000);
    const dpn = compact((await this.send("ATDPN")).join(""));
    this.info = {
      version,
      protocol: dpn,
      protocolName: protocolName(dpn),
      isCan: isCanProtocol(dpn),
    };
    await this.loadSupportedPids(supported0);
    return this.info;
  }

  private async loadSupportedPids(first: string[]) {
    this.supportedPids.clear();
    let lines = first;
    for (let base = 0x00; base <= 0xa0; base += 0x20) {
      if (base > 0) {
        if (!this.supportedPids.has(base)) break;
        try {
          lines = await this.query(`01${pidHex(base)}`);
        } catch {
          break;
        }
      }
      for (const msg of assembleMessages(lines)) {
        if (msg[0] === 0x41 && msg[1] === base) {
          parseSupportedPids(base, msg.slice(2, 6)).forEach((p) => this.supportedPids.add(p));
        }
      }
    }
  }

  async disconnect(): Promise<void> {
    try {
      await this.transport.disconnect();
    } finally {
      this.info = null;
      this.supportedPids.clear();
    }
  }

  /** Liest einen Mode-01-PID und rechnet ihn in einen Messwert um (null = keine Daten). */
  async readPid(pid: number, timeoutMs?: number): Promise<number | null> {
    const def = PID_BY_NUMBER.get(pid);
    if (!def) throw new ObdError(`PID ${pidHex(pid)} ist nicht definiert`);
    const data = await this.readRaw(pid, timeoutMs);
    if (!data || data.length < def.bytes) return null;
    return def.decode(data);
  }

  private async readRaw(pid: number, timeoutMs?: number): Promise<number[] | null> {
    const lines = await this.query(`01${pidHex(pid)}`, timeoutMs);
    for (const msg of assembleMessages(lines)) {
      if (msg[0] === 0x41 && msg[1] === pid) return msg.slice(2);
    }
    return null;
  }

  async readMonitorStatus(): Promise<{ milOn: boolean; dtcCount: number } | null> {
    const data = await this.readRaw(0x01);
    return data ? parseMonitorStatus(data) : null;
  }

  async readBatteryVoltage(): Promise<number | null> {
    const lines = await this.send("ATRV");
    const m = /([\d.]+)\s*V/i.exec(lines.join(" "));
    return m ? parseFloat(m[1]) : null;
  }

  async readVin(): Promise<string | null> {
    try {
      return parseVinResponse(await this.query("0902", 8000));
    } catch {
      return null;
    }
  }

  /** Liest gespeicherte, anstehende und permanente Fehlercodes. */
  async readDtcs(): Promise<Dtc[]> {
    const isCan = this.info?.isCan ?? true;
    const result: Dtc[] = [];
    const modes: [string, number, Dtc["kind"]][] = [
      ["03", 0x43, "gespeichert"],
      ["07", 0x47, "anstehend"],
      ["0A", 0x4a, "permanent"],
    ];
    for (const [mode, response, kind] of modes) {
      let lines: string[];
      try {
        lines = await this.query(mode, 8000);
      } catch (e) {
        // Mode 0A kennen ältere Fahrzeuge nicht – das ist kein Fehler
        if (mode === "0A") continue;
        throw e;
      }
      for (const code of parseDtcResponse(lines, response, isCan)) {
        result.push({ code, kind });
      }
    }
    return result;
  }

  /** Löscht den Fehlerspeicher (Mode 04). Nur bei Zündung an / Motor aus ausführen. */
  async clearDtcs(): Promise<void> {
    const lines = await this.query("04", 8000);
    if (!lines.some((l) => compact(l).startsWith("44"))) {
      throw new ObdError("Das Steuergerät hat das Löschen nicht bestätigt.");
    }
  }
}
