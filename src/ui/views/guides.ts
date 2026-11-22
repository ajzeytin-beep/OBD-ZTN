import { h, toast, field, download, formatDate, errorMessage, type Child } from "../dom";
import { app } from "../state";
import { db } from "../../data/db";
import { newId, vehicleTitle, type RepairGuide, type Vehicle } from "../../data/models";
import { loadSettings, MODELS } from "../../data/settings";
import type { RepairGuideContent } from "../../guides/schema";
import { emptyGuideContent } from "../../guides/empty";
import { guideToMarkdown } from "../../guides/markdown";
import { describeDtc } from "../../obd/dtc-codes";
import type { Dtc } from "../../obd/dtc";

// ---------------------------------------------------------------- Liste

export function guidesView(root: HTMLElement) {
  let filter = "";
  const render = async () => {
    const [guides, vehicles] = await Promise.all([db.all("guides"), db.all("vehicles")]);
    const byId = new Map(vehicles.map((v) => [v.id, v]));
    const q = filter.toLowerCase();
    const shown = guides
      .filter((g) => !q || [g.title, g.summary, ...g.dtcCodes, byId.get(g.vehicleId ?? "")?.make ?? ""].join(" ").toLowerCase().includes(q))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const search = h("input", {
      type: "search",
      placeholder: "Suchen (Titel, Fehlercode, Hersteller) …",
      value: filter,
      oninput: (e: Event) => {
        filter = (e.target as HTMLInputElement).value;
        void render().then(() => {
          const el = root.querySelector<HTMLInputElement>("input[type=search]");
          el?.focus();
          el?.setSelectionRange(filter.length, filter.length);
        });
      },
    });
    root.replaceChildren(
      h(
        "section",
        { class: "card" },
        h(
          "div",
          { class: "toolbar" },
          h("h2", null, "Reparaturleitfäden"),
          h("a", { class: "btn primary", href: "#/neu-ki" }, "+ Mit KI erstellen"),
          h("button", { class: "btn", onclick: () => void createManual() }, "+ Manuell"),
        ),
        guides.length > 0 && search,
        shown.length === 0
          ? h("p", { class: "muted" }, guides.length ? "Keine Treffer." : "Noch keine Leitfäden. Lies Fehlercodes aus oder erstelle einen Leitfaden mit KI.")
          : h(
              "ul",
              { class: "list" },
              shown.map((g) => {
                const v = g.vehicleId ? byId.get(g.vehicleId) : undefined;
                return h(
                  "li",
                  null,
                  h(
                    "a",
                    { href: `#/leitfaden/${g.id}` },
                    h("strong", null, g.title || "Ohne Titel"),
                    h("small", { class: "muted" }, [v ? vehicleTitle(v) : null, g.dtcCodes.join(", "), formatDate(g.updatedAt)].filter(Boolean).join(" · ")),
                  ),
                  h("span", { class: `badge ${g.source === "ki" ? "info" : ""}` }, g.source === "ki" ? "KI" : "manuell"),
                );
              }),
            ),
      ),
    );
  };
  void render();
}

async function createManual() {
  const now = new Date().toISOString();
  const g: RepairGuide = {
    ...emptyGuideContent(),
    id: newId(),
    vehicleId: app.activeVehicleId,
    dtcCodes: app.dtcs.map((d) => d.code),
    symptoms: "",
    source: "manuell",
    model: null,
    createdAt: now,
    updatedAt: now,
  };
  await db.put("guides", g);
  location.hash = `#/leitfaden/${g.id}/bearbeiten`;
}

// ---------------------------------------------------------------- KI-Erstellung

export function generateView(root: HTMLElement) {
  let controller: AbortController | null = null;

  void (async () => {
    const vehicles = await db.all("vehicles");
    const settings = loadSettings();

    const vehicleSel = h(
      "select",
      null,
      h("option", { value: "" }, "– ohne Fahrzeugdaten –"),
      vehicles.map((v) => h("option", { value: v.id, selected: v.id === app.activeVehicleId }, vehicleTitle(v))),
    );
    const codes = h("input", {
      type: "text",
      value: app.dtcs.map((d) => d.code).join(", "),
      placeholder: "z. B. P0301, P0171",
    });
    const symptoms = h("textarea", {
      rows: 4,
      placeholder: "Was fällt auf? z. B. „Ruckelt beim Kaltstart, Leerlauf unruhig, seit dem letzten Tanken …“",
    });
    const useLive = h("input", { type: "checkbox", checked: app.liveSnapshot.length > 0, disabled: app.liveSnapshot.length === 0 });
    const status = h("div", { class: "progress", hidden: true });
    const startBtn = h("button", { class: "btn primary" }, "Leitfaden erstellen");
    const cancelBtn = h("button", { class: "btn", hidden: true }, "Abbrechen");

    const parseCodes = (): Dtc[] => {
      const known = new Map(app.dtcs.map((d) => [d.code, d]));
      return codes.value
        .toUpperCase()
        .split(/[\s,;]+/)
        .filter((c) => /^[PCBU][0-9A-F]{4}$/.test(c))
        .map((code) => known.get(code) ?? { code, kind: "gespeichert" as const });
    };

    const preview = h("div", { class: "muted" });
    const updatePreview = () => {
      const list = parseCodes();
      preview.replaceChildren(...list.map((d) => h("div", null, h("code", null, d.code), " – ", describeDtc(d.code))));
    };
    codes.addEventListener("input", updatePreview);
    updatePreview();

    startBtn.onclick = async () => {
      const dtcs = parseCodes();
      if (dtcs.length === 0 && !symptoms.value.trim()) {
        toast("Bitte mindestens einen Fehlercode oder eine Symptombeschreibung angeben.", "error");
        return;
      }
      const vehicle = vehicles.find((v) => v.id === vehicleSel.value) ?? null;
      const s = loadSettings();
      controller = new AbortController();
      startBtn.disabled = true;
      cancelBtn.hidden = false;
      status.hidden = false;
      status.textContent = `${modelLabel(s.model)} analysiert das Fehlerbild … (das kann 1–3 Minuten dauern)`;
      try {
        // SDK + Zod erst bei Bedarf laden, damit die Diagnose schnell startet
        const { generateGuide } = await import("../../guides/generator");
        const content = await generateGuide(
          { vehicle, dtcs, symptoms: symptoms.value, liveData: useLive.checked ? app.liveSnapshot : [] },
          s,
          (chars) => (status.textContent = `Leitfaden wird geschrieben … ${chars.toLocaleString("de-DE")} Zeichen`),
          controller.signal,
        );
        const now = new Date().toISOString();
        const guide: RepairGuide = {
          ...content,
          estimatedTimeMinutes: Math.round(content.estimatedTimeMinutes),
          id: newId(),
          vehicleId: vehicle?.id ?? null,
          dtcCodes: dtcs.map((d) => d.code),
          symptoms: symptoms.value.trim(),
          source: "ki",
          model: s.model,
          createdAt: now,
          updatedAt: now,
        };
        await db.put("guides", guide);
        toast("Entwurf erstellt – bitte prüfen und anpassen.", "ok");
        location.hash = `#/leitfaden/${guide.id}`;
      } catch (e) {
        status.textContent = errorMessage(e);
        status.classList.add("error");
      } finally {
        startBtn.disabled = false;
        cancelBtn.hidden = true;
        controller = null;
      }
    };
    cancelBtn.onclick = () => controller?.abort();

    root.replaceChildren(
      h(
        "section",
        { class: "card" },
        h("h2", null, "Reparaturleitfaden mit KI erstellen"),
        !settings.apiKey &&
          h("p", { class: "notice" }, "Es ist noch kein API-Schlüssel hinterlegt. ", h("a", { href: "#/einstellungen" }, "Zu den Einstellungen")),
        field("Fahrzeug", vehicleSel, "Je genauer Motor und Baujahr, desto konkreter der Leitfaden."),
        field("Fehlercodes", codes, "Aus dem letzten Auslesen übernommen – du kannst Codes ergänzen oder entfernen."),
        preview,
        field("Symptome / Beobachtungen", symptoms),
        h(
          "label",
          { class: "check" },
          useLive,
          ` Live-Daten-Momentaufnahme mitsenden (${app.liveSnapshot.length ? `${app.liveSnapshot.length} Werte` : "keine vorhanden – im Bereich Live-Daten erstellen"})`,
        ),
        h("div", { class: "actions" }, startBtn, cancelBtn),
        status,
        h(
          "p",
          { class: "muted small" },
          "Die Angaben werden an die Claude-API von Anthropic übertragen. Der Leitfaden ist ein KI-Entwurf: Werte wie Drehmomente immer mit Herstellerdaten abgleichen.",
        ),
      ),
    );
  })();

  return () => controller?.abort();
}

function modelLabel(id: string) {
  return MODELS.find((m) => m.id === id)?.label.split(" (")[0] ?? id;
}

// ---------------------------------------------------------------- Ansicht

export function guideView(root: HTMLElement, id: string) {
  void (async () => {
    const g = await db.get("guides", id);
    if (!g) {
      root.replaceChildren(h("section", { class: "card" }, h("p", null, "Leitfaden nicht gefunden."), h("a", { href: "#/leitfaeden" }, "Zurück")));
      return;
    }
    const vehicle = g.vehicleId ? ((await db.get("vehicles", g.vehicleId)) ?? null) : null;
    root.replaceChildren(
      h(
        "div",
        { class: "toolbar no-print" },
        h("a", { class: "btn", href: "#/leitfaeden" }, "← Alle Leitfäden"),
        h("a", { class: "btn primary", href: `#/leitfaden/${g.id}/bearbeiten` }, "Bearbeiten"),
        h("button", { class: "btn", onclick: () => window.print() }, "Drucken / PDF"),
        h("button", { class: "btn", onclick: () => download(`${slug(g.title)}.md`, guideToMarkdown(g, vehicle), "text/markdown") }, "Markdown"),
      ),
      renderGuide(g, vehicle),
    );
  })();
}

function renderGuide(g: RepairGuide, vehicle: Vehicle | null) {
  const section = (title: string, ...content: Child[]) => h("section", { class: "guide-section" }, h("h2", null, title), ...content);
  const ul = (items: string[]) => h("ul", null, items.filter(Boolean).map((i) => h("li", null, i)));
  return h(
    "article",
    { class: "card guide" },
    g.source === "ki" && h("p", { class: "notice no-print" }, "KI-Entwurf – vor der Arbeit prüfen, insbesondere Sollwerte und Drehmomente."),
    h("h1", null, g.title || "Ohne Titel"),
    h(
      "div",
      { class: "guide-meta" },
      vehicle && h("span", null, `🚗 ${vehicleTitle(vehicle)}${vehicle.engine ? ` · ${vehicle.engine}` : ""}`),
      g.dtcCodes.length > 0 && h("span", null, g.dtcCodes.map((c) => h("code", { class: "dtc-code" }, c))),
      h("span", { class: `badge ${g.urgency === "sofort" ? "danger" : g.urgency === "bald" ? "warn" : "ok"}` }, `Dringlichkeit: ${g.urgency}`),
      h("span", { class: "badge" }, `Schwierigkeit: ${g.difficulty}`),
      h("span", { class: "badge" }, `ca. ${g.estimatedTimeMinutes} min`),
    ),
    g.summary && h("p", { class: "lead" }, g.summary),
    g.symptoms && h("p", { class: "muted" }, `Symptome: ${g.symptoms}`),
    g.safetyWarnings.length > 0 && h("section", { class: "guide-section safety" }, h("h2", null, "⚠️ Sicherheit"), ul(g.safetyWarnings)),
    g.probableCauses.length > 0 &&
      section(
        "Mögliche Ursachen",
        h(
          "ol",
          { class: "causes" },
          g.probableCauses.map((c) =>
            h("li", null, h("strong", null, c.cause), " ", h("span", { class: `badge ${c.likelihood === "hoch" ? "danger" : c.likelihood === "mittel" ? "warn" : ""}` }, c.likelihood), h("p", null, c.reasoning)),
          ),
        ),
      ),
    (g.tools.length > 0 || g.parts.length > 0) &&
      h(
        "div",
        { class: "two-col" },
        g.tools.length > 0 && section("Werkzeug", ul(g.tools)),
        g.parts.length > 0 && section("Teile", ul(g.parts.map((p) => (p.note ? `${p.name} – ${p.note}` : p.name)))),
      ),
    g.diagnosisSteps.length > 0 &&
      section(
        "Diagnose",
        h(
          "ol",
          { class: "steps" },
          g.diagnosisSteps.map((s) =>
            h("li", null, h("h3", null, s.title), h("p", { class: "pre" }, s.instruction), s.expectedResult && h("p", { class: "expected" }, h("strong", null, "Sollwert: "), s.expectedResult)),
          ),
        ),
      ),
    g.repairSteps.length > 0 &&
      section(
        "Reparatur",
        h(
          "ol",
          { class: "steps" },
          g.repairSteps.map((s) =>
            h(
              "li",
              null,
              h("h3", null, s.title),
              h("p", { class: "pre" }, s.instruction),
              s.torqueSpec && h("p", { class: "torque" }, h("strong", null, "Anzugsdrehmoment: "), s.torqueSpec),
              s.caution && h("p", { class: "caution" }, `⚠️ ${s.caution}`),
            ),
          ),
        ),
      ),
    g.verification.length > 0 && section("Abschlussprüfung", ul(g.verification)),
    g.notes && section("Notizen", h("p", { class: "pre" }, g.notes)),
    h(
      "p",
      { class: "muted small" },
      `${g.source === "ki" ? `KI-Entwurf (${modelLabel(g.model ?? "")})` : "Manuell erstellt"} · erstellt ${formatDate(g.createdAt)} · geändert ${formatDate(g.updatedAt)}`,
    ),
  );
}

function slug(s: string) {
  return (
    s
      .toLowerCase()
      .replace(/ä/g, "ae")
      .replace(/ö/g, "oe")
      .replace(/ü/g, "ue")
      .replace(/ß/g, "ss")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "leitfaden"
  );
}

// ---------------------------------------------------------------- Editor

type ObjListKey = "parts" | "probableCauses" | "diagnosisSteps" | "repairSteps";
type StrListKey = "safetyWarnings" | "tools" | "verification";

const OBJ_LISTS: { key: ObjListKey; title: string; fields: [string, string, "input" | "textarea" | "likelihood"][]; empty: () => object }[] = [
  {
    key: "probableCauses",
    title: "Mögliche Ursachen",
    fields: [
      ["cause", "Ursache", "input"],
      ["likelihood", "Wahrscheinlichkeit", "likelihood"],
      ["reasoning", "Begründung", "textarea"],
    ],
    empty: () => ({ cause: "", likelihood: "mittel", reasoning: "" }),
  },
  {
    key: "parts",
    title: "Teile",
    fields: [
      ["name", "Teil", "input"],
      ["note", "Hinweis", "input"],
    ],
    empty: () => ({ name: "", note: "" }),
  },
  {
    key: "diagnosisSteps",
    title: "Diagnoseschritte",
    fields: [
      ["title", "Titel", "input"],
      ["instruction", "Anleitung", "textarea"],
      ["expectedResult", "Sollwert / erwartetes Ergebnis", "input"],
    ],
    empty: () => ({ title: "", instruction: "", expectedResult: "" }),
  },
  {
    key: "repairSteps",
    title: "Reparaturschritte",
    fields: [
      ["title", "Titel", "input"],
      ["instruction", "Anleitung", "textarea"],
      ["torqueSpec", "Anzugsdrehmoment", "input"],
      ["caution", "Warnhinweis", "input"],
    ],
    empty: () => ({ title: "", instruction: "", torqueSpec: "", caution: "" }),
  },
];

const STR_LISTS: [StrListKey, string][] = [
  ["safetyWarnings", "Sicherheitshinweise"],
  ["tools", "Werkzeug"],
  ["verification", "Abschlussprüfung"],
];

export function guideEditView(root: HTMLElement, id: string) {
  let dirty = false;
  const beforeUnload = (e: BeforeUnloadEvent) => {
    if (dirty) e.preventDefault();
  };
  window.addEventListener("beforeunload", beforeUnload);

  void (async () => {
    const original = await db.get("guides", id);
    if (!original) {
      root.replaceChildren(h("section", { class: "card" }, h("p", null, "Leitfaden nicht gefunden.")));
      return;
    }
    const g: RepairGuide = structuredClone(original);
    const vehicles = await db.all("vehicles");
    const markDirty = () => {
      dirty = true;
      saveBtn.textContent = "Speichern •";
    };

    const text = <K extends keyof RepairGuide>(key: K, multiline = false) => {
      const el = multiline ? h("textarea", { rows: 3, value: String(g[key] ?? "") }) : h("input", { type: "text", value: String(g[key] ?? "") });
      el.addEventListener("input", () => {
        (g as unknown as Record<string, unknown>)[key] = el.value;
        markDirty();
      });
      return el;
    };
    const select = <K extends keyof RepairGuideContent>(key: K, options: string[]) => {
      const el = h("select", null, options.map((o) => h("option", { value: o, selected: g[key] === o }, o)));
      el.addEventListener("change", () => {
        (g as unknown as Record<string, unknown>)[key] = el.value;
        markDirty();
      });
      return el;
    };

    const vehicleSel = h(
      "select",
      { onchange: (e: Event) => ((g.vehicleId = (e.target as HTMLSelectElement).value || null), markDirty()) },
      h("option", { value: "" }, "– kein Fahrzeug –"),
      vehicles.map((v) => h("option", { value: v.id, selected: v.id === g.vehicleId }, vehicleTitle(v))),
    );
    const codes = h("input", {
      type: "text",
      value: g.dtcCodes.join(", "),
      oninput: (e: Event) => {
        g.dtcCodes = (e.target as HTMLInputElement).value.toUpperCase().split(/[\s,;]+/).filter(Boolean);
        markDirty();
      },
    });
    const minutes = h("input", {
      type: "number",
      min: "0",
      step: "5",
      value: String(g.estimatedTimeMinutes),
      oninput: (e: Event) => ((g.estimatedTimeMinutes = Number((e.target as HTMLInputElement).value) || 0), markDirty()),
    });

    const strList = (key: StrListKey, title: string) => {
      const el = h("textarea", { rows: Math.max(3, g[key].length + 1), value: g[key].join("\n") });
      el.addEventListener("input", () => {
        g[key] = el.value.split("\n").map((l) => l.trim()).filter(Boolean);
        markDirty();
      });
      return field(title, el, "Ein Eintrag pro Zeile");
    };

    const objList = (def: (typeof OBJ_LISTS)[number]) => {
      const container = h("div", { class: "obj-list" });
      const items = g[def.key] as unknown as Record<string, string>[];
      const draw = () => {
        container.replaceChildren(
          ...items.map((item, i) =>
            h(
              "div",
              { class: "obj-item" },
              h(
                "div",
                { class: "obj-head" },
                h("strong", null, `${i + 1}.`),
                h("button", { class: "btn small", title: "Nach oben", disabled: i === 0, onclick: () => move(i, -1) }, "↑"),
                h("button", { class: "btn small", title: "Nach unten", disabled: i === items.length - 1, onclick: () => move(i, 1) }, "↓"),
                h("button", { class: "btn small danger", title: "Entfernen", onclick: () => (items.splice(i, 1), markDirty(), draw()) }, "✕"),
              ),
              def.fields.map(([f, label, kind]) => {
                let el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
                if (kind === "likelihood") el = h("select", null, ["hoch", "mittel", "gering"].map((o) => h("option", { value: o, selected: item[f] === o }, o)));
                else if (kind === "textarea") el = h("textarea", { rows: 3, value: item[f] ?? "" });
                else el = h("input", { type: "text", value: item[f] ?? "" });
                el.addEventListener(kind === "likelihood" ? "change" : "input", () => {
                  item[f] = el.value;
                  markDirty();
                });
                return field(label, el);
              }),
            ),
          ),
          h("button", { class: "btn small", onclick: () => (items.push(def.empty() as Record<string, string>), markDirty(), draw()) }, "+ Hinzufügen"),
        );
      };
      const move = (i: number, d: number) => {
        const [x] = items.splice(i, 1);
        items.splice(i + d, 0, x);
        markDirty();
        draw();
      };
      draw();
      return h("fieldset", null, h("legend", null, def.title), container);
    };

    const save = async () => {
      g.updatedAt = new Date().toISOString();
      try {
        await db.put("guides", g);
        dirty = false;
        toast("Leitfaden gespeichert", "ok");
        location.hash = `#/leitfaden/${g.id}`;
      } catch (e) {
        toast(`Speichern fehlgeschlagen: ${errorMessage(e)}`, "error");
      }
    };
    const remove = async () => {
      if (!confirm("Diesen Leitfaden endgültig löschen?")) return;
      await db.delete("guides", g.id);
      dirty = false;
      location.hash = "#/leitfaeden";
    };
    const saveBtn = h("button", { class: "btn primary", onclick: () => void save() }, "Speichern");

    root.replaceChildren(
      h(
        "div",
        { class: "toolbar sticky" },
        saveBtn,
        h("a", { class: "btn", href: `#/leitfaden/${g.id}` }, "Abbrechen"),
        h("button", { class: "btn danger", onclick: () => void remove() }, "Löschen"),
      ),
      h(
        "section",
        { class: "card editor" },
        field("Titel", text("title")),
        field("Zusammenfassung", text("summary", true)),
        h(
          "div",
          { class: "form-grid" },
          field("Fahrzeug", vehicleSel),
          field("Fehlercodes", codes),
          field("Dringlichkeit", select("urgency", ["sofort", "bald", "beobachten"])),
          field("Schwierigkeit", select("difficulty", ["einfach", "mittel", "schwer", "werkstatt"])),
          field("Zeitaufwand (Minuten)", minutes),
        ),
        field("Symptome", text("symptoms", true)),
        STR_LISTS.slice(0, 2).map(([k, t]) => strList(k, t)),
        OBJ_LISTS.map(objList),
        strList(...STR_LISTS[2]),
        field("Notizen", text("notes", true)),
      ),
    );
  })();

  return () => window.removeEventListener("beforeunload", beforeUnload);
}
