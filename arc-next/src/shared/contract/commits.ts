import { z } from "zod";
import { ProposalStatus } from "../domain.ts";
import { method } from "./define.ts";
import { bookId } from "./ids.ts";

export const Commit = z.strictObject({
  revision: z.int(), proposalId: z.string(), kind: z.enum(["change", "undo"]), title: z.string(), createdAt: z.string(), status: ProposalStatus,
  undoable: z.boolean(),
});

export const commitsMethods = {
  "commits.list": method("read", z.strictObject({ bookId }), z.array(Commit), { refreshOn: ["proposals"] }),
  "commits.undo": method("critical", z.strictObject({ bookId, revision: z.int().min(1) }), z.strictObject({ revision: z.int(), repeated: z.boolean() })),
} as const;
