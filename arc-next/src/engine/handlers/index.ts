import { booksHandlers } from "./books.ts";
import { chaptersHandlers } from "./chapters.ts";
import { commitsHandlers } from "./commits.ts";
import { engineHandlers } from "./engine.ts";
import { evalsHandlers } from "./evals.ts";
import { factsHandlers } from "./facts.ts";
import { jobsHandlers } from "./jobs.ts";
import { judgeHandlers } from "./judge.ts";
import { keysHandlers } from "./keys.ts";
import { marketHandlers } from "./market.ts";
import { worksHandlers } from "./works.ts";
import { preferencesHandlers } from "./preferences.ts";
import { proposalsHandlers } from "./proposals.ts";
import { referencesHandlers } from "./references.ts";
import { settingsHandlers } from "./settings.ts";
import { tuningHandlers } from "./tuning.ts";
import type { AllHandlers, Services } from "./types.ts";

export const buildHandlers = (s: Services): AllHandlers => ({
  ...engineHandlers(s),
  ...booksHandlers(s),
  ...factsHandlers(s),
  ...proposalsHandlers(s),
  ...commitsHandlers(s),
  ...chaptersHandlers(s),
  ...jobsHandlers(s),
  ...referencesHandlers(s),
  ...settingsHandlers(s),
  ...keysHandlers(s),
  ...preferencesHandlers(s),
  ...evalsHandlers(s),
  ...tuningHandlers(s),
  ...judgeHandlers(s),
  ...marketHandlers(s),
  ...worksHandlers(s),
});

export type { AllHandlers, Caller, Handler, Handlers, Services } from "./types.ts";
