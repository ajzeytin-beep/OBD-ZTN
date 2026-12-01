import { h, toast, errorMessage } from "../dom";
import { app } from "../state";
import { PIDS, pidHex, type PidDefinition } from "../../obd/pids";

const DEFAULT_PIDS = [0x0c, 0x0d, 0x05, 0x04, 0x11, 0x06, 0x07, 0x0f, 0x10, 0x42, 0x5c];
const KEY = "obd-ztn-live-pids";
const MAX_FAILURES = 5;

function loadSelection(): number[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null") as number[] | null;
    return Array.isArray(v) ? v : DEFAULT_PIDS;
  } catch {
    return DEFAULT_PIDS;
  }
}

export function liveView(root: HTMLElement) {
  let running = false;
  let stopped = false;
  const values = new Map<number, number | null>();
  let selected = loadSelection();
  let rate = 0;

  const tiles = new Map<number, { value: HTMLElement; bar: HTMLElement }>();

  const render = () => {
    tiles.clear();
    if (!app.connected) {
      running = false;
      root.replaceChildren(
        h("section", { class: "card empty" }, h("p", null, "Kein Adapter verbunden."), h("a", { class: "btn primary", href: "#/verbindung" }, "Zur Verbindung")),
      );
      return;
    }
    const supported = PIDS.filter((p) => app.elm!.supportedPids.has(p.pid));
    const active = supported.filter((p) => selected.includes(p.pid));
    root.replaceChildren(
      h(
        "section",
        { class: "card" },
        h(
          "div",
          { class: "toolbar" },
          h("button", { class: `btn ${running ? "" : "primary"}`, onclick: toggle }, running ? "Stopp" : "Start"),
          h("button", { class: "btn", id: "snapshot", onclick: snapshot, disabled: values.size === 0 }, "Momentaufnahme für Leitfaden"),
          h("span", { class: "muted", id: "rate" }, running ? `${rate.toFixed(1)} Werte/s` : ""),
        ),
        h("div", { class: "tiles" }, active.map(tile)),
        active.length === 0 && h("p", { class: "muted" }, "Keine Messwerte ausgewählt."),
      ),
      h(
        "details",
        { class: "card help" },
        h("summary", null, `Messwerte auswählen (${supported.length} vom Fahrzeug unterstützt)`),
        h(
          "div",
          { class: "checks" },
          supported.map((p) =>
            h(
              "label",
              { class: "check" },
              h("input", { type: "checkbox", checked: selected.includes(p.pid), onchange: (e: Event) => togglePid(p.pid, (e.target as HTMLInputElement).checked) }),
              ` ${p.name} `,
              h("small", { class: "muted" }, `(01 ${pidHex(p.pid)})`),
            ),
          ),
        ),
      ),
    );
  };

  const tile = (p: PidDefinition) => {
    const v = values.get(p.pid);
    const value = h("span", { class: "tile-value" }, format(p, v));
    const bar = h("span", { class: "bar-fill" });
    setBar(bar, p, v);
    tiles.set(p.pid, { value, bar });
    return h("div", { class: "tile" }, h("span", { class: "tile-name" }, p.name), h("div", null, value, h("span", { class: "tile-unit" }, ` ${p.unit}`)), h("span", { class: "bar" }, bar));
  };

  const togglePid = (pid: number, on: boolean) => {
    selected = on ? [...selected, pid] : selected.filter((x) => x !== pid);
    try {
      localStorage.setItem(KEY, JSON.stringify(selected));
    } catch {
      /* ignorieren */
    }
    render();
  };

  const toggle = () => {
    running = !running;
    render();
    if (running) void loop();
  };

  const loop = async () => {
    let count = 0;
    let failures = 0;
    let since = performance.now();
    while (running && !stopped && app.connected) {
      const pids = selected.filter((p) => app.elm?.supportedPids.has(p));
      if (pids.length === 0) break;
      for (const pid of pids) {
        if (!running || stopped || !app.elm) break;
        try {
          const v = await app.elm.readPid(pid, 2500);
          values.set(pid, v);
          count++;
          const snap = root.querySelector<HTMLButtonElement>("#snapshot");
          if (snap?.disabled) snap.disabled = false;
          const t = tiles.get(pid);
          const def = PIDS.find((p) => p.pid === pid)!;
          if (t) {
            t.value.textContent = format(def, v);
            setBar(t.bar, def, v);
          }
          failures = 0;
        } catch (e) {
          // Einzelne Aussetzer (Bluetooth-Paketverlust) sind normal: überspringen.
          // Erst nach mehreren Fehlern in Folge ist die Verbindung wirklich weg.
          failures++;
          if (failures >= MAX_FAILURES) {
            running = false;
            toast(`Verbindung gestört: ${errorMessage(e)}`, "error");
            render();
            return;
          }
        }
      }
      const now = performance.now();
      if (now - since > 1000) {
        rate = (count * 1000) / (now - since);
        count = 0;
        since = now;
        const el = root.querySelector("#rate");
        if (el) el.textContent = `${rate.toFixed(1)} Werte/s`;
      }
    }
    running = false;
    if (!stopped) render();
  };

  const snapshot = () => {
    app.liveSnapshot = [...values.entries()]
      .filter((e): e is [number, number] => e[1] !== null)
      .map(([pid, value]) => {
        const def = PIDS.find((p) => p.pid === pid)!;
        return { pid, name: def.name, value: Number(value.toFixed(def.digits)), unit: def.unit };
      });
    toast(`${app.liveSnapshot.length} Messwerte gespeichert – sie fließen in den nächsten Leitfaden ein.`, "ok");
  };

  const unsub = app.subscribe(() => {
    if (!app.connected) render();
  });
  render();
  return () => {
    stopped = true;
    running = false;
    unsub();
  };
}

function format(p: PidDefinition, v: number | null | undefined): string {
  if (v === undefined) return "…";
  if (v === null) return "–";
  return v.toLocaleString("de-DE", { minimumFractionDigits: p.digits, maximumFractionDigits: p.digits });
}

function setBar(bar: HTMLElement, p: PidDefinition, v: number | null | undefined) {
  const pct = v === null || v === undefined ? 0 : Math.max(0, Math.min(100, ((v - p.min) / (p.max - p.min)) * 100));
  bar.style.width = `${pct}%`;
}
