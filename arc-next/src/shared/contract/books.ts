import { z } from "zod";
import { method } from "./define.ts";
import { empty } from "./ids.ts";

export const Book = z.strictObject({ id: z.string(), title: z.string(), createdAt: z.string(), revision: z.int(), chapters: z.int(), openProposals: z.int() });

export const booksMethods = {
  "books.list": method("read", empty, z.array(Book), { refreshOn: ["books"] }),
  "books.create": method("reversible", z.strictObject({ title: z.string().trim().min(1).max(120) }), Book),
} as const;
