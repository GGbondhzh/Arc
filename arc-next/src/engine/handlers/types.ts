import type { z } from "zod";
import type { Area, ChangeEvent, EngineMethod, KeyTestResult, MethodsOf, Output, Reply, Requests } from "../../shared/ipc.ts";
import type { ApiProvider } from "../../shared/domain.ts";
import type { EvalRunner } from "../eval/runner.ts";
import type { EvalStore } from "../eval/store.ts";
import type { JobRunner } from "../jobs/runner.ts";
import type { JobStore } from "../jobs/store.ts";
import type { MarketService } from "../market/service.ts";
import type { WorkService } from "../works/service.ts";
import type { Queries } from "../queries.ts";
import type { Store } from "../store.ts";

export type Caller = "author" | "step";
export type Reads = Queries;

export interface Services {
  caller: Caller;
  store: Store;
  reads: Reads;
  status: () => Output<"engine.status">;
  jobs?: { store: JobStore; runner: JobRunner };
  evals?: { store: EvalStore; runner: EvalRunner; scripted: boolean; cases: Output<"evals.cases">; emit: (event: ChangeEvent) => void };
  keys?: { test: (provider: ApiProvider) => Promise<KeyTestResult> };
  market?: MarketService;
  works?: WorkService;
}

export type Parsed<M extends EngineMethod> = z.output<Requests[M]["input"]>;
export type Handler<M extends EngineMethod> = (input: Parsed<M>) => Reply<M>;
export type Handlers<A extends Area> = { [M in Extract<MethodsOf<A>, EngineMethod>]: Handler<M> };
export type AllHandlers = { [M in EngineMethod]: Handler<M> };
