import { h, toast, errorMessage, formatDate } from "../dom";
import { app } from "../state";
import { describeDtc } from "../../obd/dtc-codes";
import type { Dtc } from "../../obd/dtc";
import { db } from "../../data/db";
import { newId, type DiagnosisSession } from "../../data/models";

export function dtcView(root: HTMLElement) {
  let busy = false;

  const render = async () => {
    const sessions = (await db.all("sessions"))
      .filter((s) => !app.activeVehicleId || s.vehicleId === app.activeVehicleId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    root.replaceChildren(currentCard(), historyCard(sessions));
  };

  const read = async () => {
    if (!app.elm) return;
    busy = true;
    void render();
    try {
      app.dtcs = await app.elm.readDtcs();
      app.milOn = (await app.elm.readMonitorStatus())?.milOn ?? app.milOn;
      app.dtcsReadAt = new Date().toISOString();
      toast(app.dtcs.length ? `${app.dtcs.length} Fehlercode(s) gefunden` : "Keine Fehlercodes gespeichert", "ok");
    } catch (e) {
      toast(`Auslesen fehlgeschlagen: ${errorMessage(e)}`, "error");
    } finally {
      busy = false;
      app.emit();
    }
  };

  const clearCodes = async () => {
    if (!app.elm) return;
    const ok = confirm(
      "Fehlerspeicher wirklich löschen?\n\n• Nur bei Zündung AN und Motor AUS\n• Auch Readiness-Monitore werden zurückgesetzt (wichtig vor der HU/AU)\n• Speichere die Diagnose vorher, damit die Codes nicht verloren gehen",
    );
    if (!ok) return;
    busy = true;
    void render();
    try {
      await app.elm.clearDtcs();
      app.dtcs = await app.elm.readDtcs();
      app.milOn = (await app.elm.readMonitorStatus())?.milOn ?? null;
      toast("Fehlerspeicher gelöscht", "ok");
    } catch (e) {
      toast(`Löschen fehlgeschlagen: ${errorMessage(e)}`, "error");
    } finally {
      busy = false;
      app.emit();
    }
  };

  const save = async () => {
    const s: DiagnosisSession = {
      id: newId(),
      vehicleId: app.activeVehicleId,
      createdAt: app.dtcsReadAt ?? new Date().toISOString(),
      dtcs: app.dtcs,
      milOn: app.milOn,
      liveSnapshot: app.liveSnapshot,
      protocol: app.info?.protocolName ?? "",
    };
    await db.put("sessions", s);
    toast("Diagnose gespeichert", "ok");
    void render();
  };

  const currentCard = () =>
    h(
      "section",
      { class: "card" },
      h("h2", null, "Fehlerspeicher"),
      !app.connected && h("p", { class: "muted" }, "Kein Adapter verbunden – du kannst gespeicherte Diagnosen ansehen oder einen Leitfaden mit manuell eingegebenen Codes erstellen."),
      h(
        "div",
        { class: "toolbar" },
        h("button", { class: "btn primary", disabled: !app.connected || busy, onclick: () => void read() }, busy ? "Bitte warten …" : "Fehler auslesen"),
        h("button", { class: "btn", disabled: !app.dtcsReadAt || busy, onclick: () => void save() }, "Diagnose speichern"),
        h("button", { class: "btn danger", disabled: !app.connected || busy, onclick: () => void clearCodes() }, "Fehler löschen"),
      ),
      app.milOn !== null && h("p", null, h("span", { class: `badge ${app.milOn ? "danger" : "ok"}` }, app.milOn ? "Motorkontrollleuchte AN" : "Motorkontrollleuchte aus")),
      app.dtcsReadAt && dtcList(app.dtcs),
      app.dtcsReadAt && h("p", { class: "muted" }, `Gelesen: ${formatDate(app.dtcsReadAt)}`),
      h("div", { class: "actions" }, h("a", { class: "btn primary", href: "#/neu-ki" }, "Reparaturleitfaden mit KI erstellen")),
    );

  const historyCard = (sessions: DiagnosisSession[]) =>
    h(
      "section",
      { class: "card" },
      h("h2", null, "Gespeicherte Diagnosen"),
      sessions.length === 0
        ? h("p", { class: "muted" }, "Noch keine Diagnosen gespeichert.")
        : sessions.map((s) =>
            h(
              "details",
              { class: "history" },
              h("summary", null, `${formatDate(s.createdAt)} – ${s.dtcs.length ? s.dtcs.map((d) => d.code).join(", ") : "keine Fehler"}`),
              dtcList(s.dtcs),
              s.liveSnapshot.length > 0 && h("p", { class: "muted" }, `Live-Daten: ${s.liveSnapshot.map((l) => `${l.name} ${l.value} ${l.unit}`).join(" · ")}`),
              h(
                "div",
                { class: "actions" },
                h(
                  "button",
                  {
                    class: "btn small",
                    onclick: () => {
                      app.dtcs = s.dtcs;
                      app.dtcsReadAt = s.createdAt;
                      app.liveSnapshot = s.liveSnapshot;
                      location.hash = "#/neu-ki";
                    },
                  },
                  "Leitfaden daraus erstellen",
                ),
                h(
                  "button",
                  {
                    class: "btn small danger",
                    onclick: async () => {
                      if (confirm("Diagnose löschen?")) {
                        await db.delete("sessions", s.id);
                        void render();
                      }
                    },
                  },
                  "Löschen",
                ),
              ),
            ),
          ),
    );

  const unsub = app.subscribe(() => void render());
  void render();
  return unsub;
}

export function dtcList(dtcs: Dtc[]) {
  if (dtcs.length === 0) return h("p", { class: "ok-text" }, "✓ Keine Fehlercodes.");
  return h(
    "ul",
    { class: "dtc-list" },
    dtcs.map((d) =>
      h(
        "li",
        null,
        h("code", { class: "dtc-code" }, d.code),
        h("span", { class: `badge ${d.kind === "gespeichert" ? "danger" : d.kind === "anstehend" ? "warn" : "info"}` }, d.kind),
        h("span", null, describeDtc(d.code)),
      ),
    ),
  );
}
