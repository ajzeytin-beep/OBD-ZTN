# OBD-ZTN – OBD2-Diagnose mit KI-Reparaturleitfäden

Progressive Web-App (PWA) zum Auslesen von Fahrzeugen über einen ELM327-OBD2-Adapter
und zum Erstellen von Reparaturleitfäden: als KI-Entwurf mit Claude, danach frei bearbeitbar.

## Funktionen

- **Verbindung** über Bluetooth LE (Web Bluetooth), USB/Seriell (Web Serial) oder den eingebauten **Simulator**
- Automatische Protokollerkennung (CAN, K-Line, J1850), FIN-Auslesung, Batteriespannung, Status der Motorkontrollleuchte
- **Live-Daten** (Mode 01): Drehzahl, Temperaturen, Gemischanpassung, Luftmasse, Last u. v. m., nur die vom Fahrzeug unterstützten Werte
- **Fehlercodes**: gespeichert (03), anstehend (07), permanent (0A), mit deutschen Beschreibungen; Fehlerspeicher löschen (04)
- **Fahrzeugverwaltung**, gespeicherte Diagnosen mit Momentaufnahme der Live-Daten
- **Reparaturleitfäden**:
  - Claude erzeugt aus Fahrzeug, Fehlercodes, Symptomen und Live-Daten einen strukturierten Entwurf mit Ursachen, Diagnose mit Sollwerten, Reparaturschritten, Werkzeug, Teilen und Sicherheitshinweisen
  - Editor zum Prüfen und Anpassen, manuelle Leitfäden, Export als Markdown, Drucken/PDF
- Alle Daten bleiben lokal im Browser (IndexedDB); Sicherung als JSON exportieren/importieren
- Offline nutzbar (Service Worker). Internet wird nur für die KI-Leitfäden gebraucht.

## Online nutzen

Die App wird bei jedem Push auf `main` automatisch veröffentlicht:
**https://ajzeytin-beep.github.io/OBD-ZTN/**

Im Chrome auf Android öffnen und über das Menü „Zum Startbildschirm hinzufügen“ wie eine App installieren.

## Lokal starten

```bash
npm install
npm run dev        # Entwicklungsserver auf http://localhost:5173
npm test           # Unit-Tests (Protokoll, Dekodierung, Simulator)
npm run build      # Produktions-Build nach dist/
```

Ohne Adapter: unter **Verbindung → Simulator starten**. Der Simulator spielt einen Benziner
mit Zündaussetzern (P0301) und magerem Gemisch (P0171) ab.

Für KI-Leitfäden unter **Einstellungen** einen Anthropic-API-Schlüssel hinterlegen
(console.anthropic.com).

## Browser und Adapter

| Verbindung | Browser | Adapter |
|---|---|---|
| Bluetooth LE | Chrome/Edge auf Android, Windows, macOS, ChromeOS; iPhone/iPad im Browser **Bluefy** | BLE-ELM327 (z. B. OBDLink CX, Vgate iCar Pro BLE) |
| USB / Seriell | Chrome/Edge am Desktop | USB-ELM327 oder gekoppelter Bluetooth-Classic-Adapter |
| Simulator | alle | – |

Nicht unterstützt: Safari und Firefox (kein Web Bluetooth – auf dem iPhone daher Bluefy verwenden)
und WLAN-Adapter (Browser können keine TCP-Verbindungen öffnen). Getestet mit Vgate iCar Pro 2S.

Web Bluetooth und Web Serial funktionieren nur über `https://` oder `localhost`.

## Aufbau

```
src/obd/        ELM327-Protokoll, Transporte (BLE, Seriell, Simulator), PID- und DTC-Dekodierung
src/guides/     Leitfaden-Schema (Zod), Claude-Anbindung, Markdown-Export
src/data/       IndexedDB, Datenmodelle, Einstellungen
src/ui/         Oberfläche (ohne Framework), eine Datei pro Ansicht
tests/          Vitest-Tests
```

## Sicherheit und Haftung

- Der API-Schlüssel liegt im `localStorage` des Browsers und wird direkt an die Claude-API
  gesendet. Für den Eigengebrauch ist das in Ordnung. Für eine öffentlich gehostete Version
  sollte der Aufruf über einen eigenen Server laufen.
- KI-Leitfäden sind Entwürfe. Sollwerte und Anzugsdrehmomente immer mit Herstellerdaten abgleichen.
- Fehlerspeicher nur bei Zündung an und Motor aus löschen. Dabei werden auch die
  Readiness-Monitore zurückgesetzt, was für die HU/AU relevant ist.
