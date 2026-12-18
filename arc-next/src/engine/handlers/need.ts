import { ArcError } from "../errors.ts";
import type { Services } from "./types.ts";

export const need = <K extends "jobs" | "evals" | "keys" | "market" | "works">(s: Services, key: K, what: string): NonNullable<Services[K]> => {
  const service = s[key];
  if (!service) throw new ArcError("FORBIDDEN", `这里不能${what}`);
  return service;
};
