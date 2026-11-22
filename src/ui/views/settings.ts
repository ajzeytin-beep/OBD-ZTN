import { h, toast, field, download, errorMessage } from "../dom";
import { loadSettings, saveSettings, MODELS, type Settings } from "../../data/settings";
import { exportAll, importAll } from "../../data/db";

export function settingsView(root: HTMLElement) {
  const s = loadSettings();
  const key = h("input", { type: "password", value: s.apiKey, placeholder: "sk-ant-…", autocomplete: "off" });
  const model = h("select", null, MODELS.map((m) => h("option", { value: m.id, selected: m.id === s.model }, m.label)));
  const effort = h(
    "select",
    null,
    (
      [
        ["high", "Hoch – gründlichste Analyse (empfohlen)"],
        ["medium", "Mittel – schneller"],
        ["low", "Niedrig – am schnellsten"],
      ] as const
    ).map(([v, l]) => h("option", { value: v, selected: v === s.effort }, l)),
  );

  const save = () => {
    saveSettings({ ...loadSettings(), apiKey: key.value.trim(), model: model.value, effort: effort.value as Settings["effort"] });
    toast("Einstellungen gespeichert", "ok");
  };

  const fileInput = h("input", {
    type: "file",
    accept: "application/json",
    hidden: true,
    onchange: async (e: Event) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;
      try {
        const n = await importAll(await file.text());
        toast(`${n} Einträge importiert`, "ok");
      } catch (err) {
        toast(`Import fehlgeschlagen: ${errorMessage(err)}`, "error");
      }
    },
  });

  root.replaceChildren(
    h(
      "section",
      { class: "card" },
      h("h2", null, "KI-Leitfäden (Claude)"),
      field(
        "Anthropic-API-Schlüssel",
        key,
        "Erstellen unter console.anthropic.com → API Keys. Der Schlüssel wird nur in diesem Browser gespeichert und direkt an die Claude-API gesendet.",
      ),
      field("Modell", model),
      field("Analysetiefe", effort),
      h(
        "p",
        { class: "notice" },
        "Sicherheitshinweis: Wer Zugriff auf diesen Browser hat, kann den Schlüssel auslesen. Nutze einen eigenen Schlüssel mit Ausgabenlimit und gib die App nicht mit hinterlegtem Schlüssel weiter.",
      ),
      h("div", { class: "actions" }, h("button", { class: "btn primary", onclick: save }, "Speichern")),
    ),
    h(
      "section",
      { class: "card" },
      h("h2", null, "Datensicherung"),
      h("p", { class: "muted" }, "Fahrzeuge, Diagnosen und Leitfäden liegen nur lokal in diesem Browser. Sichere sie regelmäßig."),
      h(
        "div",
        { class: "actions" },
        h(
          "button",
          { class: "btn", onclick: async () => download(`obd-ztn-sicherung-${new Date().toISOString().slice(0, 10)}.json`, await exportAll(), "application/json") },
          "Sicherung herunterladen",
        ),
        h("button", { class: "btn", onclick: () => fileInput.click() }, "Sicherung importieren"),
        fileInput,
      ),
    ),
  );
}
