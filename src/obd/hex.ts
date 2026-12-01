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
 * - Bei eingeschalteten Headern (11-Bit-CAN, z. B. "7E8 04 41 5E 00 09") werden
 *   Absender-ID und ISO-TP-Steuerbyte entfernt; Mehrfachrahmen werden je
 *   Steuergerät zusammengesetzt. Manche Adapter ignorieren ATH0 oder wurden von
 *   anderen Apps umkonfiguriert, deshalb verstehen wir beide Formate.
 */
export function assembleMessages(lines: string[]): number[][] {
  const messages: number[][] = [];
  let multi: { length: number; hex: string } | null = null;
  const tp = new Map<string, { length: number; data: number[] }>();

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
    const headered = /^(7E[8-9A-F])((?:[0-9A-F]{2})+)$/.exec(line);
    if (headered) {
      flush();
      const [id, bytes] = [headered[1], hexToBytes(headered[2])];
      const pci = bytes[0] >> 4;
      if (pci === 0) {
        messages.push(bytes.slice(1, 1 + (bytes[0] & 0x0f)));
      } else if (pci === 1) {
        tp.set(id, { length: ((bytes[0] & 0x0f) << 8) | bytes[1], data: bytes.slice(2) });
      } else if (pci === 2) {
        const m = tp.get(id);
        if (m) {
          m.data.push(...bytes.slice(1));
          if (m.data.length >= m.length) {
            messages.push(m.data.slice(0, m.length));
            tp.delete(id);
          }
        }
      }
    } else if (/^[0-9A-F]{3}$/.test(line)) {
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
