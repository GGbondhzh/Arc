import { z } from "zod";
import { bodies, Id, KINDS, type Kind } from "../domain.ts";
import { method } from "./define.ts";
import { bookId } from "./ids.ts";

export const Kinds = z.enum(KINDS as [Kind, ...Kind[]]);
const entity = <K extends Kind>(kind: K) => z.strictObject({ kind: z.literal(kind), id: Id, version: z.int(), revision: z.int(), body: bodies[kind] });
export const Entity = z.discriminatedUnion("kind", [
  entity("character"), entity("setting"), entity("secret"), entity("knowledge"), entity("item"),
  entity("hook"), entity("event"), entity("fact"), entity("summary"), entity("outline"),
]);
export type Entity = z.infer<typeof Entity>;

export const factsMethods = {
  "facts.list": method("read", z.strictObject({ bookId, revision: z.int().min(0).optional() }), z.strictObject({ revision: z.int(), entities: z.array(Entity) }), { refreshOn: ["facts"] }),
  "facts.history": method("read", z.strictObject({ bookId, kind: Kinds, id: Id }), z.array(z.strictObject({ version: z.int(), revision: z.int(), body: z.unknown().nullable(), createdAt: z.string() })), { refreshOn: ["facts"] }),
} as const;
