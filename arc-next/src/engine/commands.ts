import type { ProposalContent } from "../shared/domain.ts";
import { requests, type ChangeEvent, type Input, type Method, type Output } from "../shared/ipc.ts";
import { ArcError } from "./errors.ts";
import type { EvalRunner } from "./eval/runner.ts";
import type { EvalStore } from "./eval/store.ts";
import type { JobRunner } from "./jobs/runner.ts";
import type { JobStore } from "./jobs/store.ts";
import { referenceOut, type Queries } from "./queries.ts";
import type { Store } from "./store.ts";

/**
 * Who may do what. The contract in shared/ipc.ts gives every method a level:
 *   read        anyone
 *   reversible  the author; a model step only through proposals.create
 *   external    spends model quota: started by the author, sent by the host within budget, recorded per call
 *   critical    the author, through the window, and nobody else
 */
export type Caller = "author" | "step";
const STEP_MAY_DRAFT: ReadonlySet<Method> = new Set(["proposals.create"]);

export function authorize(caller: Caller, method: Method): void {
  if (caller === "author") return;
  const { level } = requests[method];
  if (level !== "read" && !STEP_MAY_DRAFT.has(method)) throw new ArcError("FORBIDDEN", `写作步骤不能执行 ${method}，这需要作者操作`);
}

/** keys.* never get here: the main process answers them, so a key cannot pass through the part that writes the database. */
type EngineMethod = Exclude<Method, `keys.${string}`>;
type Handlers = { [M in EngineMethod]: (input: Input<M>) => Output<M> };

export function createCommands(store: Store, options: { caller: Caller; reads?: Queries; jobs?: { store: JobStore; runner: JobRunner }; evals?: { store: EvalStore; runner: EvalRunner; scripted: boolean; cases: Output<"evals.cases">; emit: (event: ChangeEvent) => void }; status: () => Output<"engine.status"> }) {
  const reads = options.reads ?? store;
  const jobs = () => { if (!options.jobs) throw new ArcError("FORBIDDEN", "这里不能操作写作任务"); return options.jobs; };
  const evals = () => { if (!options.evals) throw new ArcError("FORBIDDEN", "这里不能操作评测"); return options.evals; };
  const changed = <T>(value: T): T => { evals().emit({ topic: "evals" }); return value; };
  const handlers: Handlers = {
    "engine.status": options.status,
    "books.list": () => reads.books(),
    "books.create": (i) => store.createBook(i.title.trim()),
    "facts.list": (i) => reads.facts(i.bookId, i.revision),
    "facts.history": (i) => reads.factHistory(i.bookId, i.kind, i.id),
    "proposals.list": (i) => reads.proposals(i.bookId),
    "proposals.get": (i) => reads.proposalDetail(i.proposalId),
    "proposals.create": (i) => store.createProposal(i.bookId, i.content as ProposalContent, options.caller === "author" ? "author" : "model"),
    "proposals.refresh": (i) => store.refresh(i.proposalId),
    "proposals.reject": (i) => store.reject(i.proposalId, i.reason),
    "proposals.confirm": (i) => store.confirm(i.proposalId, i.contentHash, i),
    "commits.list": (i) => reads.commits(i.bookId),
    "commits.undo": (i) => store.undo(i.bookId, i.revision),
    "chapters.list": (i) => reads.chapters(i.bookId),
    "chapters.get": (i) => reads.chapter(i.bookId, i.number),
    "chapters.edit": (i) => store.editChapter(i.bookId, i.number, i.baseRev, i.title.trim(), i.text),
    "chapters.affected": (i) => reads.affectedChapters(i.bookId),
    "jobs.list": (i) => reads.jobs(i.bookId),
    "jobs.get": (i) => reads.jobDetail(i.jobId),
    "jobs.start": (i) => jobs().runner.start(i.bookId, i.spec),
    "jobs.resume": (i) => jobs().runner.resume(i.jobId, i.acknowledgeUnknown ?? false),
    "jobs.stop": (i) => jobs().runner.stop(i.jobId),
    "jobs.discard": (i) => { jobs().store.discard(i.jobId); return jobs().store.view(i.jobId); },
    "references.list": (i) => reads.references(i.bookId).map(referenceOut),
    "references.get": (i) => { const r = reads.reference(i.id); return { ...referenceOut(r), text: r.text }; },
    "references.save": (i) => store.saveReference(i),
    "references.remove": (i) => { store.removeReference(i.id); return { removed: true }; },
    "settings.get": () => reads.settings(),
    "settings.set": (i) => store.saveSettings(i),
    "preferences.list": () => reads.preferences(),
    "preferences.add": (i) => store.addPreference(i.rule),
    "preferences.decide": (i) => store.decidePreference(i.id, i.decision),
    "evals.cases": () => evals().cases,
    "evals.list": () => evals().store.runs(),
    "evals.get": (i) => evals().store.detail(i.id),
    "evals.run": (i) => evals().runner.cases(i),
    "evals.replay": (i) => evals().runner.replay(i),
    "evals.improve": (i) => evals().runner.improve(i.baselineRunId),
    "evals.stop": () => evals().runner.stop(),
    "tuning.list": () => evals().store.versions(),
    "tuning.decide": (i) => changed(evals().store.decide(i.id, i.decision, evals().scripted)),
    "tuning.rollback": (i) => changed(evals().store.rollback(i.id)),
    "judge.samples": () => evals().store.judge(),
    "judge.text": (i) => ({ text: evals().store.sampleText(i.id) }),
    "judge.add": (i) => changed(evals().store.addSample(i)),
    "judge.label": (i) => changed(evals().store.label(i.id, i.score)),
    "judge.run": (i) => evals().runner.judge(i.choice),
  };
  return <M extends Method>(method: M, input: unknown): Output<M> => {
    authorize(options.caller, method);
    const parsed = requests[method].input.safeParse(input);
    if (!parsed.success) throw new ArcError("INVALID", "输入不合格", { problems: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) });
    if (method === "keys.status" || method === "keys.set" || method === "keys.remove" || method === "keys.test") throw new ArcError("FORBIDDEN", "API key 由主进程保管，引擎不处理");
    const output = (handlers[method as EngineMethod] as (i: unknown) => unknown)(parsed.data);
    return requests[method].output.parse(output) as Output<M>;
  };
}
