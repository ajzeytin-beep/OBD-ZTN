import "./styles.css";
import { h } from "./ui/dom";
import { app } from "./ui/state";
import { connectionView } from "./ui/views/connection";
import { liveView } from "./ui/views/live";
import { dtcView } from "./ui/views/dtc";
import { vehiclesView, vehicleEditView } from "./ui/views/vehicles";
import { guidesView, generateView, guideView, guideEditView } from "./ui/views/guides";
import { settingsView } from "./ui/views/settings";

type View = (root: HTMLElement, ...params: string[]) => (() => void) | void;

const NAV: [string, string, string][] = [
  ["verbindung", "🔌", "Verbindung"],
  ["live", "📈", "Live-Daten"],
  ["fehler", "⚠️", "Fehlercodes"],
  ["leitfaeden", "📘", "Leitfäden"],
  ["fahrzeuge", "🚗", "Fahrzeuge"],
  ["einstellungen", "⚙️", "Einstellungen"],
];

const ROUTES: [RegExp, View, string][] = [
  [/^verbindung$/, connectionView, "verbindung"],
  [/^live$/, liveView, "live"],
  [/^fehler$/, dtcView, "fehler"],
  [/^fahrzeuge$/, vehiclesView, "fahrzeuge"],
  [/^fahrzeug\/([\w-]+)$/, vehicleEditView, "fahrzeuge"],
  [/^leitfaeden$/, guidesView, "leitfaeden"],
  [/^neu-ki$/, generateView, "leitfaeden"],
  [/^leitfaden\/([\w-]+)$/, guideView, "leitfaeden"],
  [/^leitfaden\/([\w-]+)\/bearbeiten$/, guideEditView, "leitfaeden"],
  [/^einstellungen$/, settingsView, "einstellungen"],
];

const main = h("main", { id: "main" });
const nav = h(
  "nav",
  { class: "nav no-print" },
  NAV.map(([id, icon, label]) => h("a", { href: `#/${id}`, "data-nav": id }, h("span", { class: "nav-icon", "aria-hidden": "true" }, icon), h("span", { class: "nav-label" }, label))),
);
const connBadge = h("span", { class: "conn-badge" });
const header = h("header", { class: "app-header no-print" }, h("a", { class: "brand", href: "#/verbindung" }, "OBD-ZTN"), connBadge);
document.getElementById("app")!.append(header, nav, main);

const updateBadge = () => {
  connBadge.textContent = app.connected ? `● ${app.elm?.transport.label}` : app.connecting ? "● verbinde …" : "○ nicht verbunden";
  connBadge.className = `conn-badge ${app.connected ? "on" : app.connecting ? "busy" : ""}`;
};
app.subscribe(updateBadge);
updateBadge();

let cleanup: (() => void) | void;
function route() {
  const path = location.hash.replace(/^#\/?/, "") || "verbindung";
  const match = ROUTES.map(([re, view, navId]) => ({ m: re.exec(path), view, navId })).find((r) => r.m);
  if (!match) {
    location.hash = "#/verbindung";
    return;
  }
  cleanup?.();
  main.replaceChildren();
  nav.querySelectorAll("a").forEach((a) => a.classList.toggle("active", a.dataset.nav === match.navId));
  cleanup = match.view(main, ...match.m!.slice(1));
  window.scrollTo(0, 0);
}
window.addEventListener("hashchange", route);
route();

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}
