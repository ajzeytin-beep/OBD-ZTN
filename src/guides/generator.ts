import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { RepairGuideSchema, type RepairGuideContent } from "./schema";
import type { LiveValue, Vehicle } from "../data/models";
import { describeDtc } from "../obd/dtc-codes";
import type { Dtc } from "../obd/dtc";
import type { Settings } from "../data/settings";

export interface GuideRequest {
  vehicle: Vehicle | null;
  dtcs: Dtc[];
  symptoms: string;
  liveData: LiveValue[];
}

const SYSTEM_PROMPT = `Du bist ein erfahrener Kfz-Meister und schreibst Reparaturleitfäden für technisch versierte Hobbyschrauber auf Deutsch.

Arbeitsweise:
- Leite die wahrscheinlichsten Ursachen aus Fehlercodes, Fahrzeug, Symptomen und Live-Daten ab und begründe sie mit den konkreten Werten. Ordne nach Wahrscheinlichkeit und beginne die Diagnose mit den günstigsten und schnellsten Prüfungen.
- Gib bei Diagnoseschritten messbare Sollwerte an (z. B. Widerstand, Spannung, Gemischanpassung), soweit sie allgemein gültig sind. Wenn ein Wert fahrzeugspezifisch ist und du ihn nicht sicher kennst, schreibe "laut Herstellerangabe" statt einen Wert zu raten. Das gilt besonders für Anzugsdrehmomente.
- Nenne Sicherheitshinweise, die für diese Arbeit wirklich gelten: Hochvolt bei Hybrid/Elektro (nur mit Qualifikation), Kraftstoffsystem unter Druck, heißer Motor, Airbag, Fahrzeug sicher aufbocken.
- Wenn die Reparatur Spezialwerkzeug, Codierung/Anlernen per Herstellerdiagnose oder eine Hebebühne erfordert, sag das klar und setze die Schwierigkeit entsprechend, notfalls auf "werkstatt".
- Wenn die Angaben für eine sichere Aussage nicht reichen, sag das in "notes" und nenne, welche Daten weiterhelfen würden.`;

function buildUserMessage(req: GuideRequest): string {
  const v = req.vehicle;
  const vehicle = v
    ? [
        `Hersteller: ${v.make || "unbekannt"}`,
        `Modell: ${v.model || "unbekannt"}`,
        `Baujahr: ${v.year || "unbekannt"}`,
        `Motor: ${v.engine || "unbekannt"}`,
        `Kraftstoff/Antrieb: ${v.fuel || "unbekannt"}`,
        v.vin && `FIN: ${v.vin}`,
        v.mileageKm && `Kilometerstand: ${v.mileageKm} km`,
        v.notes && `Notizen: ${v.notes}`,
      ]
        .filter(Boolean)
        .join("\n")
    : "Keine Fahrzeugdaten angegeben.";

  const dtcs = req.dtcs.length
    ? req.dtcs.map((d) => `- ${d.code} (${d.kind}): ${describeDtc(d.code)}`).join("\n")
    : "Keine Fehlercodes.";

  const live = req.liveData.length
    ? req.liveData.map((l) => `- ${l.name}: ${l.value} ${l.unit}`).join("\n")
    : "Keine Live-Daten aufgezeichnet.";

  return `Erstelle einen Reparaturleitfaden für folgendes Fahrzeug und Fehlerbild.

<fahrzeug>
${vehicle}
</fahrzeug>

<fehlercodes>
${dtcs}
</fehlercodes>

<symptome>
${req.symptoms.trim() || "Keine Angaben."}
</symptome>

<live_daten>
${live}
</live_daten>`;
}

export class GuideGenerationError extends Error {}

/**
 * Erzeugt einen Leitfadenentwurf mit Claude.
 *
 * Hinweis: Der Aufruf erfolgt direkt aus dem Browser mit dem API-Schlüssel des
 * Nutzers (dangerouslyAllowBrowser). Das ist für eine private App auf dem
 * eigenen Gerät vertretbar; für eine öffentlich gehostete Version gehört der
 * Aufruf hinter einen eigenen Server, damit der Schlüssel nicht im Browser liegt.
 */
export async function generateGuide(
  req: GuideRequest,
  settings: Settings,
  onProgress?: (chars: number) => void,
  signal?: AbortSignal,
): Promise<RepairGuideContent> {
  if (!settings.apiKey) {
    throw new GuideGenerationError("Bitte zuerst in den Einstellungen einen Anthropic-API-Schlüssel hinterlegen.");
  }
  const client = new Anthropic({ apiKey: settings.apiKey, dangerouslyAllowBrowser: true });

  let chars = 0;
  try {
    const stream = client.beta.messages.stream(
      {
        model: settings.model,
        max_tokens: 64000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: settings.effort, format: betaZodOutputFormat(RepairGuideSchema) },
        system: SYSTEM_PROMPT,
        messages: [{ role: "user", content: buildUserMessage(req) }],
      },
      { signal },
    );
    stream.on("text", (delta) => {
      chars += delta.length;
      onProgress?.(chars);
    });
    const message = await stream.finalMessage();

    if (message.stop_reason === "refusal") {
      throw new GuideGenerationError("Die Anfrage wurde vom Modell abgelehnt. Bitte Beschreibung anpassen.");
    }
    if (message.stop_reason === "max_tokens") {
      throw new GuideGenerationError("Die Antwort wurde abgeschnitten. Bitte erneut versuchen.");
    }
    if (!message.parsed_output) {
      throw new GuideGenerationError("Die Antwort konnte nicht als Leitfaden gelesen werden.");
    }
    return message.parsed_output;
  } catch (e) {
    if (e instanceof GuideGenerationError) throw e;
    if (e instanceof Anthropic.APIUserAbortError) throw new GuideGenerationError("Abgebrochen.");
    if (e instanceof Anthropic.AuthenticationError) throw new GuideGenerationError("API-Schlüssel ungültig.");
    if (e instanceof Anthropic.PermissionDeniedError) throw new GuideGenerationError("Keine Berechtigung für dieses Modell.");
    if (e instanceof Anthropic.RateLimitError) throw new GuideGenerationError("Zu viele Anfragen – bitte kurz warten.");
    if (e instanceof Anthropic.APIConnectionError) throw new GuideGenerationError("Keine Verbindung zur Claude-API (Internet prüfen).");
    if (e instanceof Anthropic.APIError) throw new GuideGenerationError(`API-Fehler ${e.status ?? ""}: ${e.message}`);
    throw e;
  }
}
