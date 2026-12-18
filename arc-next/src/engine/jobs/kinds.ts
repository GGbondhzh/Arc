import { STAGES, type JobSpec, type Settings, type Stage } from "../../shared/domain.ts";
import { runChapter } from "../steps/chapter.ts";
import { runFoundation } from "../steps/foundation.ts";
import { runVolume } from "../steps/volume.ts";
import type { StepContext } from "./runner.ts";

export type JobKindName = JobSpec["kind"];
export type SpecOf<K extends JobKindName> = Extract<JobSpec, { kind: K }>;

export interface JobKind<K extends JobKindName> {
  stages: (spec: SpecOf<K>, settings: Settings) => readonly Stage[];
  run: (ctx: StepContext, spec: SpecOf<K>) => Promise<void>;
}

export const JOB_KINDS: { [K in JobKindName]: JobKind<K> } = {
  foundation: {
    stages: () => STAGES.filter((s) => s.startsWith("foundation.")),
    run: runFoundation,
  },
  volume: {
    stages: () => ["outline"],
    run: runVolume,
  },
  chapter: {
    stages: (spec, settings) => STAGES.filter((s) => !s.startsWith("foundation.") && s !== "outline" && (s !== "localize" || (spec.language ?? settings.language) === "en-zh")),
    run: runChapter,
  },
};

const kindOf = <K extends JobKindName>(spec: SpecOf<K>) => JOB_KINDS[spec.kind] as JobKind<K>;
export const stagesFor = (spec: JobSpec, settings: Settings) => kindOf(spec).stages(spec, settings);
export const runJob = (ctx: StepContext, spec: JobSpec) => kindOf(spec).run(ctx, spec);
