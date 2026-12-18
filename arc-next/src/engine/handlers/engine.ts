import type { Handlers, Services } from "./types.ts";

export const engineHandlers = (s: Services): Handlers<"engine"> => ({
  "engine.status": () => s.status(),
});
