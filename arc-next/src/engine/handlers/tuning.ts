import { need } from "./need.ts";
import type { Handlers, Services } from "./types.ts";

export const tuningHandlers = (s: Services): Handlers<"tuning"> => {
  const evals = () => need(s, "evals", "操作评测");
  const changed = <T>(value: T): T => { evals().emit({ topic: "evals" }); return value; };
  return {
    "tuning.list": () => evals().store.versions(),
    "tuning.decide": (i) => changed(evals().store.decide(i.id, i.decision, evals().scripted)),
    "tuning.rollback": (i) => changed(evals().store.rollback(i.id)),
  };
};
