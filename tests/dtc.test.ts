import { describe, expect, it } from "vitest";
import { decodeDtc, isCanProtocol, parseDtcResponse, parseVinResponse } from "../src/obd/dtc";
import { describeDtc } from "../src/obd/dtc-codes";

describe("decodeDtc", () => {
  it("dekodiert alle vier Systembuchstaben", () => {
    expect(decodeDtc(0x03, 0x01)).toBe("P0301");
    expect(decodeDtc(0x41, 0x23)).toBe("C0123");
    expect(decodeDtc(0x9a, 0xbc)).toBe("B1ABC");
    expect(decodeDtc(0xc1, 0x00)).toBe("U0100");
    expect(decodeDtc(0x24, 0x2f)).toBe("P242F");
  });
});

describe("parseDtcResponse", () => {
  it("CAN, ein Rahmen mit Zählbyte", () => {
    expect(parseDtcResponse(["43020301 0171"], 0x43, true)).toEqual(["P0301", "P0171"]);
  });

  it("CAN, keine Fehler", () => {
    expect(parseDtcResponse(["4300"], 0x43, true)).toEqual([]);
  });

  it("CAN, Mehrfachrahmen (mehr als 2 Codes)", () => {
    const lines = ["00A", "0:43040301030201", "1:71042000000000"];
    expect(parseDtcResponse(lines, 0x43, true)).toEqual(["P0301", "P0302", "P0171", "P0420"]);
  });

  it("CAN, zwei Steuergeräte antworten", () => {
    expect(parseDtcResponse(["4301 0301", "430107000"+"0"], 0x43, true)).toEqual(["P0301", "P0700"]);
  });

  it("K-Line/ISO 9141: drei Codes pro Zeile, mit 0000 aufgefüllt", () => {
    const lines = ["43 03 01 01 71 04 20", "43 01 33 00 00 00 00"];
    expect(parseDtcResponse(lines, 0x43, false)).toEqual(["P0301", "P0171", "P0420", "P0133"]);
  });

  it("ignoriert Antworten anderer Modi", () => {
    expect(parseDtcResponse(["4701 0301"], 0x43, true)).toEqual([]);
  });
});

describe("parseVinResponse", () => {
  it("CAN-Mehrfachrahmen", () => {
    const lines = [
      "014",
      "0:490201575657",
      "1:5A5A5A314B5A38",
      "2:57313233343536",
    ];
    expect(parseVinResponse(lines)).toBe("WVWZZZ1KZ8W123456");
  });

  it("K-Line, eine Zeile pro Block", () => {
    const vin = "1G1JC5444R7252367";
    const padded = [0, 0, 0, ...[...vin].map((c) => c.charCodeAt(0))];
    const lines: string[] = [];
    for (let i = 0; i < 5; i++) {
      const chunk = padded.slice(i * 4, i * 4 + 4).map((b) => b.toString(16).padStart(2, "0")).join(" ");
      lines.push(`49 02 0${i + 1} ${chunk}`);
    }
    expect(parseVinResponse(lines)).toBe(vin);
  });

  it("liefert null ohne Daten", () => {
    expect(parseVinResponse([])).toBeNull();
  });
});

describe("isCanProtocol", () => {
  it("erkennt CAN und Nicht-CAN", () => {
    expect(isCanProtocol("A6")).toBe(true);
    expect(isCanProtocol("6")).toBe(true);
    expect(isCanProtocol("A")).toBe(true);
    expect(isCanProtocol("3")).toBe(false);
    expect(isCanProtocol("A5")).toBe(false);
  });
});

describe("describeDtc", () => {
  it("kennt häufige Codes und ordnet unbekannte ein", () => {
    expect(describeDtc("P0301")).toContain("Zylinder 1");
    expect(describeDtc("P041B")).toBe("AGR-Temperatursensor B – Bereich/Funktion");
    expect(describeDtc("P0399")).toContain("Zündsystem");
    expect(describeDtc("B1234")).toContain("Karosserie");
  });
});
