import { z } from "zod";
import { Issue, JobSpec, JobStatus, ProposalStatus, Review, StepName, StepStatus } from "../domain.ts";
import { method } from "./define.ts";
import { bookId } from "./ids.ts";

export const Job = z.strictObject({
  id: z.string(), bookId: z.string(), kind: z.enum(["foundation", "volume", "chapter"]), chapter: z.int().nullable(), spec: JobSpec, status: JobStatus,
  step: StepName.nullable(),
  error: z.strictObject({ code: z.string(), message: z.string() }).nullable(),
  outcomeUnknown: z.boolean(),
  proposalId: z.string().nullable(), proposalStatus: ProposalStatus.nullable(),
  tokens: z.int(),
  apiCny: z.number(),
  createdAt: z.string(), updatedAt: z.string(),
});

const ModelCallRecord = z.strictObject({
  id: z.int(), step: StepName, backend: z.string(), model: z.string().nullable(), effort: z.string().nullable(), status: z.enum(["sent", "ok", "refused", "failed", "unknown"]),
  skillHash: z.string(), contextHash: z.string(), tuning: z.int().nullable(),
  estimate: z.int(), charged: z.int(), input: z.int().nullable(), output: z.int().nullable(), cacheRead: z.int().nullable(), cacheWrite: z.int().nullable(),
  thinking: z.int().nullable(),
  costCny: z.number().nullable(),
  durationMs: z.int().nullable(), error: z.string().nullable(), startedAt: z.string(),
});

export const jobsMethods = {
  "jobs.list": method("read", z.strictObject({ bookId }), z.array(Job), { refreshOn: ["jobs"] }),
  "jobs.get": method("read", z.strictObject({ jobId: z.string() }), z.strictObject({
    job: Job,
    steps: z.array(z.strictObject({ id: z.int(), name: StepName, round: z.int(), status: StepStatus, error: z.string().nullable(), startedAt: z.string(), endedAt: z.string().nullable() })),
    calls: z.array(ModelCallRecord),
    plan: z.unknown().nullable(),
    context: z.strictObject({ tokens: z.int(), budget: z.int(), included: z.array(z.strictObject({ label: z.string(), protected: z.boolean() })), omitted: z.array(z.string()), archived: z.int(), gaps: z.array(z.string()) }).nullable(),
    draft: z.strictObject({ title: z.string(), text: z.string() }).nullable(),
    issues: z.array(Issue), reviews: z.array(Review),
  }), { refreshOn: ["jobs"] }),
  "jobs.start": method("external", z.strictObject({ bookId, spec: JobSpec }), Job),
  "jobs.resume": method("external", z.strictObject({ jobId: z.string(), acknowledgeUnknown: z.boolean().optional() }), Job),
  "jobs.stop": method("reversible", z.strictObject({ jobId: z.string() }), Job),
  "jobs.discard": method("reversible", z.strictObject({ jobId: z.string() }), Job),
} as const;
