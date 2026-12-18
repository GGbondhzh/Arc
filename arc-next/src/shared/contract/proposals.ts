import { z } from "zod";
import { Citation, Id, Issue, ProposalContent, ProposalStatus, Review } from "../domain.ts";
import { method } from "./define.ts";
import { Kinds } from "./facts.ts";
import { bookId, proposalId } from "./ids.ts";

export const ProposalSummary = z.strictObject({
  id: z.string(), bookId: z.string(), kind: z.enum(["change", "undo"]), source: z.enum(["author", "model"]), status: ProposalStatus,
  title: z.string(), baseRevision: z.int(), changes: z.int(), chapter: z.int().nullable(), createdAt: z.string(), decidedAt: z.string().nullable(), reason: z.string().nullable(),
});

export const proposalsMethods = {
  "proposals.list": method("read", z.strictObject({ bookId }), z.array(ProposalSummary), { refreshOn: ["proposals"] }),
  "proposals.get": method("read", z.strictObject({ proposalId }), z.strictObject({
    summary: ProposalSummary, contentHash: z.string(), content: ProposalContent,
    diff: z.array(z.strictObject({ kind: Kinds, id: Id, before: z.unknown().nullable(), after: z.unknown().nullable(), quote: z.string().nullable() })),
    chapterBefore: z.string().nullable(),
    evidence: z.strictObject({
      jobId: z.string(), citations: z.array(Citation.extend({ stale: z.boolean() })), issues: z.array(Issue), reviews: z.array(Review),
      gaps: z.array(z.string()),
    }).nullable(),
  }), { refreshOn: ["proposals"] }),
  "proposals.create": method("reversible", z.strictObject({ bookId, content: ProposalContent }), ProposalSummary),
  "proposals.refresh": method("reversible", z.strictObject({ proposalId }), ProposalSummary),
  "proposals.reject": method("reversible", z.strictObject({ proposalId, reason: z.string().max(500) }), ProposalSummary),
  "proposals.confirm": method("critical", z.strictObject({ proposalId, contentHash: z.string().length(64), acknowledgeStale: z.boolean().optional(), overrideReason: z.string().trim().min(1).max(500).optional() }), z.strictObject({ revision: z.int(), repeated: z.boolean() })),
} as const;
