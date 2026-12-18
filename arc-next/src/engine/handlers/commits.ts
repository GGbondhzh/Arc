import type { Handlers, Services } from "./types.ts";

export const commitsHandlers = ({ store, reads }: Services): Handlers<"commits"> => ({
  "commits.list": (i) => reads.commits(i.bookId),
  "commits.undo": (i) => store.undo(i.bookId, i.revision),
});
