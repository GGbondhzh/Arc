import { z } from "zod";
import { BACKENDS, STAGES, type ApiProvider, type JobSpec, type ProposalContent, type Settings, type Stage, type StageChoice, type StepName, type Tuning } from "../../shared/domain.ts";
import type { Output } from "../../shared/ipc.ts";
import { ContextError } from "../context/assemble.ts";
import { ArcError } from "../errors.ts";
import type { Backend, ModelCall, ModelReply, ModelRequest } from "../models/claude-cli.ts";
import { missingKey } from "../models/api.ts";
import { ModelError, redact, STOP_ALL } from "../models/errors.ts";
import { usageTotal } from "../models/ledger.ts";
import { MICRO } from "../models/pricing.ts";
import { submitJson } from "../models/submit.ts";
import type { JobRow, Queries } from "../queries.ts";
import { tuneSkills, type Skills } from "../skills/packs.ts";
import { sha256 } from "../store.ts";
import { runChapter } from "../steps/chapter.ts";
import { runFoundation } from "../steps/foundation.ts";
import type { Evidence, JobStore } from "./store.ts";

interface Ask { system: string; prompt: string; skillHash: string; maxOutputTokens: number }

interface Submit<T, U> extends Ask {
  schema: z.ZodType<T>; check: (value: T, attempt: number) => string[];
  /** Turn the answer into what is stored, e.g. edits into the edited text. */
  finish?: (value: T) => U;
  /** Accept a failed call as this step's result. Never offered errors that must stop the job. */
  recover?: (error: ModelError) => U;
}
/** Each stage has its own backend and effort; the four reviewers share one. */
export const stageOf = (name: StepName): Stage => (name.startsWith("review.") ? "review" : name) as Stage;

/** All a step can do: read facts, ask the model, hand back a result. It cannot write facts; remember only fills the translation cache. */
export interface StepContext {
  q: Queries; job: JobRow; settings: Settings; tuning: Tuning; skills: Skills; hash: (text: string) => string;
  submit<T, U = T>(name: StepName, round: number, ask: Submit<T, U>): Promise<U>;
  write(name: StepName, round: number, ask: Ask & { clean: (text: string) => string }): Promise<string>;
  local<T>(name: StepName, round: number, input: unknown, compute: () => T): Promise<T>;
  remember(pairs: ReadonlyArray<readonly [hash: string, text: string]>): void;
  propose(round: number, content: ProposalContent, evidence: Evidence): void;
}

export class JobRunner {
  private readonly o: { jobs: JobStore; reads: Queries; backend: (choice: StageChoice, settings: Settings) => Backend; skills: Skills; /** Whether the author saved a key. */ hasKey?: (provider: ApiProvider) => boolean };
  private readonly active = new Map<string, { abort: AbortController; done: Promise<void> }>();
  constructor(options: JobRunner["o"]) { this.o = options; }

  start(bookId: string, spec: JobSpec): Output<"jobs.start"> {
    this.requireKeys(spec);
    const id = this.o.jobs.create(bookId, spec);
    this.launch(id);
    return this.o.jobs.view(id);
  }
  resume(id: string, acknowledgeUnknown: boolean): Output<"jobs.resume"> {
    this.requireKeys(JSON.parse(this.o.jobs.jobOf(id).spec) as JobSpec);
    this.o.jobs.resume(id, acknowledgeUnknown);
    this.launch(id);
    return this.o.jobs.view(id);
  }
  /** Found out before anything is spent, instead of halfway through a chapter. */
  private requireKeys(spec: JobSpec): void {
    const settings = this.o.reads.settings(), translates = spec.kind === "chapter" && (spec.language ?? settings.language) === "en-zh";
    const used = STAGES.filter((s) => s.startsWith("foundation.") === (spec.kind === "foundation") && (s !== "localize" || translates));
    const providers = new Set(used.map((s) => BACKENDS[settings.stages[s].backend].provider).filter((p) => p !== null));
    const missing = [...providers].filter((p) => !(this.o.hasKey?.(p) ?? false));
    if (missing.length) throw new ArcError("INVALID", missingKey(missing), { missingKeys: missing });
  }
  /** The job turns "interrupted" once the CLI process is gone; watch for the event. */
  stop(id: string): Output<"jobs.stop"> {
    const run = this.active.get(id);
    if (!run) throw new ArcError("NOT_AWAITING", "这个任务没有在运行", { status: this.o.jobs.view(id).status });
    run.abort.abort();
    return this.o.jobs.view(id);
  }
  /** Resolves when the job is no longer running in this process. */
  async settled(id: string): Promise<void> { await this.active.get(id)?.done; }
  shutdown(): void { for (const { abort } of this.active.values()) abort.abort(); }

  private launch(id: string): void {
    const abort = new AbortController();
    // Start on the next tick so the caller gets its answer first.
    const done = new Promise<void>((resolve) => setImmediate(resolve)).then(() => this.run(id, abort.signal))
      .catch((error: unknown) => console.error("[arc-next] 任务状态没能写入，重启后会自动恢复：", redact(String(error))))
      .finally(() => { this.active.delete(id); });
    this.active.set(id, { abort, done });
  }

  private async run(id: string, signal: AbortSignal): Promise<void> {
    const { jobs } = this.o;
    try {
      const job = jobs.jobOf(id), spec = JSON.parse(job.spec) as JobSpec, ctx = this.context(job, signal);
      if (spec.kind === "foundation") await runFoundation(ctx, spec); else await runChapter(ctx, spec);
    } catch (error) {
      const { code, message } = describe(error);
      if (signal.aborted) jobs.halt(id, "interrupted", "STOPPED", "已按你的要求停止，可以继续"); else jobs.halt(id, "failed", code, message);
    }
  }

  private context(job: JobRow, signal: AbortSignal): StepContext {
    const { jobs, reads } = this.o, settings = reads.settings(), { id: tuningId, value: tuning } = reads.activeTuning(), skills = tuneSkills(this.o.skills, tuning);
    const inFlight = new Set<Promise<unknown>>();
    /** Set by a rate limit or a login problem: side-by-side steps that have not sent yet must not send. */
    let stopped: ModelError | undefined;
    const live = () => { if (signal.aborted) throw new ModelError("CANCELLED", "任务已停止"); if (stopped) throw stopped; };

    /** Reuse a finished step with the same input; otherwise run it and store either its result or why it has none. */
    const step = async <T>(name: StepName, round: number, inputHash: string, body: (stepId: number) => T | Promise<T>): Promise<T> => {
      live();
      const done = jobs.findDone(job.id, name, inputHash);
      if (done !== undefined) return done as T;
      const stepId = jobs.startStep(job.id, name, round, inputHash);
      let output: T;
      try { output = await body(stepId); } catch (error) {
        const { code, message } = describe(error), unknown = error instanceof ModelError && error.outcomeUnknown;
        jobs.failStep(job.id, stepId, unknown ? "outcome_unknown" : signal.aborted ? "interrupted" : "failed", `${code}: ${message}`);
        throw error;
      }
      jobs.finishStep(job.id, stepId, output);
      return output;
    };

    /** Budget check and a database record before sending; actual usage after. Nothing here retries. */
    const metered = (name: StepName, stepId: number, skillHash: string): ModelCall => async (request: ModelRequest): Promise<ModelReply> => {
      live();
      const requestHash = sha256(JSON.stringify([request.system, request.prompt, request.jsonSchema ?? null]));
      const stored = jobs.storedReply(job.id, name, requestHash);
      if (stored) return stored;
      const choice = settings.stages[stageOf(name)], backend = this.o.backend(choice, settings), estimate = backend.estimate(request), { limits } = settings;
      const estimateMicro = backend.estimateMicro?.(request), money = estimateMicro === undefined ? {} : { money: { estimateMicro, jobMicro: Math.round(settings.api.jobCny * MICRO) } };
      // Calls in flight hold their worst case. Let them settle before deciding that this one does not fit.
      while (inFlight.size && !jobs.fitsJob(job.id, { estimate, limits, ...money })) { await Promise.race(inFlight); live(); }
      const callId = jobs.openCall(job.id, stepId, { backend: backend.name, effort: choice.effort, purpose: name, requestHash, skillHash, contextHash: sha256(request.prompt), estimate, limits, tuning: tuningId, ...money });
      const others = [...inFlight];
      try {
        const sent = backend.call({ ...request, signal }), settled = sent.then(() => {}, () => {}).finally(() => inFlight.delete(settled));
        inFlight.add(settled);
        const reply = await sent;
        jobs.closeCall(callId, reply, usageTotal(reply.usage));
        return reply;
      } catch (error) {
        const { code, message } = describe(error), known = error instanceof ModelError;
        const unsent = known && !error.outcomeUnknown && error.charged === 0;
        // The day limit and the shared cap also count worst cases in flight: refused now, it may fit once they settle.
        const waits = unsent && (error.code === "BUDGET" || error.code === "QUOTA_CAP") && others.length > 0;
        if (known && !waits && STOP_ALL.has(error.code)) stopped = error;
        jobs.failCall(callId, unsent ? "refused" : known && !error.outcomeUnknown ? "failed" : "unknown", known ? error.charged : estimate, estimateMicro === undefined ? null : known ? error.costMicro : estimateMicro, `${code}: ${message}`);
        if (waits) { await Promise.race(others); return metered(name, stepId, skillHash)(request); }
        throw known ? error : new ModelError("FAILED", message, { outcomeUnknown: true, charged: estimate, costMicro: estimateMicro ?? 0 });
      }
    };

    return {
      q: reads, job, settings, tuning, skills, hash: sha256,
      submit: <T, U = T>(name: StepName, round: number, { schema, check, skillHash, finish, recover, ...ask }: Submit<T, U>) =>
        step(name, round, sha256(JSON.stringify([ask.system, ask.prompt, z.toJSONSchema(schema, { target: "draft-7" })])),
          async (stepId): Promise<U> => {
            try {
              const { value } = await submitJson(metered(name, stepId, skillHash), { ...ask, purpose: name }, { schema, mode: "schema", check });
              return finish ? finish(value) : value as unknown as U;
            } catch (error) {
              if (recover && error instanceof ModelError && !signal.aborted && error.code !== "CANCELLED" && !STOP_ALL.has(error.code)) return recover(error);
              throw error;
            }
          }),
      write: async (name, round, { clean, skillHash, ...ask }) =>
        (await step(name, round, sha256(JSON.stringify([ask.system, ask.prompt])), async (stepId) => {
          const text = clean((await metered(name, stepId, skillHash)({ ...ask, purpose: name })).text);
          if (text.length < 100) throw new ModelError("BAD_OUTPUT", "模型没有返回可用的正文");
          return { text };
        })).text,
      local: (name, round, input, compute) => step(name, round, sha256(JSON.stringify(input)), compute),
      remember: (pairs) => { jobs.saveLocalizations(pairs); },
      propose: (round, content, evidence) => { live(); jobs.propose(job.id, round, content, evidence); },
    };
  }
}

function describe(error: unknown): { code: string; message: string } {
  if (error instanceof ModelError || error instanceof ArcError) return { code: error.code, message: redact(error.message) };
  if (error instanceof ContextError) return { code: "CONTEXT_OVER_BUDGET", message: error.message };
  return { code: "INTERNAL", message: redact(error instanceof Error ? error.message : String(error)) };
}
