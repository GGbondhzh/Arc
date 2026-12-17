import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { createCommands } from "../src/engine/commands.ts";
import { openWriter } from "../src/engine/db/open.ts";
import { SCHEMA, SCHEMA_V3, SCHEMA_V4 } from "../src/engine/db/schema.ts";
import { JobRunner } from "../src/engine/jobs/runner.ts";
import { ApiLedger } from "../src/engine/models/api-ledger.ts";
import { createApiBackend, testApiConnection, type ApiOptions } from "../src/engine/models/api.ts";
import { ModelError, redact } from "../src/engine/models/errors.ts";
import { isPeak, MICRO, priceMicro } from "../src/engine/models/pricing.ts";
import { createScripted, scriptedAnswer } from "../src/engine/models/scripted.ts";
import { submitJson } from "../src/engine/models/submit.ts";
import { Store } from "../src/engine/store.ts";
import { KeyStore, type Vault } from "../src/main/keys.ts";
import { DEFAULT_SETTINGS, type BackendName, type Settings } from "../src/shared/domain.ts";
import { requests } from "../src/shared/ipc.ts";
import { CHAPTER, engine, founded, skills } from "./support/jobs.ts";

const FAKE = "fake-key-for-tests-0123456789", GEMINI_FAKE = `AIza${"x".repeat(35)}`;
// Wednesday 2026-12-16 in Beijing: 10:00 is peak, 20:00 is not.
const PEAK = new Date("2026-12-16T02:00:00Z"), OFF = new Date("2026-12-16T12:00:00Z");
let dir: string, ledger: ApiLedger;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "arc-next-api-")); ledger = new ApiLedger(join(dir, "api.db")); ledger.dayLimitMicro = 20 * MICRO; });
afterEach(() => { ledger.close(); rmSync(dir, { recursive: true, force: true }); });

const request = { purpose: "plan", system: "系统", prompt: "提示", maxOutputTokens: 1000 };
type Sent = { url: string; headers: Record<string, string>; body: any; redirect: string | undefined };
const http = (status: number, body: unknown, seen: Sent[] = []) => (async (url: string, init: RequestInit) => {
  seen.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(init.body as string), redirect: init.redirect });
  return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
}) as typeof fetch;
const ds = (content: string, finish = "stop") => ({ id: "x", model: "deepseek-flash", choices: [{ index: 0, finish_reason: finish, message: { role: "assistant", content, reasoning_content: "想" } }],
  usage: { prompt_tokens: 1000, completion_tokens: 500, total_tokens: 1500, prompt_cache_hit_tokens: 400, prompt_cache_miss_tokens: 600, completion_tokens_details: { reasoning_tokens: 200 } } });
const gm = (text: string, finishReason = "STOP") => ({ modelVersion: "gemini-3.8-flash", candidates: [{ finishReason, content: { role: "model", parts: [{ text: "想", thought: true }, { text }] } }],
  usageMetadata: { promptTokenCount: 900, cachedContentTokenCount: 100, candidatesTokenCount: 50, thoughtsTokenCount: 70, totalTokenCount: 1020 } });
const backend = (o: Partial<ApiOptions> = {}) => createApiBackend({ model: "deepseek-flash", effort: "high", ledger, cnyPerUsd: 7.2, key: async () => FAKE, now: () => OFF, fetch: http(200, ds("好")), ...o });
const failure = (p: Promise<unknown>) => p.then(() => { throw new Error("should have failed"); }, (e: unknown) => e as ModelError);

describe("pricing", () => {
  it.each([["2026-12-16T00:59:59Z", false], ["2026-12-16T01:00:00Z", true], ["2026-12-16T03:59:59Z", true], ["2026-12-16T04:00:00Z", false], ["2026-12-16T06:00:00Z", true], ["2026-12-16T09:59:59Z", true], ["2026-12-16T10:00:00Z", false],
    ["2026-12-19T02:00:00Z", false], ["2026-12-20T16:30:00Z", false], ["2026-12-21T01:00:00Z", true]])("%s peak: %s", (at, peak) => { expect(isPeak(new Date(at))).toBe(peak); });

  it("multiplies out to the published prices", () => {
    const million = { input: 1e6, cacheRead: 1e6, cacheWrite: 0, output: 1e6 };
    const usd = (m: BackendName, peak: boolean) => priceMicro(m, million, peak, 1) / MICRO;
    expect([usd("deepseek-flash", true), usd("deepseek-flash", false), usd("deepseek-v4-pro", true), usd("deepseek-v4-pro", false), usd("gemini-3.8-flash", true)]).toEqual([1.506, 0.753, 5.324, 2.662, 0]);
    expect(priceMicro("deepseek-flash", { input: 600, cacheRead: 400, cacheWrite: 0, output: 500 }, false, 7.2)).toBe(Math.ceil((600 * 0.15 + 400 * 0.003 + 500 * 0.6) * 7.2));
    expect(() => priceMicro("claude", million, true, 7.2)).toThrow();
  });
});

describe("DeepSeek and Gemini adapters", () => {
  it("DeepSeek: documented request, JSON mode, cache hits and thinking read from usage, off-peak and peak price", async () => {
    const seen: Sent[] = [], b = backend({ fetch: http(200, ds('{"a":1}'), seen) });
    const reply = await b.call({ ...request, jsonSchema: { type: "object", title: "S" } });
    expect(seen[0]).toMatchObject({ url: "https://api.deepseek.com/chat/completions", redirect: "error", body: { model: "deepseek-flash", thinking: { type: "enabled" }, reasoning_effort: "high", max_tokens: 49_000, stream: false, response_format: { type: "json_object" } } });
    expect(seen[0]!.headers.authorization).toBe(`Bearer ${FAKE}`);
    expect(seen[0]!.body.messages[0].content).toMatch(/JSON Schema[\s\S]*"title":"S"/);
    expect(reply.usage).toEqual({ input: 600, cacheRead: 400, cacheWrite: 0, output: 500, thinking: 200 });
    expect(reply.costMicro).toBe(priceMicro("deepseek-flash", reply.usage, false, 7.2));
    expect(ledger.today()).toBe(reply.costMicro);
    expect((await backend({ now: () => PEAK }).call(request)).costMicro).toBe(priceMicro("deepseek-flash", reply.usage, true, 7.2));
  });

  it("a call that may run into peak hours is priced as peak", () => {
    const nearly = new Date("2026-12-16T00:50:00Z");
    expect(backend({ now: () => nearly }).estimateMicro!(request)).toBe(backend({ now: () => PEAK }).estimateMicro!(request));
    expect(backend({ now: () => OFF }).estimateMicro!(request)).toBeLessThan(backend({ now: () => PEAK }).estimateMicro!(request));
  });

  it("Gemini: key only in the header, thoughts are counted but never shown as the answer, price 0", async () => {
    const seen: Sent[] = [], reply = await backend({ model: "gemini-3.8-flash", effort: "low", key: async () => GEMINI_FAKE, fetch: http(200, gm('{"a":1}'), seen) }).call({ ...request, jsonSchema: {} });
    expect(seen[0]).toMatchObject({ url: "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent", headers: { "x-goog-api-key": GEMINI_FAKE }, body: { generationConfig: { maxOutputTokens: 13_000, thinkingConfig: { thinkingLevel: "LOW" }, responseMimeType: "application/json" } } });
    expect(reply).toMatchObject({ text: '{"a":1}', costMicro: 0, usage: { input: 800, cacheRead: 100, output: 120, thinking: 70 } });
  });

  it("uses the same validation and single repair as every other backend, including DeepSeek's blank JSON answer", async () => {
    const prompts: string[] = [], answers = ["   ", '{"a":2}'];
    const b = backend({ fetch: (async (_: string, init: RequestInit) => { prompts.push(JSON.parse(init.body as string).messages[1].content); return new Response(JSON.stringify(ds(answers[prompts.length - 1]!))); }) as typeof fetch });
    const done = await submitJson(b.call, request, { schema: z.object({ a: z.number() }), mode: "schema" });
    expect(done).toMatchObject({ value: { a: 2 }, attempts: 2 });
    expect(prompts[1]).toMatch(/没有找到 JSON 对象/);
    const bad = await failure(submitJson(backend({ fetch: http(200, ds('{"a":"x"}')) }).call, request, { schema: z.object({ a: z.number() }), mode: "schema" }));
    expect(bad.code).toBe("BAD_OUTPUT");
  });

  it.each([
    ["deepseek-flash", 401, { error: { message: `Authentication Fails, Your api key: ****6789 is invalid ${FAKE}` } }, "UNAVAILABLE", /不接受这个 API key/],
    ["deepseek-flash", 402, { error: { message: "Insufficient Balance" } }, "UNAVAILABLE", /余额不足/],
    ["deepseek-flash", 429, {}, "RATE_LIMITED", /频繁/], ["deepseek-flash", 503, "busy", "FAILED", /繁忙/],
    ["deepseek-flash", 400, { error: { message: `bad ${FAKE} field` } }, "FAILED", /\[REDACTED\] field/],
    ["gemini-3.8-flash", 400, { error: { message: "API key not valid. Please pass a valid API key.", status: "INVALID_ARGUMENT" } }, "UNAVAILABLE", /不接受这个 API key/],
    ["gemini-3.8-flash", 400, { error: { message: "User location is not supported for the API use." } }, "UNAVAILABLE", /地区/],
    ["gemini-3.8-flash", 404, { error: { message: "not found" } }, "UNAVAILABLE", /没有这个模型/], ["gemini-3.8-flash", 429, {}, "RATE_LIMITED", /免费额度/],
  ] as const)("%s %i is a known refusal: Chinese reason, no charge, no key", async (model, status, body, code, message) => {
    const error = await failure(backend({ model, effort: "low", fetch: http(status, body) }).call(request));
    expect(error).toMatchObject({ code, outcomeUnknown: false, charged: 0, costMicro: 0 });
    expect(error.message).toMatch(message);
    expect(error.message).not.toContain(FAKE);
    expect(ledger.today()).toBe(0);
  });

  it("charges an answer that was cut off or filtered", async () => {
    for (const [reply, code] of [[ds("半", "length"), "OUTPUT_LIMIT"], [ds("", "content_filter"), "FAILED"]] as const) {
      const before = ledger.today(), error = await failure(backend({ fetch: http(200, reply) }).call(request));
      expect(error).toMatchObject({ code, charged: 1500, outcomeUnknown: false });
      expect(error.costMicro).toBeGreaterThan(0);
      expect(ledger.today() - before).toBe(error.costMicro);
    }
  });

  it("keeps the worst case when it cannot know, and charges nothing when the connection was never made", async () => {
    const dead = (code: string) => (async () => { throw Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error(code), { code }) }); }) as unknown as typeof fetch;
    expect(await failure(backend({ fetch: dead("ENOTFOUND") }).call(request))).toMatchObject({ code: "UNAVAILABLE", outcomeUnknown: false });
    expect(ledger.today()).toBe(0);
    const worst = backend().estimateMicro!(request);
    const hang = ((_: string, init: RequestInit) => new Promise((_resolve, reject) => { init.signal!.addEventListener("abort", () => { reject(init.signal!.reason); }); })) as unknown as typeof fetch;
    const abort = new AbortController(), cancelled = failure(backend({ fetch: hang }).call({ ...request, signal: abort.signal }));
    setTimeout(() => { abort.abort(); }, 20);
    const errors = [await failure(backend({ fetch: dead("ECONNRESET") }).call(request)), await failure(backend({ fetch: http(500, "oops") }).call(request)), await failure(backend({ fetch: http(200, "<html>") }).call(request)),
      await failure(backend({ fetch: hang }).call({ ...request, timeoutMs: 20 })), await cancelled];
    expect(errors.map((e) => [e.code, e.outcomeUnknown, e.costMicro === worst])).toEqual([["FAILED", true, true], ["FAILED", true, true], ["FAILED", true, true], ["TIMEOUT", true, true], ["CANCELLED", true, true]]);
    expect(ledger.today()).toBe(5 * worst);
  });

  it("without a key nothing is sent and the reason is in Chinese", async () => {
    const seen: Sent[] = [], error = await failure(backend({ key: async () => null, fetch: http(200, ds("x"), seen) }).call(request));
    expect(error).toMatchObject({ code: "UNAVAILABLE", charged: 0 });
    expect(error.message).toMatch(/还没有填写 DeepSeek 的 API key/);
    expect(await failure(backend({ key: async () => { throw new Error("钥匙串没有允许读取"); } }).call(request))).toMatchObject({ code: "UNAVAILABLE" });
    expect([seen.length, ledger.today()]).toEqual([0, 0]);
  });

  it("refuses before sending once the day's money would run out; free calls still pass", async () => {
    const seen: Sent[] = [], b = backend({ fetch: http(200, ds("x"), seen) });
    ledger.dayLimitMicro = b.estimateMicro!(request) - 1;
    const error = await failure(b.call(request));
    expect(error.code).toBe("BUDGET");
    expect(error.message).toMatch(/当天上限 ¥/);
    expect(seen).toHaveLength(0);
    ledger.dayLimitMicro = 0;
    expect((await backend({ model: "gemini-3.5-flash-lite", effort: "low", fetch: http(200, gm("x")) }).call(request)).costMicro).toBe(0);
  });

  it("redacts both key shapes", () => { expect(redact(`x ${GEMINI_FAKE} AQ.Ab8RN6abcdefghij sk-0123456789abcdef`)).toBe("x [REDACTED] [REDACTED] [REDACTED]"); });
});

describe("API connection test (keys.test)", () => {
  it("DeepSeek: validates saved key via /user/balance, reports latency & real balance, records in ledger, never leaks key", async () => {
    const seen: Array<{ url: string; method?: string; headers: Record<string, string>; redirect?: string }> = [];
    let tick = 1000;
    const now = () => new Date((tick += 42));
    const res = await testApiConnection({
      provider: "deepseek",
      ledger,
      cnyPerUsd: 7.2,
      key: async () => FAKE,
      now,
      fetch: (async (url: string, init: RequestInit) => {
        seen.push({ url, method: init.method, headers: init.headers as Record<string, string>, redirect: init.redirect });
        return new Response(JSON.stringify({ is_available: true, balance_infos: [{ currency: "CNY", total_balance: "18.50" }] }), { status: 200 });
      }) as typeof fetch,
    });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ url: "https://api.deepseek.com/user/balance", method: "GET", redirect: "error", headers: { authorization: `Bearer ${FAKE}` } });
    expect(res).toMatchObject({ provider: "deepseek", ok: true, latencyMs: 42, balance: "¥18.50", costCny: 0, errorKind: null });
    expect(JSON.stringify(res)).not.toContain(FAKE);
    expect(requests["keys.test"].output.safeParse(res).success).toBe(true);

    // Empty balance_infos -> balance is null (never fabricated)
    const noBal = await testApiConnection({
      provider: "deepseek",
      ledger,
      cnyPerUsd: 7.2,
      key: async () => FAKE,
      fetch: (async () => new Response(JSON.stringify({ is_available: true, balance_infos: [] }), { status: 200 })) as typeof fetch,
    });
    expect(noBal).toMatchObject({ ok: true, balance: null });
  });

  it("Gemini: validates saved key via minimal generateContent, never fabricates balance, records usage in ledger", async () => {
    const seen: Sent[] = [];
    const res = await testApiConnection({
      provider: "gemini",
      ledger,
      cnyPerUsd: 7.2,
      key: async () => GEMINI_FAKE,
      fetch: http(200, gm("OK"), seen),
    });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      url: "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent",
      headers: { "x-goog-api-key": GEMINI_FAKE },
      redirect: "error",
    });
    expect(res).toMatchObject({ provider: "gemini", ok: true, balance: null, costCny: 0, errorKind: null });
    expect(JSON.stringify(res)).not.toContain(GEMINI_FAKE);
    expect(requests["keys.test"].output.safeParse(res).success).toBe(true);
  });

  it("classifies invalid_key, rate_limit (429/503), timeout, and network failures without leaking keys", async () => {
    // Missing key -> invalid_key, no network call
    let called = 0;
    const missing = await testApiConnection({
      provider: "deepseek",
      ledger,
      cnyPerUsd: 7.2,
      key: async () => null,
      fetch: (async () => { called++; return new Response("", { status: 200 }); }) as typeof fetch,
    });
    expect(missing).toMatchObject({ ok: false, errorKind: "invalid_key", costCny: 0 });
    expect(called).toBe(0);

    // DeepSeek 401 with echoed key
    const ds401 = await testApiConnection({
      provider: "deepseek",
      ledger,
      cnyPerUsd: 7.2,
      key: async () => FAKE,
      fetch: (async () => new Response(JSON.stringify({ error: { message: `Invalid key ${FAKE}` } }), { status: 401 })) as typeof fetch,
    });
    expect(ds401).toMatchObject({ ok: false, errorKind: "invalid_key", balance: null });
    expect(JSON.stringify(ds401)).not.toContain(FAKE);

    // Gemini 400 API_KEY_INVALID
    const gmBad = await testApiConnection({
      provider: "gemini",
      ledger,
      cnyPerUsd: 7.2,
      key: async () => GEMINI_FAKE,
      fetch: http(400, { error: { message: `API key not valid: ${GEMINI_FAKE}`, status: "INVALID_ARGUMENT" } }),
    });
    expect(gmBad).toMatchObject({ ok: false, errorKind: "invalid_key" });
    expect(JSON.stringify(gmBad)).not.toContain(GEMINI_FAKE);

    // 429 & 503 -> rate_limit
    const ds503 = await testApiConnection({
      provider: "deepseek",
      ledger,
      cnyPerUsd: 7.2,
      key: async () => FAKE,
      fetch: (async () => new Response("Service Unavailable", { status: 503 })) as typeof fetch,
    });
    const gm429 = await testApiConnection({
      provider: "gemini",
      ledger,
      cnyPerUsd: 7.2,
      key: async () => GEMINI_FAKE,
      fetch: http(429, {}),
    });
    expect(ds503).toMatchObject({ ok: false, errorKind: "rate_limit" });
    expect(gm429).toMatchObject({ ok: false, errorKind: "rate_limit" });

    // Network error
    const dead = (async () => { throw Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("ENOTFOUND"), { code: "ENOTFOUND" }) }); }) as unknown as typeof fetch;
    const net = await testApiConnection({ provider: "deepseek", ledger, cnyPerUsd: 7.2, key: async () => FAKE, fetch: dead });
    expect(net).toMatchObject({ ok: false, errorKind: "network" });

    // Timeout
    const hang = ((_: string, init: RequestInit) => new Promise((_resolve, reject) => { init.signal!.addEventListener("abort", () => { reject(init.signal!.reason); }); })) as unknown as typeof fetch;
    const timedOut = await testApiConnection({ provider: "gemini", ledger, cnyPerUsd: 7.2, key: async () => GEMINI_FAKE, fetch: hang, timeoutMs: 25 });
    expect(timedOut).toMatchObject({ ok: false, errorKind: "timeout" });
  });
});

describe("jobs on API backends", () => {
  /** Answers like the script, over fake HTTP. */
  const scriptFetch = (seen: string[]) => (async (_: string, init: RequestInit) => {
    const { messages: [system, user] } = JSON.parse(init.body as string), s: string = system.content, p: string = user.content;
    const purpose = currentPurpose(s, p);
    seen.push(purpose);
    return new Response(JSON.stringify(ds(scriptedAnswer({ purpose, system: s, prompt: p, maxOutputTokens: 1 }).text)));
  }) as typeof fetch;
  let purposes: string[] = [];
  const currentPurpose = (_s: string, _p: string) => purposes.shift()!;
  const all = (stages: Partial<Settings["stages"]>, api: Partial<Settings["api"]> = {}): Settings => ({ ...DEFAULT_SETTINGS, stages: { ...DEFAULT_SETTINGS.stages, ...stages }, api: { ...DEFAULT_SETTINGS.api, ...api } });
  const flash = { backend: "deepseek-flash", effort: "low" } as const;
  const runnerOf = (e: ReturnType<typeof engine>, o: { keys?: boolean; seen?: string[]; fetch?: typeof fetch } = {}) => new JobRunner({
    jobs: e.jobs, reads: e.reads, skills, hasKey: () => o.keys ?? true,
    backend: (c, s) => {
      ledger.dayLimitMicro = s.api.dayCny * MICRO;
      if (c.backend === "claude") return createScripted({ ledger: e.ledger });
      const b = createApiBackend({ model: c.backend, effort: c.effort, ledger, cnyPerUsd: s.api.cnyPerUsd, key: async () => FAKE, now: () => OFF, fetch: o.fetch ?? scriptFetch(o.seen ?? []) });
      return { ...b, call: (r) => { purposes.push(r.purpose); return b.call(r); } };
    },
  });
  beforeEach(() => { purposes = []; });

  it("mixes both kinds in one chapter; tokens and money stay apart and are visible per call", async () => {
    const e = engine(join(dir, "a", "arc.db")), book = await founded(e), seen: string[] = [];
    e.store.saveSettings(all({ plan: flash, extract: flash, review: flash }));
    const runner = runnerOf(e, { seen }), used = e.ledger.used(), { id } = runner.start(book, CHAPTER);
    await runner.settled(id);
    const { job, calls } = e.jobs.jobDetail(id);
    expect(job).toMatchObject({ status: "ready", error: null });
    expect(seen).toEqual(["plan", "extract", "review.character", "review.hook", "review.timeline", "review.style"]);
    const api = calls.filter((c) => c.costCny !== null), plan = calls.filter((c) => c.costCny === null);
    expect(api).toHaveLength(6);
    expect(api[0]).toMatchObject({ backend: "deepseek-flash", effort: "low", input: 600, cacheRead: 400, output: 500, thinking: 200 });
    expect(job.apiCny).toBeCloseTo(api.reduce((n, c) => n + c.costCny!, 0), 9);
    expect(job.apiCny).toBeCloseTo(ledger.today() / MICRO, 9);
    expect(job.tokens).toBe(plan.reduce((n, c) => n + c.charged, 0));
    expect(e.ledger.used() - used).toBe(job.tokens);
    expect(requests["jobs.get"].output.safeParse(e.jobs.jobDetail(id)).success).toBe(true);
    e.close();
  });

  it("a missing key is refused before anything starts, names the service, and never falls back to the plan", async () => {
    const e = engine(join(dir, "b", "arc.db")), book = await founded(e), runner = runnerOf(e, { keys: false }), used = e.ledger.used();
    e.store.saveSettings(all({ review: flash }));
    expect(() => runner.start(book, CHAPTER)).toThrow(expect.objectContaining({ code: "INVALID", message: expect.stringMatching(/还没有填写 DeepSeek 的 API key/), details: { missingKeys: ["deepseek"] } }));
    expect([e.ledger.used() - used, e.store.jobs(book).length]).toEqual([0, 1]);
    e.store.saveSettings(all({ "foundation.frame": { backend: "gemini-3.8-flash", effort: "low" } }));
    const { id } = runner.start(book, CHAPTER); // a chapter does not use the foundation stages
    await runner.settled(id);
    expect(e.jobs.view(id).status).toBe("ready");
    e.close();
  });

  it("a wrong key stops the job at that step with nothing charged; a resume continues there", async () => {
    const e = engine(join(dir, "c", "arc.db")), book = await founded(e);
    e.store.saveSettings(all({ extract: flash }));
    const bad = runnerOf(e, { fetch: http(401, { error: { message: "invalid" } }) }), { id } = bad.start(book, CHAPTER);
    await bad.settled(id);
    expect(e.jobs.view(id)).toMatchObject({ status: "failed", step: "extract", error: { code: "UNAVAILABLE", message: expect.stringMatching(/不接受/) }, apiCny: 0, outcomeUnknown: false });
    purposes = [];
    const good = runnerOf(e), before = e.ledger.used();
    good.resume(id, false); await good.settled(id);
    const done = e.jobs.jobDetail(id);
    expect(done.job.status).toBe("ready");
    expect(done.calls.filter((c) => c.step === "draft")).toHaveLength(1);
    expect(e.ledger.used()).toBeGreaterThan(before);
    expect(JSON.stringify(done)).not.toContain(FAKE);
    e.close();
  });

  it("the chapter's money limit counts calls in flight: side-by-side reviewers wait, and what cannot fit is not sent", async () => {
    const e = engine(join(dir, "d", "arc.db")), book = await founded(e), seen: string[] = [];
    // Fits one reviewer's worst case at a time, not two.
    e.store.saveSettings(all({ review: flash }, { jobCny: 0.16 }));
    const runner = runnerOf(e, { seen }), { id } = runner.start(book, CHAPTER);
    await runner.settled(id);
    expect(e.jobs.view(id).status).toBe("ready");
    expect(seen).toHaveLength(4);
    e.accept(e.jobs.view(id).proposalId!);
    e.store.saveSettings(all({ plan: flash }, { jobCny: 0.01 }));
    const next = runner.start(book, CHAPTER).id;
    await runner.settled(next);
    expect(e.jobs.view(next)).toMatchObject({ status: "failed", step: "plan", error: { code: "BUDGET", message: expect.stringMatching(/单章上限 ¥0\.0100/) }, apiCny: 0 });
    expect(seen).toHaveLength(4);
    e.close();
  });

  it("no database, backup or ledger file contains the key", async () => {
    const e = engine(join(dir, "e", "arc.db")), book = await founded(e);
    e.store.saveSettings(all({ plan: flash, draft: flash }));
    const runner = runnerOf(e), { id } = runner.start(book, CHAPTER);
    await runner.settled(id); e.close();
    const files = readdirSync(dir, { recursive: true, encoding: "utf8" }).map((f) => join(dir, f)).filter((f) => statSync(f).isFile());
    expect(files.length).toBeGreaterThan(2);
    for (const f of files) expect(readFileSync(f).includes(FAKE)).toBe(false);
  });

  it("the engine refuses to handle keys at all", () => {
    const e = engine(join(dir, "f", "arc.db")), command = createCommands(e.store, { caller: "author", status: () => { throw new Error("unused"); } });
    for (const [method, input] of [["keys.status", {}], ["keys.set", { provider: "deepseek", key: FAKE }]] as const) expect(() => command(method, input)).toThrow(/主进程保管/);
    e.close();
  });
});

describe("key store", () => {
  const vault = (o: Partial<Vault> = {}): Vault => ({ available: async () => true, encrypt: async (t) => Buffer.from(t.split("").reverse().join("")), decrypt: async (d) => d.toString().split("").reverse().join(""), ...o });

  it("reports only whether a key exists, encrypts on disk, owner-only", async () => {
    const path = join(dir, "api-keys.json"), keys = new KeyStore(path, vault());
    expect(keys.status()).toEqual({ deepseek: false, gemini: false });
    expect(await keys.set("deepseek", FAKE)).toEqual({ deepseek: true, gemini: false });
    expect(readFileSync(path, "utf8")).not.toContain(FAKE);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(await new KeyStore(path, vault()).get("deepseek")).toBe(FAKE);
    expect(await keys.get("gemini")).toBeNull();
    expect(keys.remove("deepseek")).toEqual({ deepseek: false, gemini: false });
    expect(await keys.get("deepseek")).toBeNull();
  });

  it("saves nothing when the keychain is unavailable or refuses, and never repeats the key in an error", async () => {
    const path = join(dir, "api-keys.json");
    for (const v of [vault({ available: async () => false }), vault({ encrypt: async (t) => { throw new Error(`cannot encrypt ${t}`); } })]) {
      const keys = new KeyStore(path, v), error = await failure(keys.set("gemini", GEMINI_FAKE));
      expect(error.message).toMatch(/没有保存/);
      expect(error.message).not.toContain(GEMINI_FAKE);
      expect(keys.status().gemini).toBe(false);
    }
    await new KeyStore(path, vault()).set("gemini", GEMINI_FAKE);
    expect((await failure(new KeyStore(path, vault({ decrypt: async () => { throw new Error("denied"); } })).get("gemini"))).message).toMatch(/没有允许读取/);
    writeFileSync(path, "{broken");
    expect(new KeyStore(path, vault()).status()).toEqual({ deepseek: false, gemini: false });
  });

  it("a badly pasted key is refused without being repeated", () => {
    const parsed = requests["keys.set"].input.safeParse({ provider: "deepseek", key: `${FAKE} 中文` });
    expect(parsed.success).toBe(false);
    expect(JSON.stringify(parsed.error!.issues)).not.toContain(FAKE);
    expect(requests["keys.set"].input.parse({ provider: "deepseek", key: ` ${FAKE}\n` }).key).toBe(FAKE);
  });
});

it("upgrades an R3 database: old calls count as plan calls, saved settings gain the money limits", () => {
  const path = join(dir, "v4.db"), old = new DatabaseSync(path), { api: _, ...r3 } = DEFAULT_SETTINGS;
  old.exec(`${SCHEMA}; ${SCHEMA_V3}; ${SCHEMA_V4}; PRAGMA user_version = 4;`);
  old.prepare("INSERT INTO settings (id,value) VALUES (1,?)").run(JSON.stringify({ ...r3, language: "zh" }));
  old.exec(`INSERT INTO books (id,title) VALUES ('b','书'); INSERT INTO jobs (id,book_id,kind,spec,status) VALUES ('j','b','foundation','{"kind":"foundation","premise":"前提很短","chapters":10}','failed');
    INSERT INTO job_steps (id,job_id,name,round,input_hash,status) VALUES (1,'j','foundation.frame',0,'h','failed');
    INSERT INTO model_calls (step_id,backend,purpose,request_hash,skill_hash,context_hash,status,estimate,charged) VALUES (1,'claude','foundation.frame','r','s','c','failed',900,700);`);
  old.close();
  const db = openWriter(path), s = new Store(db);
  expect(s.settings()).toEqual({ ...DEFAULT_SETTINGS, language: "zh" });
  expect(s.jobDetail("j")).toMatchObject({ job: { tokens: 700, apiCny: 0 }, calls: [{ costCny: null, thinking: null, charged: 700 }] });
  db.close();
});
