import type { RunStage } from "@/lib/api/types";

/** The stages that have their own model; the key is the stage label in lower case (the backend's MODEL_STAGES). */
const KEYS = ["interview", "research", "business", "authenticity", "design", "architect", "dev", "qa", "review"] as const;
export type StageKey = (typeof KEYS)[number];

export const stageKey = (label: string): StageKey | undefined => KEYS.find((k) => k === label.toLowerCase());

/** The document the stage writes, for stages that finish with an approved document. */
export const stageDoc = (key: StageKey | undefined) => (key === "research" || key === "business" || key === "authenticity" || key === "design" ? key : undefined);

/** The stage a `?stage=` value names, or undefined when it is missing or unknown (the page then shows the stage the run is at). */
export const pickStage = (stages: RunStage[], wanted: string | undefined): RunStage | undefined => stages.find((s) => s.label === wanted);

/** The stages before and after one, in order, for the Back and Next links. */
export function neighbours(stages: RunStage[], label: string): { prev?: RunStage; next?: RunStage } {
  const i = stages.findIndex((s) => s.label === label);
  return i < 0 ? {} : { prev: stages[i - 1], next: stages[i + 1] };
}

/** Where a finished or waiting stage can still be given another model: everything except a stage of a finished run. */
export const canChangeModel = (runStatus: string) => runStatus !== "done";
