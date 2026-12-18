import type { Handlers, Services } from "./types.ts";

export const factsHandlers = ({ reads }: Services): Handlers<"facts"> => ({
  "facts.list": (i) => reads.facts(i.bookId, i.revision),
  "facts.history": (i) => reads.factHistory(i.bookId, i.kind, i.id),
});
