import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initTruth, loadTruth } from "../arc/truth.js";
import { ProposalStore, canTransition } from "../arc/proposal.js";
import { arcPaths } from "../arc/paths.js";
import { invokeArcTool, tierForAction, toolsForCaller } from "../arc/tools.js";
import { auditDraftDeterministic, type ChapterDraft } from "../arc/audit.js";
import { sampleTruth } from "../arc/eval/cases.js";

const roots: string[] = [];
async function book(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "arc-proposal-"));
  roots.push(dir);
  await initTruth(dir, sampleTruth());
  return dir;
}
afterEach(async () => { await Promise.all(roots.splice(0).map((r) => rm(r, { recursive: true, force: true }))); });

const cleanDraft: ChapterDraft = {
  chapter: 3, title: "夜色", text: "林烬在后山练剑。",
  ops: [{ op: "character.gain", characterId: "linjin", item: "铜钥匙" }], claims: {}, citations: [],
};
const leakDraft: ChapterDraft = { ...cleanDraft, text: "林烬冷冷道：“我是皇族遗孤。”", ops: [] };

async function toAwaitingAuthor(store: ProposalStore, draft: ChapterDraft) {
  const p = await store.create(draft);
  await store.attachAudit(p.id, auditDraftDeterministic(draft, sampleTruth(), { bannedWords: [], notes: [] }));
  return store.submitToAuthor(p.id);
}

describe("proposal state machine", () => {
  it("encodes the allowed transitions", () => {
    expect(canTransition("draft", "audited")).toBe(true);
    expect(canTransition("draft", "confirmed")).toBe(false);
    expect(canTransition("audited", "committed")).toBe(false);
    expect(canTransition("awaiting_author", "confirmed")).toBe(true);
    expect(canTransition("committed", "reverted")).toBe(true);
    expect(canTransition("rejected", "draft")).toBe(false);
  });

  it("writes nothing before commit, snapshots before commit, and commits only after author confirmation", async () => {
    const dir = await book();
    const store = new ProposalStore(dir);
    const p = await toAwaitingAuthor(store, cleanDraft);
    await expect(store.commit(p.id)).rejects.toMatchObject({ code: "ARC_COMMIT_UNAUTHORIZED" });
    await expect(readFile(arcPaths.chapter(dir, 3), "utf-8")).rejects.toMatchObject({ code: "ENOENT" });
    expect((await loadTruth(dir)).revision).toBe(0);

    await expect(store.authorDecide(p.id, "confirm", { actor: "model" })).rejects.toMatchObject({ code: "ARC_ACTOR_FORBIDDEN" });
    await store.authorDecide(p.id, "confirm", { actor: "author" });
    const committed = await store.commit(p.id);
    expect(committed.status).toBe("committed");
    expect(committed.history.map((h) => h.to)).toEqual(["draft", "audited", "awaiting_author", "confirmed", "committed"]);
    expect((await loadTruth(dir)).characters.linjin!.inventory).toContain("铜钥匙");
    const snapshot = JSON.parse(await readFile(arcPaths.snapshot(dir, p.id), "utf-8"));
    expect(snapshot.truth.revision).toBe(0);
    expect(await readFile(arcPaths.chapter(dir, 3), "utf-8")).toContain("林烬在后山练剑");
  });

  it("requires the author to name each blocking issue to confirm over it", async () => {
    const dir = await book();
    const store = new ProposalStore(dir);
    const p = await toAwaitingAuthor(store, leakDraft);
    expect(p.audit?.verdict).toBe("needs_author");
    await expect(store.authorDecide(p.id, "confirm", { actor: "author" })).rejects.toMatchObject({ code: "ARC_UNRESOLVED_CONFLICTS" });
    const confirmed = await store.authorDecide(p.id, "confirm", { actor: "author", overrideIssueCodes: ["knowledge_leak"] });
    expect(confirmed.authorOverrides).toEqual(["knowledge_leak"]);
  });

  it("reverts a commit back to the snapshot, but blocks revert when a human edited the chapter", async () => {
    const dir = await book();
    const store = new ProposalStore(dir);
    const p = await toAwaitingAuthor(store, cleanDraft);
    await store.authorDecide(p.id, "confirm", { actor: "author" });
    await store.commit(p.id);

    await writeFile(arcPaths.chapter(dir, 3), "人工改过的内容\n", "utf-8");
    await expect(store.revert(p.id, { actor: "author" })).rejects.toMatchObject({ code: "ARC_HUMAN_EDITED" });
    expect((await loadTruth(dir)).revision).toBe(1);
    expect(await readFile(arcPaths.chapter(dir, 3), "utf-8")).toBe("人工改过的内容\n");

    // Restore the committed bytes: revert is allowed again and restores truth + removes the chapter.
    const { renderChapter } = await import("../arc/proposal.js");
    await writeFile(arcPaths.chapter(dir, 3), renderChapter(cleanDraft), "utf-8");
    await expect(store.revert(p.id, { actor: "model" })).rejects.toMatchObject({ code: "ARC_ACTOR_FORBIDDEN" });
    const reverted = await store.revert(p.id, { actor: "author" });
    expect(reverted.status).toBe("reverted");
    expect((await loadTruth(dir)).revision).toBe(0);
    expect((await loadTruth(dir)).characters.linjin!.inventory).not.toContain("铜钥匙");
    await expect(readFile(arcPaths.chapter(dir, 3), "utf-8")).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("rejects a stale proposal whose base revision is behind the truth", async () => {
    const dir = await book();
    const store = new ProposalStore(dir);
    const a = await toAwaitingAuthor(store, cleanDraft);
    const b = await toAwaitingAuthor(store, { ...cleanDraft, ops: [] });
    await store.authorDecide(a.id, "confirm", { actor: "author" });
    await store.authorDecide(b.id, "confirm", { actor: "author" });
    await store.commit(a.id);
    await expect(store.commit(b.id)).rejects.toMatchObject({ code: "ARC_PROPOSAL_STALE" });
  });
});

describe("tool tiers", () => {
  it("maps upstream ActionRisk onto Arc tiers", () => {
    expect(tierForAction({ risk: "read" })).toBe("read");
    expect(tierForAction({ risk: "recoverable-write" })).toBe("propose");
    expect(tierForAction({ risk: "recoverable-write", requiresConfirmation: true })).toBe("commit");
    expect(tierForAction({ risk: "destructive-write" })).toBe("commit");
  });

  it("never offers or runs commit tools for a model caller", async () => {
    const dir = await book();
    expect(toolsForCaller("model").some((t) => t.tier === "commit")).toBe(false);
    const calls: string[] = [];
    const model = { bookDir: dir, caller: "model" as const, onCall: (r: { tool: string; ok: boolean }) => calls.push(`${r.tool}:${r.ok}`) };
    const truth = await invokeArcTool(model, { tool: "read_truth", input: {} });
    expect((truth as { revision: number }).revision).toBe(0);
    const p = (await invokeArcTool(model, { tool: "propose_chapter", input: { draft: cleanDraft } })) as { id: string; status: string };
    expect(p.status).toBe("draft");
    await expect(invokeArcTool(model, { tool: "commit_proposal", input: { proposalId: p.id } })).rejects.toMatchObject({ code: "ARC_TOOL_FORBIDDEN" });
    // Even the author's commit tool refuses a proposal that was never confirmed.
    await expect(invokeArcTool({ bookDir: dir, caller: "author" }, { tool: "commit_proposal", input: { proposalId: p.id } })).rejects.toMatchObject({ code: "ARC_COMMIT_UNAUTHORIZED" });
    expect(calls).toEqual(["read_truth:true", "propose_chapter:true", "commit_proposal:false"]);
    expect((await loadTruth(dir)).revision).toBe(0);
  });
});
