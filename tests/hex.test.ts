import { describe, expect, it } from "vitest";
import { assembleMessages } from "../src/obd/hex";
import { parseDtcResponse, parseVinResponse } from "../src/obd/dtc";
import { PID_BY_NUMBER } from "../src/obd/pids";

describe("assembleMessages mit eingeschalteten CAN-Headern", () => {
  it("versteht Einzelrahmen (echte Antworten eines Vgate iCar Pro 2S)", () => {
    expect(assembleMessages(["7E804415E0009"])).toEqual([[0x41, 0x5e, 0x00, 0x09]]);
    expect(assembleMessages(["7E803410D00"])).toEqual([[0x41, 0x0d, 0x00]]);
    expect(assembleMessages(["7ED0441423A65"])).toEqual([[0x41, 0x42, 0x3a, 0x65]]);
    expect(assembleMessages(["7E8 03 41 05 7D"])).toEqual([[0x41, 0x05, 0x7d]]);
  });

  it("rechnet die Werte aus dem Protokoll korrekt um", () => {
    const v = (line: string) => {
      const [msg] = assembleMessages([line]);
      return PID_BY_NUMBER.get(msg[1])!.decode(msg.slice(2));
    };
    expect(v("7E804415E0009")).toBeCloseTo(0.45, 2); // Verbrauch l/h
    expect(v("7E803415C7A")).toBe(82); // Öltemperatur °C
    expect(v("7E80341057D")).toBe(85); // Kühlmittel °C
    expect(v("7ED0441423A65")).toBeCloseTo(14.949, 3); // Spannung V
  });

  it("setzt Mehrfachrahmen je Steuergerät zusammen (FIN)", () => {
    const lines = [
      "7E8 10 14 49 02 01 57 56 57",
      "7E8 21 5A 5A 5A 31 4B 5A 38",
      "7E8 22 57 31 32 33 34 35 36",
    ];
    expect(parseVinResponse(lines)).toBe("WVWZZZ1KZ8W123456");
  });

  it("liest Fehlercodes mit Headern von zwei Steuergeräten", () => {
    expect(parseDtcResponse(["7E8064302030101710000", "7E90443010700"], 0x43, true)).toEqual(["P0301", "P0171", "P0700"]);
  });
});
