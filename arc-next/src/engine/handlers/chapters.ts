import { nextChapter } from "../context/volumes.ts";
import type { Handlers, Services } from "./types.ts";

export const chaptersHandlers = ({ store, reads }: Services): Handlers<"chapters"> => ({
  "chapters.list": (i) => reads.chapters(i.bookId),
  "chapters.get": (i) => reads.chapter(i.bookId, i.number),
  "chapters.edit": (i) => store.editChapter(i.bookId, i.number, i.baseRev, i.title.trim(), i.text),
  "chapters.affected": (i) => reads.affectedChapters(i.bookId),
  "chapters.next": (i) => { reads.requireBook(i.bookId); return nextChapter(reads, i.bookId); },
});
