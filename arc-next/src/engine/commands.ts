import { invalidInput, requests, type EngineMethod, type Method, type Reply } from "../shared/ipc.ts";
import { ArcError } from "./errors.ts";
import { buildHandlers, type Caller, type Services } from "./handlers/index.ts";
import type { Store } from "./store.ts";

export type { Caller } from "./handlers/index.ts";
export type Command = <M extends Method>(method: M, input: unknown) => Reply<M>;
const STEP_MAY_DRAFT: ReadonlySet<Method> = new Set(["proposals.create"]);

export function authorize(caller: Caller, method: Method): void {
  if (caller === "author") return;
  const { level } = requests[method];
  if (level !== "read" && !STEP_MAY_DRAFT.has(method)) throw new ArcError("FORBIDDEN", `写作步骤不能执行 ${method}，这需要作者操作`);
}

export interface CommandOptions extends Omit<Services, "store" | "reads"> {
  reads?: Services["reads"];
  blockWrites?: () => string | null;
}

export function createCommands(store: Store, options: CommandOptions): Command {
  const { blockWrites, ...rest } = options;
  const handlers = buildHandlers({ ...rest, store, reads: options.reads ?? store });
  return <M extends Method>(method: M, input: unknown): Reply<M> => {
    authorize(options.caller, method);
    const spec = requests[method];
    const parsed = spec.input.safeParse(input);
    if (!parsed.success) throw new ArcError("INVALID", "输入不合格", invalidInput(parsed.error.issues));
    if (spec.host === "main") throw new ArcError("FORBIDDEN", "API key 由主进程保管，引擎不处理");
    const blocked = spec.level === "read" ? null : blockWrites?.();
    if (blocked) throw new Error(blocked);
    const output = (handlers[method as EngineMethod] as (i: unknown) => unknown)(parsed.data);
    return (spec.async ? Promise.resolve(output).then((value) => spec.output.parse(value)) : spec.output.parse(output)) as Reply<M>;
  };
}
