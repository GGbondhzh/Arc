import { applyTruthOps, type StoryTruth, type TruthOp } from "./truth.js";
import { staleCitations, type SettingCitation } from "./citation.js";
import type { StyleRules } from "./author-memory.js";
import { ArcError } from "./hash.js";

/**
 * Four-dimension chapter audit: persona (who knows/holds what), hooks,
 * timeline, style. Deterministic assertions run first; optional semantic
 * reviewers (an LLM in production, fakes in tests) can only add issues.
 * Any blocker/major issue suspends the chapter to the author.
 */

export type AuditDimension = "persona" | "hook" | "timeline" | "style" | "truth";
export type AuditSeverity = "blocker" | "major" | "minor";

export interface AuditEvidence {
  readonly line?: number;
  readonly quote?: string;
  readonly truthRef?: { readonly kind: "character" | "secret" | "hook" | "timeline" | "setting"; readonly id: string; readonly version?: number };
}

export interface AuditIssue {
  readonly code: string;
  readonly dimension: AuditDimension;
  readonly severity: AuditSeverity;
  readonly message: string;
  readonly evidence: ReadonlyArray<AuditEvidence>;
  readonly source: "assertion" | "reviewer";
}

export interface AuditReport {
  readonly chapter: number;
  readonly issues: ReadonlyArray<AuditIssue>;
  /** pass = nothing blocking; needs_author = conflicts must be decided by the author. */
  readonly verdict: "pass" | "needs_author";
  readonly checkedDimensions: ReadonlyArray<AuditDimension>;
}

/** Structured facts the draft relies on. Extracted by the model in production; scripted in tests. */
export interface DraftClaims {
  readonly reveals?: ReadonlyArray<{ readonly characterId: string; readonly secretId: string; readonly quote?: string }>;
  readonly itemUses?: ReadonlyArray<{ readonly characterId: string; readonly item: string; readonly quote?: string }>;
}

export interface ChapterDraft {
  readonly chapter: number;
  readonly title: string;
  readonly text: string;
  readonly ops: ReadonlyArray<TruthOp>;
  readonly claims: DraftClaims;
  readonly citations: ReadonlyArray<SettingCitation>;
  /** Set by a model adapter when structured extraction failed; the audit blocks on it. */
  readonly extractionError?: string;
}

/** The patchable audit surface (RSI may only tune these fields). */
export interface AuditConfig {
  readonly checks: { readonly persona: boolean; readonly hook: boolean; readonly timeline: boolean; readonly style: boolean };
  readonly hookGraceChapters: number;
}

export const DEFAULT_AUDIT_CONFIG: AuditConfig = {
  checks: { persona: true, hook: true, timeline: true, style: true },
  hookGraceChapters: 0,
};

export type SemanticReviewer = (draft: ChapterDraft, truth: StoryTruth) => Promise<ReadonlyArray<Omit<AuditIssue, "source">>>;

function findLine(text: string, needle: string): AuditEvidence {
  const lines = text.split("\n");
  const index = lines.findIndex((l) => l.includes(needle));
  return index >= 0 ? { line: index + 1, quote: lines[index]!.trim() } : { quote: needle };
}

function learnedInDraft(ops: ReadonlyArray<TruthOp>, characterId: string, secretId: string): boolean {
  return ops.some((op) => op.op === "character.learn" && op.characterId === characterId && op.secretId === secretId);
}

function gainedInDraft(ops: ReadonlyArray<TruthOp>, characterId: string, item: string): boolean {
  return ops.some((op) => op.op === "character.gain" && op.characterId === characterId && op.item === item);
}

function auditPersona(draft: ChapterDraft, truth: StoryTruth): AuditIssue[] {
  const issues: AuditIssue[] = [];
  const reported = new Set<string>();
  const leak = (characterId: string, secretId: string, evidence: AuditEvidence) => {
    const key = `${characterId}:${secretId}`;
    if (reported.has(key)) return;
    reported.add(key);
    const c = truth.characters[characterId]!;
    const s = truth.secrets[secretId]!;
    issues.push({
      code: "knowledge_leak", dimension: "persona", severity: "blocker", source: "assertion",
      message: `${c.name} shows knowledge of "${s.description}" without having learned it.`,
      evidence: [evidence, { truthRef: { kind: "character", id: c.id, version: c.version } }, { truthRef: { kind: "secret", id: s.id, version: s.version } }],
    });
  };
  for (const reveal of draft.claims.reveals ?? []) {
    const c = truth.characters[reveal.characterId];
    if (!c || !truth.secrets[reveal.secretId]) continue;
    if (!c.knows.includes(reveal.secretId) && !learnedInDraft(draft.ops, c.id, reveal.secretId)) {
      leak(c.id, reveal.secretId, reveal.quote ? findLine(draft.text, reveal.quote) : {});
    }
  }
  // Text assertion: a line that names a character and contains a secret's keyword.
  const lines = draft.text.split("\n");
  lines.forEach((line, i) => {
    for (const c of Object.values(truth.characters)) {
      if (!line.includes(c.name)) continue;
      for (const s of Object.values(truth.secrets)) {
        if (c.knows.includes(s.id) || learnedInDraft(draft.ops, c.id, s.id)) continue;
        if (s.keywords.some((k) => line.includes(k)) && isSpokenBy(line, c.name)) {
          leak(c.id, s.id, { line: i + 1, quote: line.trim() });
        }
      }
    }
  });
  for (const use of draft.claims.itemUses ?? []) {
    const c = truth.characters[use.characterId];
    if (!c) continue;
    if (!c.inventory.includes(use.item) && !gainedInDraft(draft.ops, c.id, use.item)) {
      issues.push({
        code: "item_from_nowhere", dimension: "persona", severity: "blocker", source: "assertion",
        message: `${c.name} uses "${use.item}" which they never obtained.`,
        evidence: [use.quote ? findLine(draft.text, use.quote) : findLine(draft.text, use.item), { truthRef: { kind: "character", id: c.id, version: c.version } }],
      });
    }
  }
  return issues;
}

/** "林烬说：…" / "林烬道：…" / "林烬：…" — the character is the speaker of this line. */
function isSpokenBy(line: string, name: string): boolean {
  const trimmed = line.trimStart();
  if (!trimmed.startsWith(name)) return false;
  const after = trimmed.slice(name.length, name.length + 6);
  return /^[^。！？，,]{0,4}[：:「“"]/.test(after);
}

function auditHooks(draft: ChapterDraft, truth: StoryTruth, config: AuditConfig): AuditIssue[] {
  const resolvedNow = new Set(draft.ops.flatMap((op) => (op.op === "hook.resolve" ? [op.hookId] : [])));
  return Object.values(truth.hooks)
    .filter((h) => h.status === "open" && !resolvedNow.has(h.id) && draft.chapter > h.dueByChapter + config.hookGraceChapters)
    .map((h) => ({
      code: "hook_forgotten", dimension: "hook" as const, severity: "major" as const, source: "assertion" as const,
      message: `Hook "${h.description}" was due by chapter ${h.dueByChapter} and is still open.`,
      evidence: [{ truthRef: { kind: "hook" as const, id: h.id, version: h.version } }],
    }));
}

function auditTimeline(draft: ChapterDraft, truth: StoryTruth): AuditIssue[] {
  const issues: AuditIssue[] = [];
  let latest = truth.timeline.filter((e) => !e.flashback).reduce<{ day: number; id?: string; version?: number }>(
    (max, e) => (e.day > max.day ? { day: e.day, id: e.id, version: e.version } : max), { day: Number.NEGATIVE_INFINITY },
  );
  for (const op of draft.ops) {
    if (op.op !== "timeline.add" || op.event.flashback) continue;
    if (op.event.day < latest.day) {
      issues.push({
        code: "timeline_regression", dimension: "timeline", severity: "blocker", source: "assertion",
        message: `Event "${op.event.description}" is on day ${op.event.day}, before day ${latest.day} already in the story (not marked flashback).`,
        evidence: [findLine(draft.text, op.event.description), ...(latest.id ? [{ truthRef: { kind: "timeline" as const, id: latest.id, version: latest.version } }] : [])],
      });
    } else {
      latest = { day: op.event.day, id: op.event.id, version: 1 };
    }
  }
  return issues;
}

function auditStyle(draft: ChapterDraft, rules: StyleRules): AuditIssue[] {
  const issues: AuditIssue[] = [];
  for (const word of rules.bannedWords) {
    if (draft.text.includes(word)) {
      issues.push({ code: "banned_word", dimension: "style", severity: "minor", source: "assertion",
        message: `Author-banned word "${word}" appears.`, evidence: [findLine(draft.text, word)] });
    }
  }
  if (rules.maxSentenceChars) {
    const long = draft.text.split(/[。！？!?\n]/).map((s) => s.trim()).filter((s) => s.length > rules.maxSentenceChars!);
    if (long.length) {
      issues.push({ code: "sentence_too_long", dimension: "style", severity: "minor", source: "assertion",
        message: `${long.length} sentence(s) exceed ${rules.maxSentenceChars} chars.`, evidence: [findLine(draft.text, long[0]!)] });
    }
  }
  return issues;
}

function auditTruthOps(draft: ChapterDraft, truth: StoryTruth): AuditIssue[] {
  const issues: AuditIssue[] = [];
  if (draft.extractionError) {
    issues.push({ code: "extraction_failed", dimension: "truth", severity: "blocker", source: "assertion",
      message: `Structured facts could not be extracted from this draft (${draft.extractionError}); persona/hook/timeline checks are unreliable.`, evidence: [] });
  }
  try {
    applyTruthOps(truth, draft.ops, draft.chapter);
  } catch (error) {
    issues.push({ code: "invalid_truth_op", dimension: "truth", severity: "blocker", source: "assertion",
      message: error instanceof ArcError ? error.message : String(error), evidence: [] });
  }
  for (const c of staleCitations(draft.citations, truth)) {
    issues.push({ code: "stale_citation", dimension: "truth", severity: "major", source: "assertion",
      message: `Draft cites setting "${c.settingId}" v${c.version}, which has changed or been removed.`,
      evidence: [{ truthRef: { kind: "setting", id: c.settingId, version: c.version } }] });
  }
  return issues;
}

export function auditDraftDeterministic(draft: ChapterDraft, truth: StoryTruth, rules: StyleRules, config: AuditConfig = DEFAULT_AUDIT_CONFIG): AuditReport {
  const dims: AuditDimension[] = ["truth"];
  const issues = [...auditTruthOps(draft, truth)];
  if (config.checks.persona) { dims.push("persona"); issues.push(...auditPersona(draft, truth)); }
  if (config.checks.hook) { dims.push("hook"); issues.push(...auditHooks(draft, truth, config)); }
  if (config.checks.timeline) { dims.push("timeline"); issues.push(...auditTimeline(draft, truth)); }
  if (config.checks.style) { dims.push("style"); issues.push(...auditStyle(draft, rules)); }
  return report(draft.chapter, issues, dims);
}

/** Deterministic first, then reviewers in parallel; a failing reviewer is recorded, never fatal. */
export async function runAudit(
  draft: ChapterDraft, truth: StoryTruth, rules: StyleRules,
  config: AuditConfig = DEFAULT_AUDIT_CONFIG, reviewers: ReadonlyArray<SemanticReviewer> = [],
): Promise<AuditReport> {
  const base = auditDraftDeterministic(draft, truth, rules, config);
  const settled = await Promise.allSettled(reviewers.map((r) => r(draft, truth)));
  const extra: AuditIssue[] = settled.flatMap((s): AuditIssue[] => s.status === "fulfilled"
    ? s.value.map((i) => ({ ...i, source: "reviewer" }))
    : [{ code: "reviewer_unavailable", dimension: "truth", severity: "minor", source: "reviewer", message: String(s.reason), evidence: [] }]);
  return report(draft.chapter, [...base.issues, ...extra], base.checkedDimensions);
}

function report(chapter: number, issues: AuditIssue[], dims: ReadonlyArray<AuditDimension>): AuditReport {
  const blocking = issues.some((i) => i.severity !== "minor");
  return { chapter, issues, verdict: blocking ? "needs_author" : "pass", checkedDimensions: dims };
}

export function blockingIssues(report: AuditReport): AuditIssue[] {
  return report.issues.filter((i) => i.severity !== "minor");
}
