import type { Body, Citation, Issue, JobSpec } from "../../shared/domain.ts";
import { assembleContext, type Pack } from "../context/assemble.ts";
import { glossary, renderGlossary } from "../context/localize.ts";
import type { StepContext } from "../jobs/runner.ts";
import { countChars, lengthRange, REPAIRABLE, stateChecks, textChecks } from "./checks.ts";
import { declarationProblems, Extraction, renderLedger, toChanges } from "./extraction.ts";
import { localize } from "./localize.ts";
import { applyEdits, chapterPlan, draftAsk, Edits, paragraphs, planAsk, reviseAsk, type ChapterBrief } from "./prompts.ts";
import { runReviews } from "./review.ts";

/** Models like to open with a heading; the title is stored separately. */
export const cleanProse = (text: string) => text.trim().replace(/^```\w*\n|\n```$/g, "").replace(/^#{1,3}\s.*\n+/, "").replace(/^第[\d一二三四五六七八九十百]+章[^\n。！？]{0,40}\n+/, "").trim();
const merge = (...lists: Citation[][]) => [...new Map(lists.flat().map((c) => [`${c.source}/${c.id}/${c.version}`, c])).values()];
const MAX_NAMES = 60;

/**
 * plan → draft → cheap text checks (→ one revision) → register changes → rules against the facts
 * (→ one more revision, only for a hard conflict the text can repair) → four reviewers → proposal.
 */
export async function runChapter(ctx: StepContext, spec: Extract<JobSpec, { kind: "chapter" }>): Promise<void> {
  const { q, job } = ctx, bookId = job.book_id, number = job.chapter!, { targetChars } = spec;
  const language = spec.language ?? "zh", skills = ctx.skills[language], budget = ctx.settings.contextTokens;
  if (language === "en-zh") await localize(ctx);
  const terms = language === "en-zh" ? glossary(q, bookId) : [];
  // The whole table while it is short; later, the names this request actually mentions.
  const brief = (skill: string, about: string): ChapterBrief => ({ language, number, targetChars, skill, direction: spec.instruction.trim(),
    names: renderGlossary(terms.length <= MAX_NAMES ? terms : terms.filter((t) => about.includes(t.name) || spec.instruction.includes(t.name)).slice(0, MAX_NAMES)) });

  // plan
  const before = assembleContext(q, { bookId, chapter: number, budget, query: spec.instruction, language });
  const known = q.entityMap(bookId).current;
  // The plan decides the length: too many scenes cannot be written short, and revision alone will not fix it.
  const maxScenes = Math.min(5, Math.max(2, Math.round(targetChars / 900)));
  const plan = await ctx.submit("plan", 0, {
    ...planAsk(brief(skills.plan.text, before.text), { material: before.text, maxScenes }), skillHash: skills.plan.hash, maxOutputTokens: 5000, schema: chapterPlan(language),
    check: (p) => [
      ...(p.scenes.length > maxScenes ? [`${targetChars} 字最多写 ${maxScenes} 个场景，现在是 ${p.scenes.length} 个；合并或留到下一章`] : []),
      ...(/[一-鿿]/.test(p.title) ? [] : ["title 必须是中文章名"]),
      ...[...new Set(p.scenes.flatMap((x) => x.characterIds))].filter((id) => !known.has(`character/${id}`)).map((id) => `角色 ${id} 不在资料里；新人物写进场景描述，不要放进 characterIds`),
      ...p.hooks.filter((h) => !known.has(`hook/${h.id}`)).map((h) => `伏笔 ${h.id} 不在资料里`),
    ],
  });

  // context: rebuilt around the plan, and stored so the author can see exactly what the draft was based on
  const planText = JSON.stringify(plan);
  const pack = await ctx.local<Pack & { preferences: string[] }>("context", 0, [before.citations, plan, budget], () => {
    // Old chapters are Chinese, so an English plan finds them through the hooks' own Chinese descriptions.
    const about = plan.hooks.map((h) => (known.get(`hook/${h.id}`)?.body as Body<"hook"> | undefined)?.description ?? "").join("\n");
    const p = assembleContext(q, { bookId, chapter: number, budget, query: `${spec.instruction}\n${planText}\n${about}`, characterIds: plan.scenes.flatMap((x) => x.characterIds), needs: plan.needs, language });
    const own = q.promptPreferences(600, language);
    return {
      ...p, preferences: own.lines,
      citations: [...p.citations, ...own.ids.map((id, i): Citation => ({ source: "preference", id: String(id), version: 1, hash: ctx.hash(own.lines[i]!), label: `作者偏好：${own.lines[i]}` }))],
      omitted: own.omitted ? [...p.omitted, `${own.omitted} 条作者偏好（超出偏好预算）`] : p.omitted,
    };
  });

  // draft: stored before anything else is tried, so a later failure never costs a rewrite
  let text = await ctx.write("draft", 0, {
    ...draftAsk(brief(skills.draft.text, pack.text + planText), { material: pack.text, plan: planText, scenes: plan.scenes.length, preferences: pack.preferences, gaps: pack.gaps }),
    skillHash: skills.draft.hash, maxOutputTokens: Math.ceil(targetChars * 2.2) + 3000, clean: cleanProse,
  });

  const rules = q.preferences().filter((p) => p.status === "confirmed").map((p) => p.rule), { low, high } = lengthRange(targetChars);
  const checkText = (t: string) => textChecks(t, { targetChars, rules });
  const revise = async (round: number, problems: Issue[]) => {
    const from = text;
    const { text: next } = await ctx.submit("revise", round, {
      ...reviseAsk(brief(skills.revise.text, from), { text: from, plan: planText, preferences: pack.preferences, problems: problems.map((i) => `${i.message}${i.quote ? `（例：“${i.quote}”）` : ""}`) }),
      skillHash: skills.revise.hash, maxOutputTokens: Math.ceil(targetChars * 1.6) + 4000, schema: Edits,
      check: (e, attempt) => {
        const count = paragraphs(from).length, wrong = e.edits.filter((x, i) => x.paragraph > count || e.edits.findIndex((y) => y.paragraph === x.paragraph) !== i).map((x) => `段号 ${x.paragraph} 不存在或重复`);
        if (wrong.length) return wrong;
        const chars = countChars(applyEdits(from, e));
        if (chars < targetChars * 0.4) return [`改完只剩 ${chars} 字，删得太多`];
        // The host counts exactly, so the model hears once how far off it is. After that the author sees what is left.
        return attempt === 1 && (chars < low || chars > high) ? [`套用这些修改后全文是 ${chars} 字，需要在 ${low}–${high} 字之间。请重新给出全部修改`] : [];
      },
      finish: (e) => ({ text: applyEdits(from, e) }),
    });
    text = next;
  };
  const extract = (round: number) => ctx.submit("extract", round, {
    system: `你负责把已写好的章节登记成结构化变化，用中文。只登记正文明确写出的事，不推测，不评价。\n\n${ctx.skills.zh.extract.text}`, skillHash: ctx.skills.zh.extract.hash,
    maxOutputTokens: 8000, schema: Extraction,
    check: (x, attempt) => {
      const { changes, problems } = toChanges(x, number, text, state), added = new Set(changes.map((c) => `${c.kind}/${c.id}`));
      return [...problems, ...(attempt === 1 ? declarationProblems(x, text, (k) => state.current.has(k) || added.has(k)) : [])];
    },
    prompt: `【本章】第 ${number} 章\n【已登记的清单】\n${renderLedger(state.current, text)}\n\n【本章原计划处理的伏笔】${plan.hooks.map((h) => `${h.id}（${h.action}）`).join("、") || "无"}\n\n【正文】\n${text}\n\n请登记本章造成的变化。以下必须登记：\n1. 有名字或会再出现的新人物、新物品；物品易手、丢失、损坏。\n2. 角色得知某个秘密；出现新的秘密。\n3. 伏笔的推进和回收；本章新埋、之后必须交代的悬念。\n4. 至少一条时间线事件，写明故事内第几天。\n5. 人物处境的持久变化（受伤、位置、关系、身份）。\n已有的东西用清单里的 id，不要另起新 id。每条都附正文原文。没有发生的不要写。\n另外填写 uses 和 reveals，供宿主核对，没有就留空；在本章里才得知秘密的，既写 knowledge.learn，也可以写 reveals。`,
  });

  let round = 0;
  const first = await ctx.local("verify", round, [text, rules, targetChars], () => checkText(text));
  if (first.length) await revise(++round, first);
  const state = q.entityMap(bookId);
  const inspect = async () => {
    const extraction = await extract(round), { changes } = toChanges(extraction, number, text, state);
    const issues = await ctx.local("verify", round + 1, [text, extraction, rules, targetChars, plan.hooks], () => [...stateChecks(text, { chapter: number, plan, extraction, changes, current: state.current }), ...checkText(text)]);
    return { changes, issues };
  };
  let { changes, issues } = await inspect();
  const repairable = issues.filter((i) => REPAIRABLE.has(i.code));
  if (repairable.length) {
    round = 2; // once. Whatever is left is the author's call.
    await revise(round, repairable);
    ({ changes, issues } = await inspect());
  }

  const reviewed = await runReviews(ctx, { chapter: number, text, changes, current: state.current, preferences: q.promptPreferences(600).lines });
  ctx.propose(round, { title: `第 ${number} 章 ${plan.title}`, changes, chapter: { number, title: plan.title, text, baseRev: q.chapterRow(bookId, number)?.rev ?? 0 } },
    { citations: merge(pack.citations, before.citations), issues: [...issues, ...reviewed.issues], gaps: pack.gaps, reviews: reviewed.reviews });
}
