import { assembleMessages } from "./hex";

export type DtcKind = "gespeichert" | "anstehend" | "permanent";

export interface Dtc {
  code: string;
  kind: DtcKind;
}

const SYSTEM_LETTERS = ["P", "C", "B", "U"];

/** Wandelt zwei Rohbytes in einen Fehlercode um, z. B. [0x03, 0x01] -> "P0301". */
export function decodeDtc(a: number, b: number): string {
  const letter = SYSTEM_LETTERS[(a & 0xc0) >> 6];
  const d1 = (a & 0x30) >> 4;
  const d2 = (a & 0x0f).toString(16);
  const rest = b.toString(16).padStart(2, "0");
  return `${letter}${d1}${d2}${rest}`.toUpperCase();
}

/**
 * Wertet die Antwort auf Mode 03 (gespeichert), 07 (anstehend) oder 0A (permanent) aus.
 *
 * Bei CAN (ISO 15765) folgt nach dem Antwortbyte ein Zählbyte mit der Anzahl
 * der Codes; bei älteren Protokollen kommen immer 3 Codes pro Zeile,
 * aufgefüllt mit 0000.
 */
export function parseDtcResponse(lines: string[], responseByte: number, isCan: boolean): string[] {
  const codes: string[] = [];
  for (const msg of assembleMessages(lines)) {
    if (msg[0] !== responseByte) continue;
    let payload = msg.slice(1);
    if (isCan) {
      const count = payload[0] ?? 0;
      payload = payload.slice(1, 1 + count * 2);
    }
    for (let i = 0; i + 1 < payload.length; i += 2) {
      const [a, b] = [payload[i], payload[i + 1]];
      if (a === 0 && b === 0) continue;
      const code = decodeDtc(a, b);
      if (!codes.includes(code)) codes.push(code);
    }
  }
  return codes;
}

/**
 * Wertet die Antwort auf 09 02 (Fahrgestellnummer) aus. Jede Nachricht beginnt
 * mit 49 02 <Nr>, danach folgen ASCII-Bytes.
 */
export function parseVinResponse(lines: string[]): string | null {
  let text = "";
  for (const msg of assembleMessages(lines)) {
    if (msg[0] !== 0x49 || msg[1] !== 0x02) continue;
    text += msg
      .slice(3)
      .map((b) => String.fromCharCode(b))
      .join("");
  }
  const vin = text.replace(/[^A-HJ-NPR-Z0-9]/g, "");
  return vin.length >= 17 ? vin.slice(-17) : null;
}

/** true, wenn die von ATDPN gemeldete Protokollnummer ein CAN-Protokoll ist. */
export function isCanProtocol(dpn: string): boolean {
  const p = dpn.trim().toUpperCase();
  const num = p.length === 2 && p.startsWith("A") ? p[1] : p;
  return ["6", "7", "8", "9", "A", "B", "C"].includes(num);
}

export const PROTOCOL_NAMES: Record<string, string> = {
  "1": "SAE J1850 PWM",
  "2": "SAE J1850 VPW",
  "3": "ISO 9141-2",
  "4": "ISO 14230-4 KWP (5 Baud Init)",
  "5": "ISO 14230-4 KWP (Fast Init)",
  "6": "ISO 15765-4 CAN (11 Bit, 500 kBaud)",
  "7": "ISO 15765-4 CAN (29 Bit, 500 kBaud)",
  "8": "ISO 15765-4 CAN (11 Bit, 250 kBaud)",
  "9": "ISO 15765-4 CAN (29 Bit, 250 kBaud)",
  A: "SAE J1939 CAN",
  B: "USER1 CAN",
  C: "USER2 CAN",
};

export function protocolName(dpn: string): string {
  const p = dpn.trim().toUpperCase();
  const num = p.length === 2 && p.startsWith("A") ? p[1] : p;
  return PROTOCOL_NAMES[num] ?? `Protokoll ${p}`;
}
