/**
 * Definitionen der Live-Daten (Mode 01, SAE J1979) mit Umrechnungsformeln.
 * A, B, ... sind die Datenbytes nach "41 <PID>".
 */
export interface PidDefinition {
  pid: number;
  name: string;
  unit: string;
  /** Anzahl Datenbytes in der Antwort */
  bytes: number;
  decode: (d: number[]) => number;
  /** Nachkommastellen für die Anzeige */
  digits: number;
  /** Sinnvoller Anzeigebereich für Balken */
  min: number;
  max: number;
}

const pct = (a: number) => (a * 100) / 255;
const trim = (a: number) => ((a - 128) * 100) / 128;
const temp = (a: number) => a - 40;
const word = (d: number[]) => d[0] * 256 + d[1];

export const PIDS: PidDefinition[] = [
  { pid: 0x04, name: "Motorlast", unit: "%", bytes: 1, decode: (d) => pct(d[0]), digits: 0, min: 0, max: 100 },
  { pid: 0x05, name: "Kühlmitteltemperatur", unit: "°C", bytes: 1, decode: (d) => temp(d[0]), digits: 0, min: -40, max: 130 },
  { pid: 0x06, name: "Kurzzeit-Gemischanpassung Bank 1", unit: "%", bytes: 1, decode: (d) => trim(d[0]), digits: 1, min: -25, max: 25 },
  { pid: 0x07, name: "Langzeit-Gemischanpassung Bank 1", unit: "%", bytes: 1, decode: (d) => trim(d[0]), digits: 1, min: -25, max: 25 },
  { pid: 0x08, name: "Kurzzeit-Gemischanpassung Bank 2", unit: "%", bytes: 1, decode: (d) => trim(d[0]), digits: 1, min: -25, max: 25 },
  { pid: 0x09, name: "Langzeit-Gemischanpassung Bank 2", unit: "%", bytes: 1, decode: (d) => trim(d[0]), digits: 1, min: -25, max: 25 },
  { pid: 0x0b, name: "Saugrohrdruck", unit: "kPa", bytes: 1, decode: (d) => d[0], digits: 0, min: 0, max: 255 },
  { pid: 0x0c, name: "Drehzahl", unit: "1/min", bytes: 2, decode: (d) => word(d) / 4, digits: 0, min: 0, max: 7000 },
  { pid: 0x0d, name: "Geschwindigkeit", unit: "km/h", bytes: 1, decode: (d) => d[0], digits: 0, min: 0, max: 250 },
  { pid: 0x0e, name: "Zündzeitpunkt", unit: "° v. OT", bytes: 1, decode: (d) => d[0] / 2 - 64, digits: 1, min: -20, max: 60 },
  { pid: 0x0f, name: "Ansauglufttemperatur", unit: "°C", bytes: 1, decode: (d) => temp(d[0]), digits: 0, min: -40, max: 100 },
  { pid: 0x10, name: "Luftmasse (MAF)", unit: "g/s", bytes: 2, decode: (d) => word(d) / 100, digits: 2, min: 0, max: 200 },
  { pid: 0x11, name: "Drosselklappenstellung", unit: "%", bytes: 1, decode: (d) => pct(d[0]), digits: 0, min: 0, max: 100 },
  { pid: 0x1f, name: "Laufzeit seit Motorstart", unit: "s", bytes: 2, decode: word, digits: 0, min: 0, max: 7200 },
  { pid: 0x21, name: "Strecke mit MIL an", unit: "km", bytes: 2, decode: word, digits: 0, min: 0, max: 10000 },
  { pid: 0x2c, name: "AGR-Sollwert", unit: "%", bytes: 1, decode: (d) => pct(d[0]), digits: 0, min: 0, max: 100 },
  { pid: 0x2f, name: "Tankfüllstand", unit: "%", bytes: 1, decode: (d) => pct(d[0]), digits: 0, min: 0, max: 100 },
  { pid: 0x31, name: "Strecke seit Fehlerlöschung", unit: "km", bytes: 2, decode: word, digits: 0, min: 0, max: 50000 },
  { pid: 0x33, name: "Luftdruck (barometrisch)", unit: "kPa", bytes: 1, decode: (d) => d[0], digits: 0, min: 60, max: 110 },
  { pid: 0x42, name: "Steuergerätespannung", unit: "V", bytes: 2, decode: (d) => word(d) / 1000, digits: 2, min: 10, max: 16 },
  { pid: 0x46, name: "Umgebungstemperatur", unit: "°C", bytes: 1, decode: (d) => temp(d[0]), digits: 0, min: -40, max: 60 },
  { pid: 0x5c, name: "Motoröltemperatur", unit: "°C", bytes: 1, decode: (d) => temp(d[0]), digits: 0, min: -40, max: 150 },
  { pid: 0x5e, name: "Kraftstoffverbrauch", unit: "l/h", bytes: 2, decode: (d) => word(d) / 20, digits: 1, min: 0, max: 30 },
];

export const PID_BY_NUMBER = new Map(PIDS.map((p) => [p.pid, p]));

export function pidHex(pid: number): string {
  return pid.toString(16).toUpperCase().padStart(2, "0");
}

/**
 * Wertet die "Unterstützte PIDs"-Bitmaske aus (Antwort auf 0100, 0120, 0140 …).
 * Bit 31 von A..D steht für PID base+1, Bit 0 für PID base+32.
 */
export function parseSupportedPids(base: number, data: number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < 32; i++) {
    const byte = data[Math.floor(i / 8)] ?? 0;
    if (byte & (0x80 >> i % 8)) out.push(base + i + 1);
  }
  return out;
}

/** Auswertung von PID 01 01: Kontrollleuchte (MIL) und Anzahl gespeicherter Fehler. */
export function parseMonitorStatus(data: number[]): { milOn: boolean; dtcCount: number } {
  const a = data[0] ?? 0;
  return { milOn: (a & 0x80) !== 0, dtcCount: a & 0x7f };
}
