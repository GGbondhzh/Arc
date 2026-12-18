import type { Handlers, Services } from "./types.ts";

export const settingsHandlers = ({ store, reads }: Services): Handlers<"settings"> => ({
  "settings.get": () => reads.settings(),
  "settings.set": (i) => store.saveSettings(i),
});
