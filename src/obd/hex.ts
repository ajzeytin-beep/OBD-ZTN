/** Hilfsfunktionen für die Hex-Antworten des ELM327. */

/** Entfernt Leerzeichen und macht alles groß: "41 0c 1a f8" -> "410C1AF8". */
export function compact(line: string): string {
  return line.replace(/\s+/g, "").toUpperCase();
}

export function isHex(s: string): boolean {
  return /^[0-9A-F]+$/.test(s) && s.length % 2 === 0;
}

export function hexToBytes(hex: string): number[] {
  const out: number[] = [];
  for (let i = 0; i + 1 < hex.length; i += 2) out.push(parseInt(hex.slice(i, i + 2), 16));
  return out;
}

export function bytesToHex(bytes: number[]): string {
  return bytes.map((b) => b.toString(16).toUpperCase().padStart(2, "0")).join("");
}

/**
 * Fasst die Antwortzeilen eines Befehls zu Nachrichten (Byte-Arrays) zusammen.
 *
 * - Einzelne Zeilen (eine pro Steuergerät) werden je zu einer Nachricht.
 * - CAN-Mehrfachrahmen bei ausgeschalteten Headern sehen so aus:
 *     "014"            <- Gesamtlänge in Bytes (hex)
 *     "0:490201314731"
 *     "1:4A433534..."
 *   und werden zu einer Nachricht zusammengesetzt und auf die Länge gekürzt.
 */
export function assembleMessages(lines: string[]): number[][] {
  const messages: number[][] = [];
  let multi: { length: number; hex: string } | null = null;

  const flush = () => {
    if (multi) {
      messages.push(hexToBytes(multi.hex).slice(0, multi.length));
      multi = null;
    }
  };

  for (const raw of lines) {
    const line = compact(raw);
    if (!line) continue;
    const frame = /^([0-9A-F]):([0-9A-F]*)$/.exec(line);
    if (/^[0-9A-F]{3}$/.test(line)) {
      flush();
      multi = { length: parseInt(line, 16), hex: "" };
    } else if (frame && multi) {
      multi.hex += frame[2];
    } else if (isHex(line)) {
      flush();
      messages.push(hexToBytes(line));
    }
  }
  flush();
  return messages;
}
