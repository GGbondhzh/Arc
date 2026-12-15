import { z } from "zod";
import { ArcError, hashValue, readJsonFile, writeJsonFile } from "./hash.js";
import { arcPaths } from "./paths.js";

/**
 * Story truth: the single source of story facts for an Arc book.
 * Every entity carries its own version; the whole file carries a revision.
 * Agents never write this file directly: see persistTruth().
 */

const Id = z.string().min(1).regex(/^[a-z0-9][a-z0-9_-]*$/i, "ids are ascii slugs");

export const CharacterSchema = z.object({
  id: Id,
  name: z.string().min(1),
  traits: z.array(z.string()).default([]),
  knows: z.array(Id).default([]),
  inventory: z.array(z.string()).default([]),
  version: z.number().int().positive(),
}).strict();

export const SettingSchema = z.object({
  id: Id,
  title: z.string().min(1),
  body: z.string(),
  keywords: z.array(z.string()).default([]),
  version: z.number().int().positive(),
}).strict();

export const SecretSchema = z.object({
  id: Id,
  description: z.string().min(1),
  /** Phrases that reveal the secret when they appear in a character's mouth. */
  keywords: z.array(z.string().min(1)).min(1),
  version: z.number().int().positive(),
}).strict();

export const HookSchema = z.object({
  id: Id,
  description: z.string().min(1),
  plantedChapter: z.number().int().nonnegative(),
  dueByChapter: z.number().int().positive(),
  status: z.enum(["open", "resolved"]),
  resolvedChapter: z.number().int().positive().optional(),
  version: z.number().int().positive(),
}).strict();

export const TimelineEventSchema = z.object({
  id: Id,
  chapter: z.number().int().nonnegative(),
  /** Story-internal day number; must not go backwards unless flagged as flashback. */
  day: z.number().int(),
  description: z.string().min(1),
  flashback: z.boolean().default(false),
  version: z.number().int().positive(),
}).strict();

export const StoryTruthSchema = z.object({
  schemaVersion: z.literal(1),
  bookId: Id,
  revision: z.number().int().nonnegative(),
  lastCommittedChapter: z.number().int().nonnegative(),
  characters: z.record(z.string(), CharacterSchema),
  settings: z.record(z.string(), SettingSchema),
  secrets: z.record(z.string(), SecretSchema),
  hooks: z.record(z.string(), HookSchema),
  timeline: z.array(TimelineEventSchema),
}).strict();

export type Character = z.infer<typeof CharacterSchema>;
export type Setting = z.infer<typeof SettingSchema>;
export type Secret = z.infer<typeof SecretSchema>;
export type Hook = z.infer<typeof HookSchema>;
export type TimelineEvent = z.infer<typeof TimelineEventSchema>;
export type StoryTruth = z.infer<typeof StoryTruthSchema>;

type Unversioned<T> = Omit<T, "version">;

export const TruthOpSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("character.upsert"), character: CharacterSchema.omit({ version: true }) }).strict(),
  z.object({ op: z.literal("character.learn"), characterId: Id, secretId: Id }).strict(),
  z.object({ op: z.literal("character.gain"), characterId: Id, item: z.string().min(1) }).strict(),
  z.object({ op: z.literal("character.lose"), characterId: Id, item: z.string().min(1) }).strict(),
  z.object({ op: z.literal("setting.upsert"), setting: SettingSchema.omit({ version: true }) }).strict(),
  z.object({ op: z.literal("secret.upsert"), secret: SecretSchema.omit({ version: true }) }).strict(),
  z.object({ op: z.literal("hook.plant"), hook: HookSchema.omit({ version: true, status: true, resolvedChapter: true }) }).strict(),
  z.object({ op: z.literal("hook.resolve"), hookId: Id }).strict(),
  z.object({ op: z.literal("timeline.add"), event: TimelineEventSchema.omit({ version: true, chapter: true }) }).strict(),
]);
export type TruthOp = z.infer<typeof TruthOpSchema>;

export function emptyTruth(bookId: string): StoryTruth {
  return StoryTruthSchema.parse({
    schemaVersion: 1, bookId, revision: 0, lastCommittedChapter: 0,
    characters: {}, settings: {}, secrets: {}, hooks: {}, timeline: [],
  });
}

/** Seed a book's truth (revision 0). Refuses to overwrite an existing truth file. */
export async function initTruth(bookDir: string, seed: StoryTruth): Promise<StoryTruth> {
  const existing = await readJsonFile<unknown>(arcPaths.truth(bookDir));
  if (existing) throw new ArcError("ARC_TRUTH_EXISTS", "Story truth already exists; change it through a confirmed proposal.");
  const truth = StoryTruthSchema.parse({ ...seed, revision: 0 });
  await writeJsonFile(arcPaths.truth(bookDir), truth);
  return truth;
}

export async function loadTruth(bookDir: string): Promise<StoryTruth> {
  const raw = await readJsonFile<unknown>(arcPaths.truth(bookDir));
  if (!raw) throw new ArcError("ARC_TRUTH_MISSING", `No story truth at ${arcPaths.truth(bookDir)}`);
  return StoryTruthSchema.parse(raw);
}

export function truthHash(truth: StoryTruth): string {
  return hashValue(truth);
}

function bump<T extends { version: number }>(previous: T | undefined, next: Unversioned<T>): T {
  return { ...next, version: (previous?.version ?? 0) + 1 } as T;
}

function requireCharacter(truth: StoryTruth, id: string): Character {
  const character = truth.characters[id];
  if (!character) throw new ArcError("ARC_TRUTH_UNKNOWN_ENTITY", `Unknown character "${id}"`);
  return character;
}

/** Pure: returns a new truth with the ops applied, revision + 1, touched entity versions + 1. */
export function applyTruthOps(truth: StoryTruth, ops: ReadonlyArray<TruthOp>, chapter: number): StoryTruth {
  const next: StoryTruth = structuredClone(truth);
  for (const raw of ops) {
    const op = TruthOpSchema.parse(raw);
    switch (op.op) {
      case "character.upsert":
        next.characters[op.character.id] = bump(next.characters[op.character.id], op.character);
        break;
      case "character.learn": {
        const c = requireCharacter(next, op.characterId);
        if (!next.secrets[op.secretId]) throw new ArcError("ARC_TRUTH_UNKNOWN_ENTITY", `Unknown secret "${op.secretId}"`);
        if (!c.knows.includes(op.secretId)) next.characters[c.id] = { ...c, knows: [...c.knows, op.secretId], version: c.version + 1 };
        break;
      }
      case "character.gain": {
        const c = requireCharacter(next, op.characterId);
        next.characters[c.id] = { ...c, inventory: [...c.inventory, op.item], version: c.version + 1 };
        break;
      }
      case "character.lose": {
        const c = requireCharacter(next, op.characterId);
        if (!c.inventory.includes(op.item)) throw new ArcError("ARC_TRUTH_INVALID_OP", `${c.id} does not hold "${op.item}"`);
        next.characters[c.id] = { ...c, inventory: c.inventory.filter((i) => i !== op.item), version: c.version + 1 };
        break;
      }
      case "setting.upsert":
        next.settings[op.setting.id] = bump(next.settings[op.setting.id], op.setting);
        break;
      case "secret.upsert":
        next.secrets[op.secret.id] = bump(next.secrets[op.secret.id], op.secret);
        break;
      case "hook.plant":
        if (next.hooks[op.hook.id]) throw new ArcError("ARC_TRUTH_INVALID_OP", `Hook "${op.hook.id}" already planted`);
        next.hooks[op.hook.id] = { ...op.hook, status: "open", version: 1 };
        break;
      case "hook.resolve": {
        const hook = next.hooks[op.hookId];
        if (!hook) throw new ArcError("ARC_TRUTH_UNKNOWN_ENTITY", `Unknown hook "${op.hookId}"`);
        next.hooks[hook.id] = { ...hook, status: "resolved", resolvedChapter: chapter, version: hook.version + 1 };
        break;
      }
      case "timeline.add":
        if (next.timeline.some((e) => e.id === op.event.id)) throw new ArcError("ARC_TRUTH_INVALID_OP", `Timeline event "${op.event.id}" exists`);
        next.timeline.push({ ...op.event, chapter, version: 1 });
        break;
    }
  }
  next.revision = truth.revision + 1;
  next.lastCommittedChapter = Math.max(truth.lastCommittedChapter, chapter);
  return StoryTruthSchema.parse(next);
}

/**
 * The only function that writes story_truth.json after seeding.
 * It re-reads the proposal record from disk (an in-memory object cannot vouch
 * for itself) and accepts the write only when:
 *  - commit: the proposal is `confirmed`, its base revision matches the truth
 *    on disk, and the new truth equals base + the proposal's ops;
 *  - revert: the proposal is `committed` and the new truth equals its snapshot.
 */
export async function persistTruth(
  bookDir: string,
  nextTruth: StoryTruth,
  grant: { readonly kind: "commit" | "revert"; readonly proposalId: string },
): Promise<void> {
  const record = await readJsonFile<{
    id: string; status: string; chapter: number; baseRevision: number; ops: TruthOp[];
  }>(arcPaths.proposal(bookDir, grant.proposalId));
  if (!record) throw new ArcError("ARC_COMMIT_UNAUTHORIZED", `No proposal "${grant.proposalId}" on disk`);
  const current = await loadTruth(bookDir);
  if (grant.kind === "commit") {
    if (record.status !== "confirmed") {
      throw new ArcError("ARC_COMMIT_UNAUTHORIZED", `Proposal "${record.id}" is "${record.status}", not author-confirmed`, { status: record.status });
    }
    if (record.baseRevision !== current.revision) {
      throw new ArcError("ARC_PROPOSAL_STALE", `Proposal based on revision ${record.baseRevision}, truth is at ${current.revision}`, { baseRevision: record.baseRevision, currentRevision: current.revision });
    }
    const expected = applyTruthOps(current, record.ops, record.chapter);
    if (truthHash(expected) !== truthHash(nextTruth)) {
      throw new ArcError("ARC_COMMIT_UNAUTHORIZED", "Truth to persist does not match the confirmed proposal's ops");
    }
  } else {
    if (record.status !== "committed") throw new ArcError("ARC_REVERT_UNAUTHORIZED", `Proposal "${record.id}" is not committed`);
    if (current.revision !== record.baseRevision + 1) {
      throw new ArcError("ARC_REVERT_NOT_LATEST", "Only the latest committed proposal can be reverted; revert later ones first", { currentRevision: current.revision, expectedRevision: record.baseRevision + 1 });
    }
    const snapshot = await readJsonFile<{ truth: StoryTruth }>(arcPaths.snapshot(bookDir, record.id));
    if (!snapshot || truthHash(StoryTruthSchema.parse(snapshot.truth)) !== truthHash(nextTruth)) {
      throw new ArcError("ARC_REVERT_UNAUTHORIZED", "Revert target does not match the pre-commit snapshot");
    }
  }
  await writeJsonFile(arcPaths.truth(bookDir), StoryTruthSchema.parse(nextTruth));
}
