import { need } from "./need.ts";
import type { Handlers, Services } from "./types.ts";

export const judgeHandlers = (s: Services): Handlers<"judge"> => {
  const evals = () => need(s, "evals", "操作评测");
  const changed = <T>(value: T): T => { evals().emit({ topic: "evals" }); return value; };
  return {
    "judge.samples": () => evals().store.judge(),
    "judge.text": (i) => ({ text: evals().store.sampleText(i.id) }),
    "judge.add": (i) => changed(evals().store.addSample(i)),
    "judge.seed": () => changed(evals().store.seedCalibration()),
    "judge.label": (i) => changed(evals().store.label(i.id, i.score)),
    "judge.run": (i) => evals().runner.judge(i.choice),
  };
};
