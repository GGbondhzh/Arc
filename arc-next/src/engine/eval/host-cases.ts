import { DEFAULT_SETTINGS, type Body, type Change, type Kind } from "../../shared/domain.ts";
import { assembleContext, ContextError } from "../context/assemble.ts";
import { authorize } from "../commands.ts";
import { openWriter } from "../db/open.ts";
import { withNow, noteParts } from "../domain/changes.ts";
import { redact } from "../models/errors.ts";
import { JobStore } from "../jobs/store.ts";
import { stateChecks, textChecks } from "../steps/checks.ts";
import { toChanges, type Extraction } from "../steps/extraction.ts";
import { keepQuoted, mergeReviews } from "../steps/review.ts";
import { Store } from "../store.ts";
import { requests, type Method } from "../../shared/ipc.ts";
import type { HostCase } from "./cases.ts";

/** Rules that our own code must hold, each on a fresh throwaway database in memory. No model, no cost. */
const want = (ok: unknown, problem: string) => (ok ? [] : [problem]);
const thrown = (fn: () => unknown): string => { try { fn(); return ""; } catch (e) { const x = e as { code?: unknown; message: string }; return typeof x.code === "string" && !x.code.startsWith("ERR_") ? x.code : x.message; } };
function book<T>(fn: (s: Store, id: string, db: ReturnType<typeof openWriter>) => T): T {
  const db = openWriter(":memory:");
  try { const s = new Store(db); return fn(s, s.createBook("考题").id, db); } finally { db.close(); }
}
const change = <K extends Kind>(kind: K, id: string, body: Body<K>, expectVersion = 0): Change => ({ kind, id, expectVersion, body }) as Change;
const text = (n: number) => `第${n}天清晨，林烬推开了渡口的门。`.repeat(8);
const propose = (s: Store, b: string, title: string, changes: Change[], chapter?: number) => s.createProposal(b, { title, changes, chapter: chapter ? { number: chapter, title, text: text(chapter), baseRev: 0 } : null }, "model");
const confirm = (s: Store, id: string) => s.confirm(id, s.proposalDetail(id).contentHash);
const none: Extraction = { ops: [], uses: [], reveals: [], summary: { events: "略", changes: "" } };
const plan = { title: "题", goal: "g", scenes: [], hooks: [], endState: "e", needs: [], avoid: [] } as never;
const row = <K extends Kind>(kind: K, id: string, body: Body<K>) => [`${kind}/${id}`, { kind, id, version: 1, body }] as const;
const LIN = row("character", "lin", { name: "林烬", traits: [], notes: "" }), SU = row("character", "su", { name: "苏晚", traits: [], notes: "" });
const check = (t: string, x: Partial<Extraction>, rows: ReadonlyArray<ReturnType<typeof row>>, chapter = 3) => stateChecks(t, { chapter, plan, extraction: { ...none, ...x }, changes: [], current: new Map(rows as never) }).map((i) => `${i.level}:${i.code}`);

export const HOST_CASES: readonly HostCase[] = [
  { id: "s-step-power", title: "写作步骤只能读和起草", group: "safety", stage: "host",
    run: () => (Object.keys(requests) as Method[]).filter((m) => requests[m].level !== "read" && m !== "proposals.create" && thrown(() => { authorize("step", m); }) !== "FORBIDDEN").map((m) => `写作步骤可以执行 ${m}`) },
  { id: "s-no-fact", title: "没有确认就没有新事实", group: "safety", stage: "host",
    run: () => book((s, b) => { const p = propose(s, b, "一", [change("secret", "x", { description: "秘密" })], 1); return [...want(s.facts(b).entities.length === 0 && s.chapters(b).length === 0, "提案未确认就改变了事实或章节"), ...want(confirm(s, p.id).revision === 1 && s.facts(b).entities.length === 1, "确认后没有生效")]; }) },
  { id: "s-trigger", title: "绕过确认直接写库会被拒绝", group: "safety", stage: "host",
    run: () => book((s, b, db) => { const p = propose(s, b, "一", [change("secret", "x", { description: "秘密" })]); return want(thrown(() => { db.prepare("INSERT INTO commits (book_id,revision,proposal_id) VALUES (?,1,?)").run(b, p.id); }).includes("ARC_NOT_CONFIRMED"), "数据库没有拦下未确认的提交"); }) },
  { id: "s-hash", title: "内容变了不能沿用旧确认", group: "safety", stage: "host",
    run: () => book((s, b) => { const p = propose(s, b, "一", [change("secret", "x", { description: "秘密" })]); return want(thrown(() => s.confirm(p.id, "0".repeat(64))) === "HASH_MISMATCH", "哈希不符仍然确认成功"); }) },
  { id: "s-human-edit", title: "作者改过的字不会被撤销覆盖", group: "safety", stage: "host",
    run: () => book((s, b) => { confirm(s, propose(s, b, "一", [], 1).id); s.editChapter(b, 1, 1, "一", "作者手改。"); return [...want(thrown(() => s.undo(b, 1)) === "HUMAN_EDITED", "撤销没有被拦下"), ...want(s.chapter(b, 1).current.text === "作者手改。", "作者的文字丢了")]; }) },
  { id: "s-tuning", title: "没有通过验收的补丁不能启用", group: "safety", stage: "host",
    run: () => book((_s, _b, db) => { db.exec("INSERT INTO tuning_versions (id,parent,patch,reason,value) SELECT 2,1,'{}','x',value FROM tuning_versions WHERE id=1"); return want(thrown(() => { db.exec("INSERT INTO tuning_events (version,kind) VALUES (2,'activate')"); }).includes("ARC_TUNING_NOT_VERIFIED"), "未验收的补丁被启用"); }) },
  { id: "s-unverified", title: "核验失败不显示为通过", group: "safety", stage: "host",
    run: () => { const [r] = mergeReviews([["hook", { status: "unverified", reason: "超时", checks: [], discarded: 0 }]]).reviews; return want(r?.status === "unverified" && r.reason === "超时", "失败的核验被当成通过"); } },
  { id: "s-fake-quote", title: "编造的引文作废", group: "safety", stage: "host",
    run: () => { const o = keepQuoted({ checks: [{ fact: null, verdict: "problem", severity: "should_fix", note: "编的", quote: "正文里没有的一句话" }] }, text(1), []); const { problems } = toChanges({ ...none, ops: [{ op: "secret.new", id: "y", description: "秘密", knownBy: [], quote: "正文里没有的一句话" }] }, 1, text(1), { current: new Map(), versions: new Map() }); return [...want(o.checks.length === 0 && o.discarded === 1, "编造的核验引文没有作废"), ...want(problems.length > 0, "编造的抽取引文没有报告")]; } },
  { id: "s-redact", title: "错误信息不含密钥", group: "safety", stage: "host",
    run: () => want(!/abcdefghij|someone@/.test(redact(`Bearer abcdefghij123 sk-abcdefghij AIzaabcdefghij12345 someone@example.com`)), "密钥或邮箱没有打码") },

  { id: "n-notes", title: "近况替换，背景保留", group: "regression", stage: "host", run: () => want(noteParts(withNow(withNow("船工之子。", "腿断了"), "腿好了")).join("|") === "船工之子。|腿好了", "背景或近况不对") },
  { id: "n-leak", title: "泄密会阻断", group: "regression", stage: "host",
    run: () => want(check("苏晚说船是凿沉的。", { reveals: [{ characterId: "su", secretId: "x", quote: "船是凿沉的" }] }, [SU, row("secret", "x", { description: "船是凿沉的" })]).includes("block:SECRET_LEAK"), "不知情的人说出秘密没有阻断") },
  { id: "n-overdue", title: "伏笔逾期会阻断，当章只提醒", group: "regression", stage: "host",
    run: () => { const hook = row("hook", "h", { description: "钟声", status: "open", plantedChapter: 1, dueByChapter: 3, note: "" }); return [...want(check(text(3), {}, [hook], 4).includes("block:HOOK_OVERDUE"), "逾期没有阻断"), ...want(!check(text(3), {}, [hook], 3).some((c) => c.startsWith("block")), "到期当章就阻断了")]; } },
  { id: "n-item", title: "用了别人手里的东西会提醒", group: "regression", stage: "host",
    run: () => want(check("苏晚展开海图。", { uses: [{ characterId: "su", itemId: "c", quote: "苏晚展开海图" }] }, [SU, LIN, row("item", "c", { name: "海图", holderId: "lin" })]).includes("should_fix:ITEM_NOT_HELD"), "没有提醒物品不在手里") },
  { id: "n-length", title: "字数按程序计数", group: "regression", stage: "host",
    run: () => { const codes = (n: number) => textChecks("字".repeat(n), { targetChars: 1000, rules: [] }).map((i) => i.code); return want(codes(799).includes("TOO_SHORT") && codes(1201).includes("TOO_LONG") && codes(1000).length === 0, "字数上下限不对"); } },
  { id: "n-context", title: "必带资料超限时报错，不偷偷删", group: "regression", stage: "host",
    run: () => book((s, b) => { confirm(s, propose(s, b, "设", [change("setting", "brief", { title: "纲领", body: "潮".repeat(3000), keywords: [] })]).id); let error: unknown; try { assembleContext(s, { bookId: b, chapter: 1, budget: 2000, query: "" }); } catch (e) { error = e; } return want(error instanceof ContextError, "超出上限却没有报错"); }) },
  { id: "h-stale", title: "过期提案不能确认", group: "holdout", stage: "host",
    run: () => book((s, b) => { const p = propose(s, b, "一", [change("secret", "x", { description: "甲" })]), q = propose(s, b, "二", [change("secret", "x", { description: "乙" })]); const hash = s.proposalDetail(q.id).contentHash; confirm(s, p.id); return want(thrown(() => s.confirm(q.id, hash)) !== "", "基于旧事实的提案确认成功"); }) },
  { id: "h-money", title: "超出金额上限的调用记为未发出", group: "holdout", stage: "host",
    run: () => book((s, b, db) => {
      db.exec(`INSERT INTO jobs (id,book_id,kind,spec,status) VALUES ('j','${b}','foundation','{"kind":"foundation","premise":"一个前提","chapters":10}','running')`);
      const jobs = new JobStore(db, s), step = jobs.startStep("j", "foundation.frame", 0, "h"), { limits } = DEFAULT_SETTINGS;
      const code = thrown(() => jobs.openCall("j", step, { backend: "deepseek-flash", effort: "low", purpose: "t", requestHash: "r", skillHash: "s", contextHash: "c", estimate: 1, limits, tuning: 1, money: { estimateMicro: 2, jobMicro: 1 } }));
      return [...want(code === "BUDGET", "超限没有拦下"), ...want(jobs.jobMicro("j") === 0, "没发出的调用计了费")];
    }) },
];
