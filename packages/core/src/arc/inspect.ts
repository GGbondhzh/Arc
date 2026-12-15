import { readdir } from "node:fs/promises";
import { dirname } from "node:path";
import { readJsonFile, readTextFile, sha256 } from "./hash.js";
import { arcPaths } from "./paths.js";
import { loadTruth, type StoryTruth, type TruthOp } from "./truth.js";
import type { ChapterJob } from "./chapter-job.js";
import type { ChapterProposal } from "./proposal.js";

/**
 * Read-only projections for UIs (Studio API). Nothing here writes; the real
 * checks still run inside ProposalStore.commit/revert and persistTruth.
 */

export async function listChapterJobs(bookDir: string): Promise<ChapterJob[]> {
  const dir = dirname(arcPaths.job(bookDir, 1));
  let names: string[] = [];
  try { names = await readdir(dir); } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  const jobs = await Promise.all(names.filter((n) => /^chapter-\d+\.json$/.test(n)).map((n) => readJsonFile<ChapterJob>(`${dir}/${n}`)));
  return jobs.filter((j): j is ChapterJob => j !== null).sort((a, b) => a.chapter - b.chapter);
}

export interface TruthDiffEntry {
  readonly op: TruthOp["op"];
  readonly targetKind: "character" | "setting" | "secret" | "hook" | "timeline";
  readonly targetId: string;
  readonly before: string;
  readonly after: string;
}

/** Human-readable before/after per op, computed against the given truth. Never throws. */
export function previewTruthOpsDiff(truth: StoryTruth, ops: ReadonlyArray<TruthOp>, chapter: number): TruthDiffEntry[] {
  return ops.map((op): TruthDiffEntry => {
    switch (op.op) {
      case "character.upsert": {
        const prev = truth.characters[op.character.id];
        return { op: op.op, targetKind: "character", targetId: op.character.id, before: prev ? `${prev.name} v${prev.version}` : "(new)", after: op.character.name };
      }
      case "character.learn": {
        const c = truth.characters[op.characterId];
        const knows = c?.knows ?? [];
        return { op: op.op, targetKind: "character", targetId: op.characterId, before: `knows: ${JSON.stringify(knows)}`, after: `knows: ${JSON.stringify([...new Set([...knows, op.secretId])])}` };
      }
      case "character.gain":
      case "character.lose": {
        const inv = truth.characters[op.characterId]?.inventory ?? [];
        const after = op.op === "character.gain" ? [...inv, op.item] : inv.filter((i) => i !== op.item);
        return { op: op.op, targetKind: "character", targetId: op.characterId, before: `inventory: ${JSON.stringify(inv)}`, after: `inventory: ${JSON.stringify(after)}` };
      }
      case "setting.upsert": {
        const prev = truth.settings[op.setting.id];
        return { op: op.op, targetKind: "setting", targetId: op.setting.id, before: prev ? `v${prev.version}: ${prev.body}` : "(new)", after: op.setting.body };
      }
      case "secret.upsert": {
        const prev = truth.secrets[op.secret.id];
        return { op: op.op, targetKind: "secret", targetId: op.secret.id, before: prev ? prev.description : "(new)", after: op.secret.description };
      }
      case "hook.plant":
        return { op: op.op, targetKind: "hook", targetId: op.hook.id, before: "(none)", after: `open, due by chapter ${op.hook.dueByChapter}` };
      case "hook.resolve": {
        const h = truth.hooks[op.hookId];
        return { op: op.op, targetKind: "hook", targetId: op.hookId, before: `status: ${h?.status ?? "(missing)"}`, after: `status: resolved (chapter ${chapter})` };
      }
      case "timeline.add":
        return { op: op.op, targetKind: "timeline", targetId: op.event.id, before: "(none)", after: `day ${op.event.day}${op.event.flashback ? " (flashback)" : ""}: ${op.event.description}` };
    }
  });
}

export type RevertBlockReason = "not_committed" | "not_latest" | "human_edited" | "snapshot_missing";

/** Pre-check for UI hints only; POST undo still runs the authoritative checks in ProposalStore.revert. */
export async function checkRevertEligibility(bookDir: string, proposal: ChapterProposal, truth?: StoryTruth): Promise<{ canRevert: boolean; reason?: RevertBlockReason }> {
  if (proposal.status !== "committed" || !proposal.commit) return { canRevert: false, reason: "not_committed" };
  const current = truth ?? await loadTruth(bookDir);
  if (current.revision !== proposal.baseRevision + 1) return { canRevert: false, reason: "not_latest" };
  const onDisk = await readTextFile(arcPaths.chapter(bookDir, proposal.chapter));
  if ((onDisk === null ? null : sha256(onDisk)) !== proposal.commit.chapterHash) return { canRevert: false, reason: "human_edited" };
  if (!(await readJsonFile(arcPaths.snapshot(bookDir, proposal.id)))) return { canRevert: false, reason: "snapshot_missing" };
  return { canRevert: true };
}

/** Character count of the chapter body (CJK-friendly: whitespace excluded). */
export function draftWordCount(text: string): number {
  return text.replace(/\s+/g, "").length;
}
