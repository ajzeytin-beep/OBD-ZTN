/**
 * Gemeinsame Schnittstelle für alle Verbindungswege zum ELM327-Adapter
 * (Bluetooth LE, serielle Schnittstelle, Simulator).
 */
export interface Transport {
  /** Lesbarer Name für die Oberfläche, z. B. "Bluetooth: Vgate iCar Pro". */
  readonly label: string;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  write(data: string): Promise<void>;
  /** Wird mit jedem empfangenen Textstück aufgerufen (nicht zeilenweise). */
  onData: ((chunk: string) => void) | null;
  /** Wird aufgerufen, wenn die Verbindung unerwartet abbricht. */
  onDisconnect: (() => void) | null;
  /** Optionale Diagnosemeldungen des Transports (landen im Kommunikationsprotokoll). */
  onLog?: ((text: string) => void) | null;
}
