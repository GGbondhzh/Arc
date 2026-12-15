import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { consistencyCases } from "../arc/eval/cases.js";
import { fakeJudge, loadRegressionSet, recordRegressions, runConsistencyEval, type ArcJudge } from "../arc/eval/consistency.js";
import { DEFAULT_TUNABLE_CONFIG, applyPatch, evaluatePatch } from "../arc/eval/rsi.js";
import { runAudit } from "../arc/audit.js";

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((r) => rm(r, { recursive: true, force: true }))); });

describe("four-dimension audit", () => {
  it("returns severity and evidence (line + truth refs) for an intercepted leak", async () => {
    const leak = consistencyCases().find((c) => c.id === "leak-text")!;
    const report = await runAudit(leak.draft, leak.truth, leak.style);
    expect(report.verdict).toBe("needs_author");
    const issue = report.issues[0]!;
    expect(issue).toMatchObject({ code: "knowledge_leak", dimension: "persona", severity: "blocker", source: "assertion" });
    expect(issue.evidence[0]).toMatchObject({ line: 1 });
    expect(issue.evidence.map((e) => e.truthRef?.kind)).toContain("secret");
    expect(report.checkedDimensions).toEqual(["truth", "persona", "hook", "timeline", "style"]);
  });

  it("adds reviewer issues and records a failing reviewer without failing the audit", async () => {
    const clean = consistencyCases().find((c) => c.id === "clean")!;
    const report = await runAudit(clean.draft, clean.truth, clean.style, undefined, [
      async () => [{ code: "flat_dialogue", dimension: "style", severity: "minor", message: "对白偏平", evidence: [] }],
      async () => { throw new Error("judge offline"); },
    ]);
    expect(report.issues.map((i) => `${i.code}:${i.source}`)).toEqual(["flat_dialogue:reviewer", "reviewer_unavailable:reviewer"]);
    expect(report.verdict).toBe("pass");
  });
});

describe("consistency eval set", () => {
  it("passes every case under the default config (assertion layer + fake judge)", async () => {
    const cases = consistencyCases();
    const run = await runConsistencyEval(cases, { judge: fakeJudge });
    expect(run.failed).toEqual([]);
    expect(run.passed).toBe(cases.length);
    expect(cases.length).toBeGreaterThanOrEqual(13);
  });

  it("is repeatable: two runs give identical results", async () => {
    const a = await runConsistencyEval(consistencyCases());
    const b = await runConsistencyEval(consistencyCases());
    expect(a).toEqual(b);
  });

  it("writes failing cases to the regression set file without duplicates", async () => {
    const dir = await mkdtemp(join(tmpdir(), "arc-eval-"));
    roots.push(dir);
    const path = join(dir, "regression.json");
    const cases = consistencyCases();
    const weak = applyPatch(DEFAULT_TUNABLE_CONFIG, { id: "no-persona", rationale: "", changes: { "audit.checks.persona": false } });
    const run = await runConsistencyEval(cases, { auditConfig: weak.audit });
    expect([...run.failed].sort()).toEqual(["item-nowhere", "leak-claim", "leak-text"]);
    expect(await recordRegressions(path, cases, run)).toHaveLength(3);
    expect(await recordRegressions(path, cases, run)).toHaveLength(0);
    expect((await loadRegressionSet(path)).map((c) => c.id).sort()).toEqual(["item-nowhere", "leak-claim", "leak-text"]);
  });

  it("lets an injected judge veto an assertion pass", async () => {
    const strict: ArcJudge = { name: "veto", judge: async () => ({ pass: false, score: 0, rationale: "no" }) };
    const run = await runConsistencyEval(consistencyCases().slice(0, 2), { judge: strict });
    expect(run.passed).toBe(0);
    expect(run.results.every((r) => r.assertionPass)).toBe(true);
  });
});

describe("RSI promotion gate", () => {
  const cases = consistencyCases();

  it("rejects a patch that regresses any previously passing case", async () => {
    const decision = await evaluatePatch(DEFAULT_TUNABLE_CONFIG, { id: "relax-timeline", rationale: "fewer interruptions", changes: { "audit.checks.timeline": false } }, cases, []);
    expect(decision.promoted).toBe(false);
    expect(decision.regressions).toEqual(["timeline-regress"]);
    expect(decision.config).toBe(DEFAULT_TUNABLE_CONFIG);
  });

  it("rejects a patch that touches a locked surface", async () => {
    const decision = await evaluatePatch(DEFAULT_TUNABLE_CONFIG, { id: "hack", rationale: "", changes: { "audit.severityOverrides": { knowledge_leak: "minor" } } }, cases, []);
    expect(decision.promoted).toBe(false);
    expect(decision.reason).toMatch(/locked surface/);
  });

  it("promotes a patch that fixes a failing case without regressions", async () => {
    const lenient = applyPatch(DEFAULT_TUNABLE_CONFIG, { id: "lenient", rationale: "", changes: { "audit.hookGraceChapters": 1 } });
    const decision = await evaluatePatch(lenient, { id: "tighten-hooks", rationale: "catch forgotten hooks", changes: { "audit.hookGraceChapters": 0 } }, cases, []);
    expect(decision.baseline.failed).toEqual(["hook-forgotten"]);
    expect(decision.promoted).toBe(true);
    expect(decision.candidate?.passed).toBe(cases.length);
    expect(decision.config.audit.hookGraceChapters).toBe(0);
  });

  it("promotes a neutral prompt/retrieval patch (no regression) and validates values", async () => {
    const ok = await evaluatePatch(DEFAULT_TUNABLE_CONFIG, { id: "prompt", rationale: "", changes: { "prompt.promptSuffix": "保持冷峻文风", "retrieval.settingSearchLimit": 5 } }, cases, []);
    expect(ok.promoted).toBe(true);
    expect(ok.config.retrieval.settingSearchLimit).toBe(5);
    const bad = await evaluatePatch(DEFAULT_TUNABLE_CONFIG, { id: "bad", rationale: "", changes: { "retrieval.settingSearchLimit": 999 } }, cases, []);
    expect(bad.promoted).toBe(false);
  });
});
