import type { ProposalContent } from "../shared/domain.ts";
import { requests, type Input, type Method, type Output } from "../shared/ipc.ts";
import { ArcError } from "./errors.ts";
import type { Queries } from "./queries.ts";
import type { Store } from "./store.ts";

/**
 * Who may do what. The contract in shared/ipc.ts gives every method a level:
 *   read        anyone
 *   reversible  the author; a model step only through proposals.create
 *   critical    the author, through the window, and nobody else
 * The fourth CRM level, external actions (model calls, exports), is run by the host under the quota ledger.
 */
export type Caller = "author" | "step";
const STEP_MAY_DRAFT: ReadonlySet<Method> = new Set(["proposals.create"]);

export function authorize(caller: Caller, method: Method): void {
  if (caller === "author") return;
  const { level } = requests[method];
  if (level !== "read" && !STEP_MAY_DRAFT.has(method)) throw new ArcError("FORBIDDEN", `写作步骤不能执行 ${method}，这需要作者操作`);
}

type Handlers = { [M in Method]: (input: Input<M>) => Output<M> };

export function createCommands(store: Store, options: { caller: Caller; reads?: Queries; status: () => Output<"engine.status"> }) {
  const reads = options.reads ?? store;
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
    "proposals.confirm": (i) => store.confirm(i.proposalId, i.contentHash),
    "commits.list": (i) => reads.commits(i.bookId),
    "commits.undo": (i) => store.undo(i.bookId, i.revision),
    "chapters.list": (i) => reads.chapters(i.bookId),
    "chapters.get": (i) => reads.chapter(i.bookId, i.number),
    "chapters.edit": (i) => store.editChapter(i.bookId, i.number, i.baseRev, i.title.trim(), i.text),
    "preferences.list": () => reads.preferences(),
    "preferences.add": (i) => store.addPreference(i.rule),
    "preferences.decide": (i) => store.decidePreference(i.id, i.decision),
  };
  return <M extends Method>(method: M, input: unknown): Output<M> => {
    authorize(options.caller, method);
    const parsed = requests[method].input.safeParse(input);
    if (!parsed.success) throw new ArcError("INVALID", "输入不合格", { problems: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) });
    const output = (handlers[method] as (i: unknown) => unknown)(parsed.data);
    return requests[method].output.parse(output) as Output<M>;
  };
}
