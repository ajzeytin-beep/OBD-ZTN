import type { RepairGuideContent } from "./schema";

export function emptyGuideContent(): RepairGuideContent {
  return {
    title: "",
    summary: "",
    urgency: "bald",
    difficulty: "mittel",
    estimatedTimeMinutes: 60,
    safetyWarnings: [],
    tools: [],
    parts: [],
    probableCauses: [],
    diagnosisSteps: [],
    repairSteps: [],
    verification: [],
    notes: "",
  };
}
