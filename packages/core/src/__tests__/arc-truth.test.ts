import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyTruthOps, initTruth, loadTruth, persistTruth, truthHash } from "../arc/truth.js";
import { AuthorMemory } from "../arc/author-memory.js";
import { citeSetting, citationStatus, searchSettings, staleCitations } from "../arc/citation.js";
import { ProposalStore } from "../arc/proposal.js";
import { arcPaths } from "../arc/paths.js";
import { sampleTruth } from "../arc/eval/cases.js";
import { ArcError } from "../arc/hash.js";

const roots: string[] = [];
async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "arc-truth-"));
  roots.push(dir);
  return dir;
}
afterEach(async () => { await Promise.all(roots.splice(0).map((r) => rm(r, { recursive: true, force: true }))); });

describe("story truth", () => {
  it("applies ops purely, bumping revision and only touched entity versions", () => {
    const base = sampleTruth();
    const next = applyTruthOps(base, [
      { op: "character.gain", characterId: "linjin", item: "玉佩" },
      { op: "hook.resolve", hookId: "jade_origin" },
      { op: "timeline.add", event: { id: "t3", day: 5, description: "夜", flashback: false } },
    ], 3);
    expect(base.characters.linjin!.inventory).toEqual(["短剑"]);
    expect(next.revision).toBe(base.revision + 1);
    expect(next.lastCommittedChapter).toBe(3);
    expect(next.characters.linjin).toMatchObject({ inventory: ["短剑", "玉佩"], version: 2 });
    expect(next.characters.suwan!.version).toBe(1);
    expect(next.hooks.jade_origin).toMatchObject({ status: "resolved", resolvedChapter: 3, version: 2 });
    expect(next.timeline.at(-1)).toMatchObject({ id: "t3", chapter: 3, version: 1 });
  });

  it("rejects ops on unknown entities or items not held", () => {
    expect(() => applyTruthOps(sampleTruth(), [{ op: "character.lose", characterId: "linjin", item: "铜镜" }], 3)).toThrow(/does not hold/);
    expect(() => applyTruthOps(sampleTruth(), [{ op: "character.learn", characterId: "nobody", secretId: "royal_orphan" }], 3)).toThrow(/Unknown character/);
  });

  it("refuses to re-seed an existing truth file", async () => {
    const dir = await tempDir();
    await initTruth(dir, sampleTruth());
    await expect(initTruth(dir, sampleTruth())).rejects.toMatchObject({ code: "ARC_TRUTH_EXISTS" });
  });
});

describe("persistTruth guard (no bypass of author confirmation)", () => {
  it("rejects writes without a proposal, for unconfirmed proposals, forged in-memory status, or mismatched content", async () => {
    const dir = await tempDir();
    await initTruth(dir, sampleTruth());
    const base = await loadTruth(dir);
    const ops = [{ op: "character.gain" as const, characterId: "linjin", item: "玉佩" }];
    const next = applyTruthOps(base, ops, 3);

    await expect(persistTruth(dir, next, { kind: "commit", proposalId: "ghost" })).rejects.toMatchObject({ code: "ARC_COMMIT_UNAUTHORIZED" });

    const store = new ProposalStore(dir);
    const p = await store.create({ chapter: 3, title: "t", text: "x", ops, claims: {}, citations: [] });
    await expect(persistTruth(dir, next, { kind: "commit", proposalId: p.id })).rejects.toMatchObject({ code: "ARC_COMMIT_UNAUTHORIZED" });
    // Forging the status on an in-memory copy does not help: the guard reads the record from disk.
    await expect(store.commit.call(Object.assign(Object.create(ProposalStore.prototype), { bookDir: dir, now: () => "t", get: async () => ({ ...p, status: "confirmed" }) }), p.id))
      .rejects.toMatchObject({ code: "ARC_COMMIT_UNAUTHORIZED" });

    await store.attachAudit(p.id, { chapter: 3, issues: [], verdict: "pass", checkedDimensions: [] });
    await store.submitToAuthor(p.id);
    await store.authorDecide(p.id, "confirm", { actor: "author" });
    const tampered = applyTruthOps(base, [{ op: "character.gain", characterId: "linjin", item: "神兵" }], 3);
    await expect(persistTruth(dir, tampered, { kind: "commit", proposalId: p.id })).rejects.toThrow(/does not match/);
    expect(truthHash(await loadTruth(dir))).toBe(truthHash(base));
  });
});

describe("author memory is separate from story truth", () => {
  it("stores preferences in a project-level namespace and only uses confirmed ones", async () => {
    const root = await tempDir();
    const bookDir = join(root, "books", "b");
    await initTruth(bookDir, sampleTruth());
    const memory = new AuthorMemory(root);
    await memory.set({ id: "a", kind: "banned_word", value: "不禁" });
    await memory.suggest({ id: "b", kind: "banned_word", value: "仿佛" });
    await memory.suggest({ id: "c", kind: "max_sentence_chars", value: "40" });
    expect(await memory.styleRules()).toEqual({ bannedWords: ["不禁"], notes: [] });
    await memory.decide("c", "confirmed");
    expect((await memory.styleRules()).maxSentenceChars).toBe(40);
    expect(memory.path.startsWith(join(root, "arc-author"))).toBe(true);
    expect(memory.path.startsWith(join(bookDir, "arc"))).toBe(false);
    const truthText = await readFile(arcPaths.truth(bookDir), "utf-8");
    expect(truthText).not.toContain("不禁");
  });
});

describe("versioned setting citations", () => {
  it("marks a citation stale after the setting changes and missing after deletion", () => {
    const truth = sampleTruth();
    const hits = searchSettings(truth, "藏经阁 门规");
    expect(hits[0]).toMatchObject({ settingId: "sect_rules", version: 1 });
    const cite = citeSetting(truth, "sect_rules");
    expect(citationStatus(cite, truth)).toBe("valid");
    const edited = applyTruthOps(truth, [{ op: "setting.upsert", setting: { id: "sect_rules", title: "青岚宗门规", body: "月圆夜可入藏经阁。", keywords: ["门规"] } }], 3);
    expect(edited.settings.sect_rules!.version).toBe(2);
    expect(citationStatus(cite, edited)).toBe("stale");
    expect(staleCitations([cite, citeSetting(edited, "ember_art")], edited)).toEqual([cite]);
    const { sect_rules: _gone, ...rest } = edited.settings;
    expect(citationStatus(cite, { ...edited, settings: rest })).toBe("missing");
  });

  it("is an ArcError subclass for guard failures", () => {
    expect(new ArcError("X", "y")).toBeInstanceOf(Error);
  });
});
