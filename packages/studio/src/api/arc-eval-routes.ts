import type { Context, Hono } from "hono";
import { arc } from "@actalk/inkos-core";
import { handle } from "./arc-routes.js";

/**
 * Arc eval & RSI endpoints (docs/arc/EVAL_PANEL_PLAN.md), project-level:
 *   POST /api/v1/arc/eval/run            run the consistency set (+ regression set)
 *   GET  /api/v1/arc/eval/history        run summaries
 *   GET  /api/v1/arc/eval/runs/:runId    full run record
 *   GET  /api/v1/arc/eval/regressions    regression set (light projection)
 *   GET  /api/v1/arc/eval/rsi            active config, editable / locked surfaces, decisions
 *   POST /api/v1/arc/eval/rsi/evaluate   try a patch through the promotion gate; apply only if promoted AND asked
 *
 * judgeMode: "none" (assertions only), "fake" (deterministic stand-in, labelled as such),
 * "llm" (real judge on the project's configured model; 503 ARC_MODEL_UNAVAILABLE when none).
 */

export interface ArcEvalRouteDeps {
  readonly projectRoot: string;
  /** Override for tests; default resolves the project's configured model. */
  /** Optional event sink (Studio SSE broadcast). */
  readonly events?: (event: string, data: unknown) => void;
  readonly judgeCompleter?: () => Promise<{ complete: arc.ArcTextCompleter; model: string } | undefined> | { complete: arc.ArcTextCompleter; model: string } | undefined;
}

const MODES = new Set(["none", "fake", "llm"]);

async function body(c: Context): Promise<Record<string, unknown>> {
  try {
    const parsed = await c.req.json();
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

function invalid(message: string): never {
  throw new arc.ArcError("ARC_INVALID_REQUEST", message);
}

export function registerArcEvalRoutes(app: Hono, deps: ArcEvalRouteDeps): void {
  const base = "/api/v1/arc/eval";
  const store = () => new arc.ArcEvalStore(deps.projectRoot);
  const emit = (event: string, data: Record<string, unknown>) => { try { deps.events?.(event, data); } catch { /* never break requests */ } };

  const judgeFor = async (mode: arc.JudgeMode): Promise<{ judge?: arc.ArcJudge; usage: { input: number; output: number } }> => {
    const usage = { input: 0, output: 0 };
    if (mode === "none") return { usage };
    if (mode === "fake") return { judge: arc.fakeJudge, usage };
    const resolved = deps.judgeCompleter ? await deps.judgeCompleter() : await arc.resolveArcCompleterForProject(deps.projectRoot);
    if (!resolved) {
      throw new arc.ArcError("ARC_MODEL_UNAVAILABLE", "No usable model service is configured for this project; the LLM judge is unavailable. The deterministic layer (judgeMode \"none\") still works.");
    }
    return {
      judge: arc.createLLMJudge({ complete: resolved.complete, model: resolved.model, onUsage: (u) => { usage.input += u.input; usage.output += u.output; } }),
      usage,
    };
  };

  const modeOf = (value: unknown, allowed: ReadonlySet<string> = MODES): arc.JudgeMode => {
    const mode = value === undefined ? "none" : value;
    if (typeof mode !== "string" || !allowed.has(mode)) invalid(`judgeMode must be one of ${[...allowed].join(", ")}`);
    return mode as arc.JudgeMode;
  };

  /** Model backend health (no quota spent): which backend, and whether it looks usable. */
  app.get("/api/v1/arc/model/status", handle(async (c) => c.json(await arc.probeArcModelBackend(deps.projectRoot))));

  app.post(`${base}/run`, handle(async (c) => {
    const input = await body(c);
    const judgeMode = modeOf(input.judgeMode);
    const includeRegression = input.includeRegression !== false;
    const s = store();
    const { judge, usage } = await judgeFor(judgeMode);
    const regression = includeRegression ? await arc.loadRegressionSet(s.regressionPath) : [];
    const byId = new Map([...arc.consistencyCases(), ...regression].map((x) => [x.id, x]));
    const cases = [...byId.values()];
    const { activeConfig } = await s.loadRsiState();
    const run = await arc.runConsistencyEval(cases, { auditConfig: activeConfig.audit, ...(judge ? { judge } : {}) });
    const regressionAdded = await arc.recordRegressions(s.regressionPath, cases, run);
    const record: arc.EvalRunRecord = {
      runId: s.newRunId(), at: new Date().toISOString(), judgeMode, judgeName: judge?.name ?? null,
      includeRegression, ...(judgeMode === "llm" ? { judgeUsage: usage } : {}), run, regressionAdded,
    };
    await s.saveRun(record);
    emit("arc:eval:run", { runId: record.runId, judgeMode, judgeName: record.judgeName, total: run.total, passed: run.passed, judgeErrors: run.judgeErrors?.length ?? 0, regressionAdded });
    return c.json(record);
  }));

  app.get(`${base}/history`, handle(async (c) => {
    const limit = Number(c.req.query("limit") ?? 20);
    return c.json({ runs: await store().listRuns(Number.isFinite(limit) ? limit : 20) });
  }));

  app.get(`${base}/runs/:runId`, handle(async (c) => c.json(await store().getRun(c.req.param("runId") ?? ""))));

  app.get(`${base}/regressions`, handle(async (c) => {
    const cases = await arc.loadRegressionSet(store().regressionPath);
    return c.json({
      path: ".inkos/arc-eval/regression.json", count: cases.length,
      cases: cases.map((x) => ({ id: x.id, description: x.description, expectedCodes: x.expectedCodes, chapter: x.draft.chapter })),
    });
  }));

  app.get(`${base}/rsi`, handle(async (c) => {
    const state = await store().loadRsiState();
    return c.json({ activeConfig: state.activeConfig, editableFields: arc.editablePatchPaths(), lockedSurfaces: arc.LOCKED_SURFACES, decisions: state.decisions });
  }));

  app.post(`${base}/rsi/evaluate`, handle(async (c) => {
    const input = await body(c);
    const patch = input.patch as { id?: unknown; rationale?: unknown; changes?: unknown } | undefined;
    if (!patch || typeof patch !== "object" || typeof patch.id !== "string" || !patch.id.trim()
        || (patch.rationale !== undefined && typeof patch.rationale !== "string")
        || !patch.changes || typeof patch.changes !== "object" || Array.isArray(patch.changes)) {
      invalid("patch must be { id: string, rationale?: string, changes: { [dottedPath]: value } }");
    }
    const judgeMode = modeOf(input.judgeMode, new Set(["none", "fake"]));
    const normalized: arc.ArcPatch = { id: patch.id as string, rationale: (patch.rationale as string | undefined) ?? "", changes: patch.changes as Record<string, unknown> };
    const s = store();
    const { activeConfig } = await s.loadRsiState();
    const regression = await arc.loadRegressionSet(s.regressionPath);
    const decision = await arc.evaluatePatch(activeConfig, normalized, arc.consistencyCases(), regression, judgeMode === "fake" ? { judge: arc.fakeJudge } : {});
    const { record, state } = await s.recordDecision(normalized, judgeMode, decision, input.applyIfPromoted === true);
    emit("arc:rsi:decision", { decisionId: record.id, patchId: record.patch.id, promoted: record.promoted, applied: record.applied });
    return c.json({
      decision: { ...record, baselineFailed: decision.baseline.failed, candidateFailed: decision.candidate?.failed ?? null },
      applied: record.applied, activeConfig: state.activeConfig,
      judgeMode, judgeName: judgeMode === "fake" ? arc.fakeJudge.name : null,
    });
  }));
}
