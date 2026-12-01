import { Elm327, type AdapterInfo } from "../obd/elm327";
import type { Transport } from "../obd/transport";
import type { Dtc } from "../obd/dtc";
import type { LiveValue } from "../data/models";

type Listener = () => void;

/** Zentraler Laufzeitzustand (Verbindung, zuletzt gelesene Daten). */
class AppState {
  elm: Elm327 | null = null;
  info: AdapterInfo | null = null;
  connecting = false;
  vin: string | null = null;
  batteryVoltage: number | null = null;
  milOn: boolean | null = null;
  dtcs: Dtc[] = [];
  dtcsReadAt: string | null = null;
  liveSnapshot: LiveValue[] = [];
  log: string[] = [];
  activeVehicleId: string | null = readActiveVehicle();
  private listeners = new Set<Listener>();

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit() {
    this.listeners.forEach((fn) => fn());
  }

  get connected(): boolean {
    return this.elm !== null && this.info !== null;
  }

  setActiveVehicle(id: string | null) {
    this.activeVehicleId = id;
    try {
      if (id) localStorage.setItem("obd-ztn-active-vehicle", id);
      else localStorage.removeItem("obd-ztn-active-vehicle");
    } catch {
      /* ignorieren */
    }
    this.emit();
  }

  async connect(transport: Transport) {
    if (this.elm) await this.disconnect();
    this.connecting = true;
    this.emit();
    const elm = new Elm327(transport);
    const push = (line: string) => {
      const t = new Date().toLocaleTimeString("de-DE");
      this.log.push(`${t} ${line}`);
      if (this.log.length > 300) this.log.splice(0, this.log.length - 300);
    };
    elm.logger = (dir, text) => push(`${dir === "tx" ? "→" : "←"} ${text.replace(/\r/g, " ⏎ ")}`);
    transport.onLog = (text) => push(`ℹ ${text}`);
    transport.onDisconnect = () => {
      this.reset();
      this.emit();
    };
    try {
      this.info = await elm.initialize();
      this.elm = elm;
      this.vin = await elm.readVin();
      this.batteryVoltage = await elm.readBatteryVoltage().catch(() => null);
      const status = await elm.readMonitorStatus().catch(() => null);
      this.milOn = status?.milOn ?? null;
    } catch (e) {
      transport.onLog?.(`Abbruch: ${e instanceof Error ? e.message : String(e)}`);
      await transport.disconnect().catch(() => {});
      this.reset();
      throw e;
    } finally {
      this.connecting = false;
      this.emit();
    }
  }

  async disconnect() {
    const elm = this.elm;
    this.reset();
    this.emit();
    await elm?.disconnect().catch(() => {});
  }

  private reset() {
    this.elm = null;
    this.info = null;
    this.vin = null;
    this.batteryVoltage = null;
    this.milOn = null;
  }
}

function readActiveVehicle(): string | null {
  try {
    return localStorage.getItem("obd-ztn-active-vehicle");
  } catch {
    return null;
  }
}

export const app = new AppState();
