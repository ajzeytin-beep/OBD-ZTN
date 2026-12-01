import { describe, expect, it } from "vitest";
import { Elm327 } from "../src/obd/elm327";
import { SimulatorTransport } from "../src/obd/simulator";
import type { Transport } from "../src/obd/transport";

async function connected() {
  const sim = new SimulatorTransport(0);
  const elm = new Elm327(sim);
  const info = await elm.initialize();
  return { sim, elm, info };
}

describe("Elm327 mit Simulator", () => {
  it("initialisiert und erkennt CAN", async () => {
    const { elm, info } = await connected();
    expect(info.version).toContain("ELM327");
    expect(info.isCan).toBe(true);
    expect(info.protocolName).toContain("CAN");
    expect(elm.supportedPids.has(0x0c)).toBe(true);
    expect(elm.supportedPids.has(0x5c)).toBe(true); // aus dem Bereich 0x41–0x60
  });

  it("liest Live-Werte", async () => {
    const { elm } = await connected();
    const rpm = await elm.readPid(0x0c);
    expect(rpm).toBeGreaterThan(500);
    expect(rpm).toBeLessThan(4000);
    expect(await elm.readPid(0x07)).toBeCloseTo(14.8, 0);
  });

  it("liest, meldet und löscht Fehlercodes", async () => {
    const { elm } = await connected();
    expect(await elm.readMonitorStatus()).toEqual({ milOn: true, dtcCount: 2 });
    expect(await elm.readDtcs()).toEqual([
      { code: "P0301", kind: "gespeichert" },
      { code: "P0171", kind: "gespeichert" },
      { code: "P0302", kind: "anstehend" },
    ]);
    await elm.clearDtcs();
    expect(await elm.readDtcs()).toEqual([]);
  });

  it("liest die Fahrgestellnummer", async () => {
    const { elm } = await connected();
    expect(await elm.readVin()).toBe("WVWZZZ1KZ8W123456");
  });

  it("serialisiert parallele Anfragen", async () => {
    const { elm } = await connected();
    const values = await Promise.all([elm.readPid(0x0d), elm.readPid(0x2f), elm.readPid(0x33)]);
    expect(values[1]).toBeCloseTo(62, 0);
    expect(values[2]).toBe(101);
  });

  it("liefert null bei NO DATA", async () => {
    const { sim, elm } = await connected();
    sim.supported.delete(0x5e);
    expect(await elm.readPid(0x5e)).toBeNull();
  });

  it("bricht bei Zeitüberschreitung ab und bleibt benutzbar", async () => {
    let silent = true;
    const inner = new SimulatorTransport(0);
    const flaky: Transport = {
      label: "flaky",
      onData: null,
      onDisconnect: null,
      connect: () => inner.connect(),
      disconnect: () => inner.disconnect(),
      write: (d) => (silent ? Promise.resolve() : inner.write(d)),
    };
    inner.onData = (c) => flaky.onData?.(c);
    const elm = new Elm327(flaky);
    await flaky.connect();
    await expect(elm.send("0100", 20)).rejects.toThrow("Zeitüberschreitung");
    silent = false;
    expect(await elm.send("ATE0", 200)).toEqual(["OK"]);
  });
});

describe("Elm327 bei verspäteten Antworten", () => {
  it("ordnet eine verspätete Antwort nicht dem nächsten Befehl zu", async () => {
    let delayNext = true;
    const inner = new SimulatorTransport(0);
    const slow: Transport = {
      label: "slow",
      onData: null,
      onDisconnect: null,
      connect: () => inner.connect(),
      disconnect: () => inner.disconnect(),
      write: async (d) => {
        if (delayNext) {
          delayNext = false;
          // Antwort kommt erst nach dem Timeout an
          inner.onData = (c) => setTimeout(() => slow.onData?.(c), 60);
          await inner.write(d);
          inner.onData = (c) => slow.onData?.(c);
          return;
        }
        await inner.write(d);
      },
    };
    inner.onData = (c) => slow.onData?.(c);
    const elm = new Elm327(slow);
    await slow.connect();
    await elm.send("ATE0", 200);
    delayNext = true;
    await expect(elm.readPid(0x33, 20)).rejects.toThrow("Zeitüberschreitung");
    await new Promise((r) => setTimeout(r, 100)); // verspätete Antwort trifft ein
    expect(await elm.readPid(0x2f, 200)).toBeCloseTo(62, 0); // nicht 101 (Luftdruck)
  });
});
