import type { Handlers, Services } from "./types.ts";

export const booksHandlers = ({ store, reads }: Services): Handlers<"books"> => ({
  "books.list": () => reads.books(),
  "books.create": (i) => store.createBook(i.title.trim()),
});
