import type { ApiProvider } from "../shared/domain.ts";
import type { EngineMessage, EngineRequest, KeyMessage } from "../shared/ipc.ts";
import { createEngine } from "./app.ts";

const [dataDir, skillsDir] = process.argv.slice(2);
if (!dataDir || !skillsDir) throw new Error("engine needs <dataDir> <skillsDir>");
const send = (message: EngineMessage) => process.parentPort.postMessage(message);

const waiting = new Map<number, { resolve: (key: string | null) => void; reject: (error: Error) => void }>();
let nextKey = 1;
const askKey = (provider: ApiProvider, signal?: AbortSignal) => new Promise<string | null>((resolve, reject) => {
  const id = nextKey++;
  const done = () => { waiting.delete(id); signal?.removeEventListener("abort", stop); };
  const stop = () => { done(); reject(new Error("已取消")); };
  waiting.set(id, { resolve: (key) => { done(); resolve(key); }, reject: (error) => { done(); reject(error); } });
  signal?.addEventListener("abort", stop, { once: true });
  send({ keyRequest: id, provider });
});

const scripted = process.env.ARC_NEXT_SCRIPTED;
const engine = createEngine({
  dataDir, skillsDir, key: askKey, emit: (event) => send({ event }),
  scriptedDelayMs: scripted === undefined ? null : Number(scripted) || 0,
});

process.parentPort.on("message", ({ data }: { data: EngineRequest | KeyMessage | { shutdown: true } }) => {
  if ("keys" in data) { engine.setKeys(data.keys); return; }
  if ("keyReply" in data) { const w = waiting.get(data.keyReply); if (data.error) w?.reject(new Error(data.error)); else w?.resolve(data.key); return; }
  if ("shutdown" in data) { engine.shutdown(); process.exit(0); }
  void engine.dispatch(data.method, data.input).then((result) => send({ id: data.id, ...result }));
});
send({ ready: true });
