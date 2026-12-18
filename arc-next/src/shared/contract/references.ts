import { z } from "zod";
import { method } from "./define.ts";
import { bookId } from "./ids.ts";

export const Reference = z.strictObject({ id: z.string(), bookId: z.string().nullable(), title: z.string(), version: z.int(), chars: z.int(), updatedAt: z.string() });

export const referencesMethods = {
  "references.list": method("read", z.strictObject({ bookId }), z.array(Reference), { refreshOn: ["references"] }),
  "references.get": method("read", z.strictObject({ id: z.string() }), Reference.extend({ text: z.string() }), { refreshOn: ["references"] }),
  "references.save": method("reversible", z.strictObject({ id: z.string().optional(), bookId: bookId.nullable(), title: z.string().trim().min(1).max(120), text: z.string().trim().min(1).max(200_000) }), Reference),
  "references.remove": method("reversible", z.strictObject({ id: z.string() }), z.strictObject({ removed: z.literal(true) })),
} as const;
