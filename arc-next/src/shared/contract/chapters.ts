import { z } from "zod";
import { bodies, SourceKind } from "../domain.ts";
import { method } from "./define.ts";
import { bookId } from "./ids.ts";

export const ChapterRevision = z.strictObject({ number: z.int(), rev: z.int(), origin: z.enum(["proposal", "author", "undo"]), title: z.string(), text: z.string().nullable(), createdAt: z.string() });

export const chaptersMethods = {
  "chapters.list": method("read", z.strictObject({ bookId }), z.array(ChapterRevision.omit({ text: true }).extend({ chars: z.int() })), { refreshOn: ["chapters"] }),
  "chapters.get": method("read", z.strictObject({ bookId, number: z.int().min(1) }), z.strictObject({ current: ChapterRevision, history: z.array(ChapterRevision.omit({ text: true })) }), { refreshOn: ["chapters"] }),
  "chapters.edit": method("reversible", z.strictObject({ bookId, number: z.int().min(1), baseRev: z.int().min(1), title: z.string().trim().min(1).max(120), text: z.string().min(1).max(200_000) }), ChapterRevision),
  "chapters.affected": method("read", z.strictObject({ bookId }), z.array(z.strictObject({ number: z.int(), title: z.string(), sources: z.array(z.strictObject({ source: SourceKind, id: z.string(), label: z.string(), usedVersion: z.int(), currentVersion: z.int() })) })), { refreshOn: ["chapters", "facts", "references"] }),
  "chapters.next": method("read", z.strictObject({ bookId }), z.strictObject({
    chapter: z.int(),
    volume: z.strictObject({ number: z.int(), title: z.string(), fromChapter: z.int(), toChapter: z.int(), goal: z.string() }).nullable(),
    outline: bodies.outline.nullable(), outlined: z.int(), remaining: z.int(),
  }), { refreshOn: ["chapters", "facts"] }),
} as const;
