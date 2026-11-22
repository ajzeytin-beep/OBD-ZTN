/** Einstellungen im localStorage (nur in diesem Browser gespeichert). */
export interface Settings {
  apiKey: string;
  model: string;
  effort: "low" | "medium" | "high";
  baudRate: number;
}

export const MODELS: { id: string; label: string }[] = [
  { id: "claude-opus-5-5", label: "Claude Opus 5.5 (beste Qualität, empfohlen)" },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5 (schneller, günstiger)" },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5 (am schnellsten, am günstigsten)" },
];

const KEY = "obd-ztn-settings";
const DEFAULTS: Settings = { apiKey: "", model: "claude-opus-5-5", effort: "high", baudRate: 38400 };

export function loadSettings(): Settings {
  try {
    return { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Settings>) };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* privater Modus o. Ä. – Einstellungen gelten dann nur für diese Sitzung */
  }
}
