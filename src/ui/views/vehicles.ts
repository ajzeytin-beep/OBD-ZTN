import { h, toast, field } from "../dom";
import { app } from "../state";
import { db } from "../../data/db";
import { emptyVehicle, vehicleTitle, type Vehicle } from "../../data/models";

export function vehiclesView(root: HTMLElement) {
  const render = async () => {
    const vehicles = (await db.all("vehicles")).sort((a, b) => vehicleTitle(a).localeCompare(vehicleTitle(b)));
    root.replaceChildren(
      h(
        "section",
        { class: "card" },
        h("div", { class: "toolbar" }, h("h2", null, "Fahrzeuge"), h("button", { class: "btn primary", onclick: () => void create() }, "+ Fahrzeug")),
        vehicles.length === 0
          ? h("p", { class: "muted" }, "Noch keine Fahrzeuge. Lege eines an oder verbinde den Adapter – die FIN wird dann automatisch erkannt.")
          : h(
              "ul",
              { class: "list" },
              vehicles.map((v) =>
                h(
                  "li",
                  null,
                  h("a", { href: `#/fahrzeug/${v.id}` }, h("strong", null, vehicleTitle(v)), h("small", { class: "muted" }, [v.engine, v.fuel, v.vin].filter(Boolean).join(" · "))),
                  v.id === app.activeVehicleId
                    ? h("span", { class: "badge ok" }, "aktiv")
                    : h("button", { class: "btn small", onclick: () => app.setActiveVehicle(v.id) }, "Aktivieren"),
                ),
              ),
            ),
      ),
    );
  };
  const create = async () => {
    const v = emptyVehicle();
    await db.put("vehicles", v);
    location.hash = `#/fahrzeug/${v.id}`;
  };
  const unsub = app.subscribe(() => void render());
  void render();
  return unsub;
}

const FIELDS: [keyof Vehicle, string, string?][] = [
  ["name", "Bezeichnung", "z. B. „Golf von Anna“ (optional)"],
  ["make", "Hersteller"],
  ["model", "Modell / Typ", "z. B. Golf VI 1K"],
  ["year", "Baujahr"],
  ["engine", "Motor", "z. B. 1.4 TSI CAXA, 90 kW – je genauer, desto besser der Leitfaden"],
  ["vin", "Fahrgestellnummer (FIN)"],
  ["mileageKm", "Kilometerstand"],
];

export function vehicleEditView(root: HTMLElement, id: string) {
  void (async () => {
    const v = await db.get("vehicles", id);
    if (!v) {
      root.replaceChildren(h("section", { class: "card" }, h("p", null, "Fahrzeug nicht gefunden."), h("a", { href: "#/fahrzeuge" }, "Zurück")));
      return;
    }
    const inputs = new Map<keyof Vehicle, HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>();
    const fuel = h(
      "select",
      null,
      ["", "Benzin", "Diesel", "Hybrid", "Elektro", "Gas"].map((f) => h("option", { value: f, selected: v.fuel === f }, f || "– bitte wählen –")),
    );
    inputs.set("fuel", fuel);
    const notes = h("textarea", { rows: 3, value: v.notes });
    inputs.set("notes", notes);

    const save = async () => {
      const updated = { ...v };
      for (const [k, el] of inputs) (updated as Record<string, string>)[k] = el.value.trim();
      updated.vin = updated.vin.toUpperCase();
      await db.put("vehicles", updated);
      toast("Fahrzeug gespeichert", "ok");
      location.hash = "#/fahrzeuge";
    };
    const remove = async () => {
      if (!confirm(`„${vehicleTitle(v)}“ löschen? Leitfäden und Diagnosen bleiben erhalten.`)) return;
      await db.delete("vehicles", v.id);
      if (app.activeVehicleId === v.id) app.setActiveVehicle(null);
      location.hash = "#/fahrzeuge";
    };

    root.replaceChildren(
      h(
        "section",
        { class: "card" },
        h("h2", null, "Fahrzeug bearbeiten"),
        h(
          "div",
          { class: "form-grid" },
          FIELDS.map(([key, label, hint]) => {
            const input = h("input", { type: "text", value: String(v[key] ?? "") });
            inputs.set(key, input);
            return field(label, input, hint);
          }),
          field("Kraftstoff / Antrieb", fuel),
        ),
        field("Notizen", notes, "Bekannte Mängel, Umbauten, letzte Reparaturen …"),
        h(
          "div",
          { class: "actions" },
          h("button", { class: "btn primary", onclick: () => void save() }, "Speichern"),
          h("a", { class: "btn", href: "#/fahrzeuge" }, "Abbrechen"),
          h("button", { class: "btn danger", onclick: () => void remove() }, "Löschen"),
        ),
      ),
    );
  })();
}
