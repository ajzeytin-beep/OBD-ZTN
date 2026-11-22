import { z } from "zod";

/**
 * Struktur eines Reparaturleitfadens. Dasselbe Schema dient als
 * Structured-Output-Format für Claude und als Datenmodell im Editor.
 */
export const RepairGuideSchema = z.object({
  title: z.string().describe("Kurzer, konkreter Titel, z. B. 'Zündaussetzer Zylinder 1 beheben'"),
  summary: z.string().describe("2–4 Sätze: Was bedeutet der Fehler, wie dringend ist er, darf weitergefahren werden?"),
  urgency: z.enum(["sofort", "bald", "beobachten"]).describe("Dringlichkeit der Reparatur"),
  difficulty: z.enum(["einfach", "mittel", "schwer", "werkstatt"]),
  estimatedTimeMinutes: z.number().describe("Geschätzte Arbeitszeit in Minuten für einen geübten Hobbyschrauber"),
  safetyWarnings: z.array(z.string()),
  tools: z.array(z.string()),
  parts: z.array(
    z.object({
      name: z.string(),
      note: z.string().describe("Hinweis zur Auswahl, z. B. 'nach FIN bestellen' – leer, wenn keiner"),
    }),
  ),
  probableCauses: z.array(
    z.object({
      cause: z.string(),
      likelihood: z.enum(["hoch", "mittel", "gering"]),
      reasoning: z.string().describe("Warum diese Ursache zu den Fehlercodes/Messwerten passt"),
    }),
  ),
  diagnosisSteps: z.array(
    z.object({
      title: z.string(),
      instruction: z.string(),
      expectedResult: z.string().describe("Sollwert bzw. was bei intaktem Bauteil zu sehen ist"),
    }),
  ),
  repairSteps: z.array(
    z.object({
      title: z.string(),
      instruction: z.string(),
      torqueSpec: z.string().describe("Anzugsdrehmoment, falls relevant; leer lassen, wenn nicht sicher bekannt"),
      caution: z.string().describe("Warnhinweis zu diesem Schritt; leer, wenn keiner"),
    }),
  ),
  verification: z.array(z.string()).describe("Wie man nach der Reparatur prüft, dass der Fehler behoben ist"),
  notes: z.string(),
});

export type RepairGuideContent = z.infer<typeof RepairGuideSchema>;
