import type { Handlers, Services } from "./types.ts";

export const preferencesHandlers = ({ store, reads }: Services): Handlers<"preferences"> => ({
  "preferences.list": () => reads.preferences(),
  "preferences.add": (i) => store.addPreference(i.rule),
  "preferences.decide": (i) => store.decidePreference(i.id, i.decision),
});
