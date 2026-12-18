import { z } from "zod";

export const bookId = z.string().min(1).max(64);
export const proposalId = z.string().min(1).max(64);
export const empty = z.strictObject({});
