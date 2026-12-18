import { need } from "./need.ts";
import type { Handlers, Services } from "./types.ts";

export const jobsHandlers = (s: Services): Handlers<"jobs"> => {
  const jobs = () => need(s, "jobs", "操作写作任务");
  return {
    "jobs.list": (i) => s.reads.jobs(i.bookId),
    "jobs.get": (i) => s.reads.jobDetail(i.jobId),
    "jobs.start": (i) => jobs().runner.start(i.bookId, i.spec),
    "jobs.resume": (i) => jobs().runner.resume(i.jobId, i.acknowledgeUnknown ?? false),
    "jobs.stop": (i) => jobs().runner.stop(i.jobId),
    "jobs.discard": (i) => { jobs().store.discard(i.jobId); return jobs().store.view(i.jobId); },
  };
};
