import { describe, expect, it } from "vitest";
import { PID_BY_NUMBER, parseMonitorStatus, parseSupportedPids } from "../src/obd/pids";

const decode = (pid: number, bytes: number[]) => PID_BY_NUMBER.get(pid)!.decode(bytes);

describe("PID-Formeln", () => {
  it("rechnet Standardwerte korrekt um", () => {
    expect(decode(0x0c, [0x1a, 0xf8])).toBe(1726);
    expect(decode(0x05, [0x7b])).toBe(83);
    expect(decode(0x0d, [0x50])).toBe(80);
    expect(decode(0x07, [0x80])).toBe(0);
    expect(decode(0x07, [0x93])).toBeCloseTo(14.84, 1);
    expect(decode(0x42, [0x37, 0x14])).toBeCloseTo(14.1, 2);
    expect(decode(0x11, [0xff])).toBe(100);
  });
});

describe("parseSupportedPids", () => {
  it("wertet die Bitmaske aus", () => {
    // BE 1F A8 13 ist eine typische Antwort auf 0100
    const pids = parseSupportedPids(0x00, [0xbe, 0x1f, 0xa8, 0x13]);
    expect(pids).toEqual([0x01, 0x03, 0x04, 0x05, 0x06, 0x07, 0x0c, 0x0d, 0x0e, 0x0f, 0x10, 0x11, 0x13, 0x15, 0x1c, 0x1f, 0x20]);
  });
});

describe("parseMonitorStatus", () => {
  it("liest MIL und Fehleranzahl", () => {
    expect(parseMonitorStatus([0x82, 0x07, 0xe5, 0x00])).toEqual({ milOn: true, dtcCount: 2 });
    expect(parseMonitorStatus([0x00, 0x07, 0xe5, 0x00])).toEqual({ milOn: false, dtcCount: 0 });
  });
});
