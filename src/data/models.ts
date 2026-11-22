import type { Dtc } from "../obd/dtc";
import type { RepairGuideContent } from "../guides/schema";

export interface Vehicle {
  id: string;
  name: string;
  make: string;
  model: string;
  year: string;
  engine: string;
  fuel: "Benzin" | "Diesel" | "Hybrid" | "Elektro" | "Gas" | "";
  vin: string;
  mileageKm: string;
  notes: string;
}

export interface LiveValue {
  pid: number;
  name: string;
  value: number;
  unit: string;
}

/** Eine gespeicherte Diagnose: Fehlercodes + Momentaufnahme der Live-Daten. */
export interface DiagnosisSession {
  id: string;
  vehicleId: string | null;
  createdAt: string;
  dtcs: Dtc[];
  milOn: boolean | null;
  liveSnapshot: LiveValue[];
  protocol: string;
}

export interface RepairGuide extends RepairGuideContent {
  id: string;
  vehicleId: string | null;
  dtcCodes: string[];
  symptoms: string;
  source: "ki" | "manuell";
  model: string | null;
  createdAt: string;
  updatedAt: string;
}

export function newId(): string {
  return crypto.randomUUID();
}

export function emptyVehicle(): Vehicle {
  return { id: newId(), name: "", make: "", model: "", year: "", engine: "", fuel: "", vin: "", mileageKm: "", notes: "" };
}

export function vehicleTitle(v: Vehicle): string {
  return v.name || [v.make, v.model, v.year].filter(Boolean).join(" ") || "Unbenanntes Fahrzeug";
}
