import { afterEach, describe, expect, it, vi } from "vitest";
import { BluetoothTransport } from "../src/obd/bluetooth";
import { Elm327 } from "../src/obd/elm327";
import { SimulatorTransport } from "../src/obd/simulator";

const VGATE = "e7810a71-73ae-499d-8c15-faa9aef0c3f2";

/** Nachgebauter BLE-Adapter; hinter dem Merkmal antwortet der ELM327-Simulator. */
function fakeAdapter(opts: { notifyFails?: Set<string>; writeNoRespFails?: boolean; services: string[] }) {
  const sim = new SimulatorTransport(0);
  void sim.connect();
  const makeChar = (service: string) => {
    const listeners: ((e: Event) => void)[] = [];
    const ch = {
      uuid: "bef8d6c9-9c21-4c9e-b632-bd58c1009f9f",
      value: null as DataView | null,
      properties: { read: true, write: true, writeWithoutResponse: true, notify: true, indicate: false },
      addEventListener: (_: string, fn: (e: Event) => void) => listeners.push(fn),
      removeEventListener: () => {},
      startNotifications: async () => {
        if (opts.notifyFails?.has(service)) throw 2; // so meldet Bluefy Fehler
        sim.onData = (text) => {
          ch.value = new DataView(new TextEncoder().encode(text).buffer);
          listeners.forEach((fn) => fn({ target: ch } as unknown as Event));
        };
        return ch;
      },
      stopNotifications: async () => ch,
      writeValueWithoutResponse: async (d: Uint8Array) => {
        if (opts.writeNoRespFails) throw 2;
        await sim.write(new TextDecoder().decode(d));
      },
      writeValueWithResponse: async (d: Uint8Array) => sim.write(new TextDecoder().decode(d)),
      writeValue: async (d: Uint8Array) => sim.write(new TextDecoder().decode(d)),
    };
    return ch;
  };
  const server = {
    getPrimaryService: async (uuid: string | number) => {
      const id = typeof uuid === "number" ? `0000${uuid.toString(16)}-0000-1000-8000-00805f9b34fb` : uuid;
      if (!opts.services.includes(id)) throw 2;
      return { uuid: id, getCharacteristics: async () => [makeChar(id)] };
    },
    disconnect: () => {},
  };
  const device = {
    name: "IOS-Vlink",
    addEventListener: () => {},
    removeEventListener: () => {},
    gatt: { connect: async () => server, disconnect: () => {} },
  };
  vi.stubGlobal("navigator", { bluetooth: { requestDevice: async () => device } });
}

afterEach(() => vi.unstubAllGlobals());

describe("BluetoothTransport", () => {
  it("weicht auf den nächsten Dienst und ein anderes Schreibverfahren aus", async () => {
    const fff0 = "0000fff0-0000-1000-8000-00805f9b34fb";
    fakeAdapter({ services: [VGATE, fff0], notifyFails: new Set([VGATE]), writeNoRespFails: true });
    const t = new BluetoothTransport();
    const log: string[] = [];
    t.onLog = (l) => log.push(l);
    const elm = new Elm327(t);
    const info = await elm.initialize();
    expect(info.isCan).toBe(true);
    expect(await elm.readPid(0x33)).toBe(101);
    expect(log.join("\n")).toContain("Benachrichtigungen bei " + VGATE + " nicht möglich – Fehlercode 2");
    expect(log.join("\n")).toContain("wechsle Verfahren");
  });

  it("nennt den fehlgeschlagenen Schritt statt nur „2“", async () => {
    fakeAdapter({ services: [VGATE], notifyFails: new Set([VGATE]) });
    const t = new BluetoothTransport();
    await expect(t.connect()).rejects.toThrow("Benachrichtigungen aktivieren fehlgeschlagen (Fehlercode 2)");
  });
});
