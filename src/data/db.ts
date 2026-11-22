import type { DiagnosisSession, RepairGuide, Vehicle } from "./models";

/** Minimaler Wrapper um IndexedDB – alle Daten bleiben lokal im Browser. */
const DB_NAME = "obd-ztn";
const DB_VERSION = 1;

type Stores = {
  vehicles: Vehicle;
  guides: RepairGuide;
  sessions: DiagnosisSession;
};
type StoreName = keyof Stores;

let dbPromise: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of ["vehicles", "guides", "sessions"] as StoreName[]) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function wrap<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function store(name: StoreName, mode: IDBTransactionMode) {
  return (await open()).transaction(name, mode).objectStore(name);
}

export const db = {
  async all<K extends StoreName>(name: K): Promise<Stores[K][]> {
    return wrap((await store(name, "readonly")).getAll() as IDBRequest<Stores[K][]>);
  },
  async get<K extends StoreName>(name: K, id: string): Promise<Stores[K] | undefined> {
    return wrap((await store(name, "readonly")).get(id) as IDBRequest<Stores[K] | undefined>);
  },
  async put<K extends StoreName>(name: K, value: Stores[K]): Promise<void> {
    await wrap((await store(name, "readwrite")).put(value));
  },
  async delete(name: StoreName, id: string): Promise<void> {
    await wrap((await store(name, "readwrite")).delete(id));
  },
};

/** Exportiert alle Daten als JSON (Backup). */
export async function exportAll(): Promise<string> {
  const [vehicles, guides, sessions] = await Promise.all([db.all("vehicles"), db.all("guides"), db.all("sessions")]);
  return JSON.stringify({ format: "obd-ztn-backup", version: 1, vehicles, guides, sessions }, null, 2);
}

export async function importAll(json: string): Promise<number> {
  const data = JSON.parse(json) as { format?: string; vehicles?: Vehicle[]; guides?: RepairGuide[]; sessions?: DiagnosisSession[] };
  if (data.format !== "obd-ztn-backup") throw new Error("Keine gültige OBD-ZTN-Sicherung");
  let n = 0;
  for (const v of data.vehicles ?? []) (await db.put("vehicles", v), n++);
  for (const g of data.guides ?? []) (await db.put("guides", g), n++);
  for (const s of data.sessions ?? []) (await db.put("sessions", s), n++);
  return n;
}
