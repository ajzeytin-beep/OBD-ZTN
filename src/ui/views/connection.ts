import { h, toast, errorMessage, field } from "../dom";
import { app } from "../state";
import { BluetoothTransport } from "../../obd/bluetooth";
import { SerialTransport } from "../../obd/serial";
import { SimulatorTransport } from "../../obd/simulator";
import type { Transport } from "../../obd/transport";
import { db } from "../../data/db";
import { emptyVehicle, vehicleTitle, type Vehicle } from "../../data/models";
import { loadSettings, saveSettings } from "../../data/settings";

export function connectionView(root: HTMLElement) {
  const render = async () => {
    const vehicles = await db.all("vehicles");
    root.replaceChildren(statusCard(vehicles), connectCard(), vehicleCard(vehicles), logCard());
  };
  const unsub = app.subscribe(() => void render());
  void render();
  return unsub;
}

async function connectWith(make: () => Transport) {
  try {
    await app.connect(make());
    toast(`Verbunden: ${app.info?.protocolName}`, "ok");
    await autoSelectVehicle();
  } catch (e) {
    toast(`Verbindung fehlgeschlagen: ${errorMessage(e)} – Details im Kommunikationsprotokoll unten.`, "error");
  }
}

async function autoSelectVehicle() {
  if (!app.vin) return;
  const match = (await db.all("vehicles")).find((v) => v.vin === app.vin);
  if (match && match.id !== app.activeVehicleId) {
    app.setActiveVehicle(match.id);
    toast(`Fahrzeug erkannt: ${vehicleTitle(match)}`, "ok");
  }
}

function statusCard(vehicles: Vehicle[]) {
  const info = app.info;
  const rows: [string, string][] = info
    ? [
        ["Adapter", `${app.elm?.transport.label} · ${info.version}`],
        ["Protokoll", info.protocolName],
        ["FIN", app.vin ?? "nicht verfügbar"],
        ["Batteriespannung", app.batteryVoltage !== null ? `${app.batteryVoltage.toFixed(1)} V` : "–"],
        ["Unterstützte Messwerte", String(app.elm?.supportedPids.size ?? 0)],
      ]
    : [];
  const vinUnknown = app.vin && !vehicles.some((v) => v.vin === app.vin);
  return h(
    "section",
    { class: "card" },
    h(
      "div",
      { class: "status-line" },
      h("span", { class: `dot ${app.connected ? "on" : app.connecting ? "busy" : "off"}` }),
      h("strong", null, app.connected ? "Verbunden" : app.connecting ? "Verbinde … (Protokollsuche kann bis zu 15 s dauern)" : "Nicht verbunden"),
      app.milOn !== null &&
        h("span", { class: `badge ${app.milOn ? "danger" : "ok"}` }, app.milOn ? "Motorkontrollleuchte AN" : "Motorkontrollleuchte aus"),
    ),
    rows.length > 0 && h("dl", { class: "kv" }, rows.map(([k, v]) => [h("dt", null, k), h("dd", null, v)])),
    vinUnknown &&
      h(
        "div",
        { class: "notice" },
        "Für diese FIN ist noch kein Fahrzeug angelegt. ",
        h("button", { class: "btn small", onclick: () => void createFromVin() }, "Fahrzeug anlegen"),
      ),
    app.connected && h("div", { class: "actions" }, h("button", { class: "btn", onclick: () => void app.disconnect() }, "Trennen")),
  );
}

async function createFromVin() {
  const v = emptyVehicle();
  v.vin = app.vin ?? "";
  await db.put("vehicles", v);
  app.setActiveVehicle(v.id);
  location.hash = `#/fahrzeug/${v.id}`;
}

function connectCard() {
  const busy = app.connecting;
  const settings = loadSettings();
  const baud = h(
    "select",
    {
      onchange: (e: Event) => saveSettings({ ...loadSettings(), baudRate: Number((e.target as HTMLSelectElement).value) }),
    },
    [9600, 38400, 115200, 230400, 500000].map((b) => h("option", { value: String(b), selected: b === settings.baudRate }, `${b} Baud`)),
  );
  const ble = BluetoothTransport.isSupported();
  const serial = SerialTransport.isSupported();
  return h(
    "section",
    { class: "card" },
    h("h2", null, "Adapter verbinden"),
    h(
      "div",
      { class: "connect-grid" },
      h(
        "div",
        { class: "connect-option" },
        h("h3", null, "Bluetooth LE"),
        h("p", null, "Für BLE-Adapter wie Vgate iCar Pro 2S, OBDLink CX, Veepeak BLE. Funktioniert in Chrome/Edge auf Android, Windows, macOS und ChromeOS sowie auf dem iPhone im Browser „Bluefy“."),
        h("button", { class: "btn primary", disabled: busy || !ble, onclick: () => void connectWith(() => new BluetoothTransport()) }, "Bluetooth-Adapter suchen"),
        !ble &&
          h(
            "small",
            { class: "hint warn" },
            /iPhone|iPad/.test(navigator.userAgent)
              ? "Safari unterstützt kein Bluetooth im Browser. Öffne die App im kostenlosen Browser „Bluefy“ aus dem App Store."
              : "Web Bluetooth ist in diesem Browser nicht verfügbar. Bitte Chrome oder Edge verwenden.",
          ),
      ),
      h(
        "div",
        { class: "connect-option" },
        h("h3", null, "USB / Seriell"),
        h("p", null, "USB-ELM327 oder ein am Laptop gekoppelter Bluetooth-Classic-Adapter (erscheint als COM-Port). Nur Desktop-Chrome/Edge."),
        field("Baudrate", baud, "ELM327-Klone meist 38400, OBDLink/STN oft 115200"),
        h("button", { class: "btn primary", disabled: busy || !serial, onclick: () => void connectWith(() => new SerialTransport(Number(baud.value))) }, "Port auswählen"),
        !serial && h("small", { class: "hint warn" }, "Web Serial ist in diesem Browser nicht verfügbar."),
      ),
      h(
        "div",
        { class: "connect-option" },
        h("h3", null, "Simulator"),
        h("p", null, "Simuliertes Fahrzeug mit Zündaussetzern (P0301), magerem Gemisch (P0171) und laufenden Live-Daten – zum Ausprobieren ohne Auto."),
        h("button", { class: "btn", disabled: busy, onclick: () => void connectWith(() => new SimulatorTransport()) }, "Simulator starten"),
      ),
    ),
    h(
      "details",
      { class: "help" },
      h("summary", null, "Verbindung klappt nicht?"),
      h(
        "ol",
        null,
        h("li", null, "Andere OBD-Apps vollständig schließen (auch im Hintergrund). Ein Bluetooth-LE-Adapter nimmt immer nur eine Verbindung an."),
        h("li", null, "Adapter für 10 Sekunden ausstecken und wieder einstecken, Zündung an."),
        h("li", null, "Den Adapter nicht in den Bluetooth-Einstellungen des Handys koppeln. Ist er dort gekoppelt: „Gerät ignorieren“."),
        h("li", null, "iPhone: In den iOS-Einstellungen → Bluefy → Bluetooth erlauben. Android: Standort und Bluetooth einschalten."),
        h("li", null, "Hilft das nicht: unten das Kommunikationsprotokoll öffnen und den Inhalt schicken."),
      ),
    ),
    h(
      "details",
      { class: "help" },
      h("summary", null, "Welchen Adapter soll ich kaufen?"),
      h(
        "ul",
        null,
        h("li", null, "Empfehlung: ein Bluetooth-LE-Adapter mit Original-Chipsatz (z. B. OBDLink CX oder Vgate iCar Pro 2S BLE). Billige „ELM327 v2.1“-Klone sind oft fehlerhaft."),
        h("li", null, "Bluetooth-Classic-Adapter (SPP) gehen nicht direkt im Browser, am Laptop aber über den seriellen Port."),
        h("li", null, "WLAN-Adapter werden von Browsern nicht unterstützt (keine TCP-Sockets)."),
        h("li", null, "Zündung einschalten, bevor du verbindest. Für Live-Daten den Motor laufen lassen."),
      ),
    ),
  );
}

function vehicleCard(vehicles: Vehicle[]) {
  const select = h(
    "select",
    { onchange: (e: Event) => app.setActiveVehicle((e.target as HTMLSelectElement).value || null) },
    h("option", { value: "" }, "– kein Fahrzeug ausgewählt –"),
    vehicles.map((v) => h("option", { value: v.id, selected: v.id === app.activeVehicleId }, vehicleTitle(v))),
  );
  return h(
    "section",
    { class: "card" },
    h("h2", null, "Aktives Fahrzeug"),
    field("Diagnosen und Leitfäden werden diesem Fahrzeug zugeordnet", select),
    h("div", { class: "actions" }, h("a", { class: "btn small", href: "#/fahrzeuge" }, "Fahrzeuge verwalten")),
  );
}

function logCard() {
  return h(
    "details",
    { class: "card help" },
    h("summary", null, `Kommunikationsprotokoll (${app.log.length} Einträge)`),
    h("pre", { class: "log" }, app.log.slice(-80).join("\n") || "Noch keine Kommunikation."),
  );
}
