import type { RepairGuide, Vehicle } from "../data/models";
import { vehicleTitle } from "../data/models";

const list = (items: string[]) => items.filter(Boolean).map((i) => `- ${i}`).join("\n");

/** Exportiert einen Leitfaden als Markdown (zum Teilen, Drucken, Archivieren). */
export function guideToMarkdown(g: RepairGuide, vehicle: Vehicle | null): string {
  const out: string[] = [`# ${g.title || "Reparaturleitfaden"}`, ""];
  const meta = [
    vehicle && `**Fahrzeug:** ${vehicleTitle(vehicle)}${vehicle.engine ? ` (${vehicle.engine})` : ""}`,
    g.dtcCodes.length > 0 && `**Fehlercodes:** ${g.dtcCodes.join(", ")}`,
    `**Dringlichkeit:** ${g.urgency} · **Schwierigkeit:** ${g.difficulty} · **Zeit:** ca. ${g.estimatedTimeMinutes} min`,
  ].filter(Boolean);
  out.push(meta.join("  \n"), "");
  if (g.summary) out.push(g.summary, "");
  if (g.safetyWarnings.length) out.push("## ⚠️ Sicherheit", list(g.safetyWarnings), "");
  if (g.probableCauses.length) {
    out.push("## Mögliche Ursachen");
    g.probableCauses.forEach((c) => out.push(`- **${c.cause}** (${c.likelihood}): ${c.reasoning}`));
    out.push("");
  }
  if (g.tools.length) out.push("## Werkzeug", list(g.tools), "");
  if (g.parts.length) out.push("## Teile", list(g.parts.map((p) => (p.note ? `${p.name} – ${p.note}` : p.name))), "");
  if (g.diagnosisSteps.length) {
    out.push("## Diagnose");
    g.diagnosisSteps.forEach((s, i) => {
      out.push(`### ${i + 1}. ${s.title}`, s.instruction);
      if (s.expectedResult) out.push(`\n**Sollwert / erwartetes Ergebnis:** ${s.expectedResult}`);
      out.push("");
    });
  }
  if (g.repairSteps.length) {
    out.push("## Reparatur");
    g.repairSteps.forEach((s, i) => {
      out.push(`### ${i + 1}. ${s.title}`, s.instruction);
      if (s.torqueSpec) out.push(`\n**Anzugsdrehmoment:** ${s.torqueSpec}`);
      if (s.caution) out.push(`\n> ⚠️ ${s.caution}`);
      out.push("");
    });
  }
  if (g.verification.length) out.push("## Abschlussprüfung", list(g.verification), "");
  if (g.notes) out.push("## Notizen", g.notes, "");
  out.push(
    "---",
    `_${g.source === "ki" ? `KI-Entwurf (${g.model}), vom Nutzer geprüft und bearbeitet` : "Manuell erstellt"} · zuletzt geändert ${new Date(g.updatedAt).toLocaleString("de-DE")}_`,
  );
  return out.join("\n");
}
