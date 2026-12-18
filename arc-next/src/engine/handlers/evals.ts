import { need } from "./need.ts";
import type { Handlers, Services } from "./types.ts";

export const evalsHandlers = (s: Services): Handlers<"evals"> => {
  const evals = () => need(s, "evals", "操作评测");
  return {
    "evals.cases": () => evals().cases,
    "evals.list": () => evals().store.runs(),
    "evals.get": (i) => evals().store.detail(i.id),
    "evals.run": (i) => evals().runner.cases(i),
    "evals.replay": (i) => evals().runner.replay(i),
    "evals.improve": (i) => evals().runner.improve(i.baselineRunId),
    "evals.stop": () => evals().runner.stop(),
  };
};
