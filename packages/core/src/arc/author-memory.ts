import { z } from "zod";
import { ArcError, readJsonFile, writeJsonFile } from "./hash.js";
import { arcPaths } from "./paths.js";

/**
 * Author preference / style memory. Project-level, stored under
 * `<projectRoot>/arc-author/`, never inside a book's story truth.
 * Agents may only *suggest* preferences (status `candidate`); only
 * author-confirmed entries reach drafting context or the style audit.
 */

export const PreferenceSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(["banned_word", "max_sentence_chars", "tone", "note"]),
  value: z.string().min(1),
  status: z.enum(["candidate", "confirmed", "rejected"]),
  source: z.enum(["author", "agent"]),
  updatedAt: z.string(),
}).strict();
export type Preference = z.infer<typeof PreferenceSchema>;

const FileSchema = z.object({ schemaVersion: z.literal(1), preferences: z.array(PreferenceSchema) }).strict();

export interface StyleRules {
  readonly bannedWords: ReadonlyArray<string>;
  readonly maxSentenceChars?: number;
  readonly notes: ReadonlyArray<string>;
}

export class AuthorMemory {
  constructor(private readonly projectRoot: string, private readonly now: () => string = () => new Date().toISOString()) {}

  get path(): string {
    return arcPaths.authorPreferences(this.projectRoot);
  }

  async list(): Promise<Preference[]> {
    const raw = await readJsonFile<unknown>(this.path);
    return raw ? FileSchema.parse(raw).preferences : [];
  }

  private async save(preferences: Preference[]): Promise<void> {
    await writeJsonFile(this.path, { schemaVersion: 1, preferences });
  }

  /** Agents call this; the entry stays a candidate until the author confirms. */
  async suggest(input: { id: string; kind: Preference["kind"]; value: string }): Promise<Preference> {
    const all = await this.list();
    if (all.some((p) => p.id === input.id)) throw new ArcError("ARC_PREFERENCE_EXISTS", `Preference "${input.id}" exists`);
    const entry = PreferenceSchema.parse({ ...input, status: "candidate", source: "agent", updatedAt: this.now() });
    await this.save([...all, entry]);
    return entry;
  }

  /** The author states a preference directly: confirmed at once. */
  async set(input: { id: string; kind: Preference["kind"]; value: string }): Promise<Preference> {
    const all = (await this.list()).filter((p) => p.id !== input.id);
    const entry = PreferenceSchema.parse({ ...input, status: "confirmed", source: "author", updatedAt: this.now() });
    await this.save([...all, entry]);
    return entry;
  }

  async decide(id: string, decision: "confirmed" | "rejected"): Promise<Preference> {
    const all = await this.list();
    const target = all.find((p) => p.id === id);
    if (!target) throw new ArcError("ARC_PREFERENCE_MISSING", `No preference "${id}"`);
    const updated = { ...target, status: decision, updatedAt: this.now() };
    await this.save(all.map((p) => (p.id === id ? updated : p)));
    return updated;
  }

  /** Only confirmed preferences become style rules. */
  async styleRules(): Promise<StyleRules> {
    return styleRulesFrom(await this.list());
  }
}

export function styleRulesFrom(preferences: ReadonlyArray<Preference>): StyleRules {
  const confirmed = preferences.filter((p) => p.status === "confirmed");
  const max = confirmed.filter((p) => p.kind === "max_sentence_chars").map((p) => Number(p.value)).filter(Number.isFinite);
  return {
    bannedWords: confirmed.filter((p) => p.kind === "banned_word").map((p) => p.value),
    ...(max.length ? { maxSentenceChars: Math.min(...max) } : {}),
    notes: confirmed.filter((p) => p.kind === "tone" || p.kind === "note").map((p) => p.value),
  };
}
