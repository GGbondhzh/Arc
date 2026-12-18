import type { Handlers, Services } from "./types.ts";

export const proposalsHandlers = ({ store, reads, caller }: Services): Handlers<"proposals"> => ({
  "proposals.list": (i) => reads.proposals(i.bookId),
  "proposals.get": (i) => reads.proposalDetail(i.proposalId),
  "proposals.create": (i) => store.createProposal(i.bookId, i.content, caller === "author" ? "author" : "model"),
  "proposals.refresh": (i) => store.refresh(i.proposalId),
  "proposals.reject": (i) => store.reject(i.proposalId, i.reason),
  "proposals.confirm": (i) => store.confirm(i.proposalId, i.contentHash, i),
});
