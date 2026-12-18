import { z } from "zod";
import { method } from "./define.ts";
import { bookId } from "./ids.ts";
import { ProposalSummary } from "./proposals.ts";

export const WorkCardKey = z.enum(["style", "structure", "world"]);
export type WorkCardKey = z.infer<typeof WorkCardKey>;
export const WorkStats = z.strictObject({
  chars: z.int(), chapters: z.int(), avgChapterChars: z.int().nullable(), avgParagraphChars: z.int(), avgSentenceChars: z.int(),
  shortSentenceShare: z.number(), dialogueShare: z.number(), sampledChars: z.int(),
});
export type WorkStats = z.infer<typeof WorkStats>;
export const WorkCards = z.strictObject({ style: z.string(), structure: z.string(), world: z.string() });
export type WorkCards = z.infer<typeof WorkCards>;
export const WorkEvidence = z.strictObject({ card: WorkCardKey, quote: z.string(), point: z.string() });
export const WorkCheck = z.strictObject({ code: z.string(), message: z.string(), card: WorkCardKey.nullable() });
export type WorkCheck = z.infer<typeof WorkCheck>;

export const WorkProfileSummary = z.strictObject({
  id: z.string(), createdAt: z.string(), title: z.string(), chars: z.int(), backend: z.string(), tokens: z.int(), costCny: z.number(), warnings: z.int(),
});
export const WorkProfile = WorkProfileSummary.extend({
  stats: WorkStats, cards: WorkCards, evidence: z.array(WorkEvidence), gaps: z.array(z.string()), checks: z.array(WorkCheck), contentHash: z.string(),
  applied: z.array(z.strictObject({ bookId: z.string(), proposalId: z.string(), at: z.string() })),
});
export type WorkProfile = z.infer<typeof WorkProfile>;

const profileId = z.string().min(1).max(80);
const cardText = z.string().trim().max(2000);

export const worksMethods = {
  "works.list": method("read", z.strictObject({}), z.array(WorkProfileSummary), { refreshOn: ["works"] }),
  "works.get": method("read", z.strictObject({ id: profileId }), WorkProfile, { refreshOn: ["works", "proposals"] }),
  "works.extract": method("external", z.strictObject({ title: z.string().trim().min(1).max(120), text: z.string().trim().min(500).max(400_000) }), WorkProfile, { async: true }),
  "works.apply": method("reversible", z.strictObject({ id: profileId, bookId, cards: z.strictObject({ style: cardText, structure: cardText, world: cardText }) }), ProposalSummary),
} as const;
