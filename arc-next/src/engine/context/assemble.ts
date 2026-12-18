import { CARD_IDS, DEFAULT_TUNING, OUTLINE_LAYER_CARDS, outlineId, recapVolume, type Body, type Citation, type Kind, type Language } from "../../shared/domain.ts";
import type { Entity } from "../../shared/ipc.ts";
import { estimateTokens } from "../models/ledger.ts";
import type { Queries } from "../queries.ts";
import { sha256 } from "../store.ts";
import { noteParts } from "../domain/changes.ts";
import { factText, glossary, lostNames } from "./localize.ts";
import { fullText, fuse, passages } from "./search.ts";
import { volumeRange } from "./volumes.ts";

export class ContextError extends Error {}
export interface Pack {
  text: string; tokens: number; budget: number; citations: Citation[];
  included: Array<{ label: string; protected: boolean }>; omitted: string[]; archived: number; gaps: string[];
}
export interface ContextRequest {
  bookId: string; chapter: number; budget: number;
  query: string;
  characterIds?: readonly string[];
  needs?: readonly string[];
  language?: Language;
  maxPassages?: number;
}

const SECTIONS = ["全书设定", "文风", "当前分卷", "本章章纲", "下一章章纲", "人物", "秘密与知情范围", "未回收的伏笔", "物品", "其他设定", "已确立的事实", "时间线", "往卷回顾", "前情提要", "上一章结尾", "旧章节片段", "参考资料"] as const;
type Section = (typeof SECTIONS)[number];
const ENGLISH: Record<Section, string> = {
  全书设定: "Book setup", 文风: "Style card", 当前分卷: "Current volume", 本章章纲: "Outline for this chapter", 下一章章纲: "Outline for the next chapter (leave it for the next chapter, do not write it now)", 人物: "Characters", 秘密与知情范围: "Secrets and who knows them", 未回收的伏笔: "Open hooks", 物品: "Objects", 其他设定: "Other settings",
  已确立的事实: "Established facts", 时间线: "Timeline", 往卷回顾: "Earlier volumes in brief", 前情提要: "Story so far", 上一章结尾: "How the last chapter ended (original Chinese)", 旧章节片段: "Passages from earlier chapters (original Chinese)", 参考资料: "Reference material",
};
interface Chunk { section: Section; label: string; text: string; protected: boolean; citation: Citation; chapter?: number; searchedOnly?: boolean; archived?: boolean }
const TAIL = 900;

const entityCitation = (e: Entity, label: string): Citation => ({ source: "entity", id: `${e.kind}/${e.id}`, version: e.version, hash: sha256(JSON.stringify(e.body)), label });

export function outlineText(o: Body<"outline">, en = false): string {
  const hooks = o.hooks.map((h) => `${h.id} ${h.action === "resolve" ? (en ? "resolve" : "回收") : en ? "advance" : "推进"}：${h.how}`);
  return en
    ? `${o.title ? `「${o.title}」 ` : ""}Goal: ${o.goal} Key events: ${o.events.map((e, i) => `${i + 1}. ${e}`).join(" ")}${hooks.length ? ` Hooks: ${hooks.join("; ")}` : ""} Ends with: ${o.endState}`
    : `${o.title ? `「${o.title}」` : ""}目标：${o.goal}；关键事件：${o.events.map((e, i) => `${i + 1}. ${e}`).join(" ")}${hooks.length ? `；伏笔：${hooks.join("；")}` : ""}；章末：${o.endState}`;
}

export function assembleContext(q: Queries, r: ContextRequest): Pack {
  const { entities } = q.facts(r.bookId);
  const of = <K extends Kind>(kind: K) => entities.filter((e): e is Extract<Entity, { kind: K }> => e.kind === kind);
  const characters = of("character"), nameOf = new Map(characters.map((c) => [c.id, c.body.name]));
  const previous = r.chapter > 1 ? q.chapterRow(r.bookId, r.chapter - 1) : undefined;
  const focus = new Set([...(r.characterIds ?? []), ...characters.filter((c) => `${r.query}${previous?.text ?? ""}`.includes(c.body.name)).map((c) => c.id)]);
  const chunks: Chunk[] = [], en = r.language === "en-zh";
  const terms = en ? glossary(q, r.bookId) : [];
  const tr = (zh: string) => { const t = en ? q.localization(sha256(zh)) : undefined; return t !== undefined && !lostNames(zh, t, terms).length ? t : zh; };
  const add = (section: Section, e: Entity, label: string, text: string, isProtected: boolean, chapter?: number, archived = false) =>
    chunks.push({ section, label, text, protected: isProtected, citation: entityCitation(e, label), ...(chapter === undefined ? {} : { chapter }), ...(archived && !isProtected ? { archived } : {}) });

  const ranges = new Map(of("setting").flatMap((s) => { const n = /^volume-(\d+)$/.exec(s.id), range = n ? volumeRange(s.body) : undefined; return n && range ? [[Number(n[1]), range] as const] : []; }));
  const recaps = of("summary").flatMap((s) => { const v = recapVolume(s.id), range = v === undefined ? undefined : ranges.get(v); return v !== undefined && range && range[1] < r.chapter ? [{ s, v, range }] : []; }).sort((a, b) => a.v - b.v);
  const folded = (chapter: number) => recaps.some(({ range }) => range[0] <= chapter && chapter <= range[1]), latest = recaps.at(-1);
  const live = latest && [r.query, latest.s.body.events, latest.s.body.changes, previous?.text ?? "",
    ...of("summary").filter((s) => recapVolume(s.id) === undefined && s.body.chapter > latest.range[1]).map((s) => `${s.body.events}${s.body.changes}`),
    ...of("outline").filter((o) => o.body.chapter === r.chapter || o.body.chapter === r.chapter + 1).map((o) => outlineText(o.body))].join("\n");
  const asleep = (name: string | undefined) => live !== undefined && name !== undefined && !live.includes(name);

  for (const s of of("setting")) {
    if (OUTLINE_LAYER_CARDS.includes(s.id)) continue;
    if (s.id === CARD_IDS.style) { add("文风", s, "文风卡", tr(s.body.body), true); continue; }
    const range = volumeRange(s.body), core = s.id === "brief" || s.id === "rules";
    if (range && !(range[0] <= r.chapter && r.chapter <= range[1])) continue;
    add(core ? "全书设定" : range ? "当前分卷" : "其他设定", s, `设定「${s.body.title}」`, `「${s.body.title}」${tr(s.body.body)}`, core || !!range);
  }
  for (const o of of("outline")) {
    const section = o.id === outlineId(r.chapter) ? "本章章纲" : o.id === outlineId(r.chapter + 1) ? "下一章章纲" : undefined;
    if (section) add(section, o, `第 ${o.body.chapter} 章章纲`, outlineText(o.body, en), true);
  }
  for (const c of characters) {
    const parts = focus.has(c.id) ? noteParts(c.body.notes) : [];
    add("人物", c, `人物「${c.body.name}」${focus.has(c.id) ? "" : "（简况）"}`, `${c.id}「${c.body.name}」${tr(c.body.traits.join("、"))}${parts.map((part, i) => (part ? `${en ? ". " : "。"}${i ? (en ? "Now: " : "近况：") : ""}${tr(part)}` : "")).join("")}`, focus.has(c.id), undefined, asleep(c.body.name));
  }
  const knowledge = of("knowledge");
  for (const s of of("secret")) {
    const knows = knowledge.filter((k) => k.body.secretId === s.id);
    const who = knows.map((k) => nameOf.get(k.body.characterId)).join("、") || (en ? "nobody" : "无人");
    add("秘密与知情范围", s, `秘密 ${s.id}`, en ? `${s.id}: ${tr(s.body.description)} (known by: ${who}. Nobody else knows, and they must not act or speak as if they did)`
      : `${s.id}：${s.body.description}（知情：${who}；其余角色不知道，不能在言行中表现出知道）`, true);
  }
  for (const h of of("hook")) {
    if (h.body.status === "resolved" || h.body.status === "superseded") continue;
    const due = h.body.dueByChapter, when = due === null ? "没有期限" : due < r.chapter ? `应在第 ${due} 章前回收，已逾期` : due === r.chapter ? "本章到期" : `第 ${due} 章前回收`;
    const whenEn = due === null ? "no deadline" : due < r.chapter ? `OVERDUE, was due by chapter ${due}` : due === r.chapter ? "due in this chapter" : `resolve by chapter ${due}`;
    add("未回收的伏笔", h, `伏笔 ${h.id}`, en ? `${h.id}: ${tr(h.body.description)} (${h.body.status}; ${whenEn}${h.body.note ? `; ${tr(h.body.note)}` : ""})` : `${h.id}：${h.body.description}（${h.body.status === "progressing" ? "推进中" : h.body.status === "deferred" ? "已延期" : "未推进"}，${when}${h.body.note ? `；${h.body.note}` : ""}）`, true);
  }
  for (const i of of("item")) {
    const holder = i.body.holderId;
    add("物品", i, `物品「${i.body.name}」`, en ? `${i.id}「${i.body.name}」 ${holder ? `held by ${nameOf.get(holder)}` : "held by nobody"}` : `${i.id}「${i.body.name}」${holder ? `在${nameOf.get(holder)}手里` : "无人持有"}`, holder !== null && focus.has(holder), undefined, asleep(i.body.name) && (holder === null || asleep(nameOf.get(holder))));
  }
  for (const f of of("fact")) {
    if (f.body.untilChapter !== null && f.body.untilChapter < r.chapter) continue;
    add("已确立的事实", f, `事实 ${f.id}`, en ? `${f.id}: ${tr(factText(f.body))} (since chapter ${f.body.fromChapter})` : `${f.id}：${factText(f.body)}（第 ${f.body.fromChapter} 章起）`, false, f.body.fromChapter, folded(f.body.fromChapter));
  }
  for (const e of of("event")) add("时间线", e, `事件 ${e.id}`, en ? `Day ${e.body.day} (chapter ${e.body.chapter}${e.body.flashback ? ", flashback" : ""}): ${tr(e.body.description)}`
    : `第 ${e.body.day} 天（第 ${e.body.chapter} 章${e.body.flashback ? "，回忆" : ""}）：${e.body.description}`, e.body.chapter === r.chapter - 1 && !e.body.flashback, e.body.chapter, folded(e.body.chapter));
  for (const { s, v, range } of recaps) add("往卷回顾", s, `第 ${v} 卷回顾`, en ? `Volume ${v} (chapters ${range[0]}-${range[1]}): ${tr(s.body.events)}${s.body.changes ? ` By the end: ${tr(s.body.changes)}` : ""}`
    : `第 ${v} 卷（第 ${range[0]}–${range[1]} 章）：${s.body.events}${s.body.changes ? `；卷末：${s.body.changes}` : ""}`, v === latest!.v, range[1]);
  for (const s of of("summary")) if (recapVolume(s.id) === undefined) add("前情提要", s, `第 ${s.body.chapter} 章摘要`, en ? `Chapter ${s.body.chapter}: ${tr(s.body.events)}${s.body.changes ? ` Changes: ${tr(s.body.changes)}` : ""}`
    : `第 ${s.body.chapter} 章：${s.body.events}${s.body.changes ? `；变化：${s.body.changes}` : ""}`, s.body.chapter === r.chapter - 1, s.body.chapter, folded(s.body.chapter));

  for (const { number } of q.chapters(r.bookId)) {
    if (number >= r.chapter) continue;
    const row = q.chapterRow(r.bookId, number)!, citation: Citation = { source: "chapter", id: String(number), version: row.rev, hash: sha256(row.text!), label: `第 ${number} 章「${row.title}」` };
    const body = number === r.chapter - 1 ? row.text!.slice(0, -TAIL) : row.text!;
    if (number === r.chapter - 1) chunks.push({ section: "上一章结尾", label: `${citation.label}结尾`, text: row.text!.slice(-TAIL), protected: true, citation });
    for (const p of passages(body)) chunks.push({ section: "旧章节片段", label: `${citation.label}片段`, text: `（第 ${number} 章）${p}`, protected: false, citation, chapter: number, searchedOnly: true });
  }
  for (const ref of q.references(r.bookId)) {
    const citation: Citation = { source: "reference", id: ref.id, version: ref.version, hash: sha256(ref.text), label: `资料「${ref.title}」` };
    for (const p of passages(ref.text)) chunks.push({ section: "参考资料", label: citation.label, text: `（${ref.title}）${p}`, protected: false, citation, searchedOnly: true });
  }

  const optional = chunks.filter((c) => !c.protected), query = `${r.query}\n${(r.needs ?? []).join("\n")}`;
  const names = [...nameOf.values(), ...of("item").map((i) => i.body.name), ...of("setting").flatMap((s) => [s.body.title, ...s.body.keywords])].filter((n) => n.length > 1 && query.includes(n));
  const hits = (c: Chunk) => names.filter((n) => c.text.includes(n)).length;
  const exact = optional.map((c, i) => [i, hits(c)] as const).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).map(([i]) => i);
  const searched = fullText(optional.map((c) => c.text), query);
  const recent = optional.map((c, i) => [i, c] as const).filter(([, c]) => !c.searchedOnly && !c.archived).sort((a, b) => (b[1].chapter ?? 0) - (a[1].chapter ?? 0)).map(([i]) => i);
  let found = 0, woken = 0;
  const most = r.maxPassages ?? DEFAULT_TUNING.maxPassages;
  const ranked = fuse([exact, searched, recent]).map((i) => optional[i]!).filter((c) => (!c.searchedOnly || ++found <= most) && (!c.archived || ++woken <= most));

  const cost = (c: Chunk) => estimateTokens(c.text) + 4, omitted: string[] = [];
  let chosen = chunks.filter((c) => c.protected), tokens = chosen.reduce((n, c) => n + cost(c), 0);
  const spare = [
    ...of("secret").filter((s) => focus.size > 0 && !query.includes(s.id) && !knowledge.some((k) => k.body.secretId === s.id && focus.has(k.body.characterId))).map((s) => `secret/${s.id}`),
    ...of("hook").filter((h) => !query.includes(h.id) && (h.body.dueByChapter ?? Infinity) > r.chapter + 3).sort((a, b) => (b.body.dueByChapter ?? Infinity) - (a.body.dueByChapter ?? Infinity) || a.id.localeCompare(b.id)).map((h) => `hook/${h.id}`),
  ];
  for (const id of spare) {
    const c = chosen.find((x) => x.citation.source === "entity" && x.citation.id === id);
    if (tokens <= r.budget || !c) continue;
    chosen = chosen.filter((x) => x !== c); tokens -= cost(c); omitted.push(c.label);
  }
  if (tokens > r.budget) {
    const largest = [...chosen].sort((a, b) => cost(b) - cost(a)).slice(0, 3).map((c) => `${c.label} ${cost(c)}`).join("，");
    throw new ContextError(`必须给模型看的内容约 ${tokens} token，超过上下文上限 ${r.budget}。请精简设定或调高上限。最大的几项：${largest}`);
  }
  for (const c of [...ranked.filter((c) => !c.searchedOnly), ...ranked.filter((c) => c.searchedOnly)]) {
    if (tokens + cost(c) <= r.budget) { chosen.push(c); tokens += cost(c); } else omitted.push(c.label);
  }

  const all = chunks.map((c) => c.text).join("\n");
  const gaps = [...new Set(r.needs ?? [])].filter((n) => !all.includes(n));
  const seen = new Set<string>();
  return {
    text: SECTIONS.flatMap((s) => { const own = chosen.filter((c) => c.section === s).sort((a, b) => (s === "往卷回顾" ? (a.chapter ?? 0) - (b.chapter ?? 0) : 0)); return own.length ? [`## ${en ? ENGLISH[s] : s}\n${own.map((c) => (s === "上一章结尾" ? c.text : `- ${c.text}`)).join("\n")}`] : []; }).join("\n\n"),
    tokens, budget: r.budget, gaps, omitted: [...new Set(omitted)], archived: chunks.filter((c) => c.archived && !ranked.includes(c)).length,
    citations: chosen.map((c) => c.citation).filter((c) => { const k = `${c.source}/${c.id}`; return !seen.has(k) && !!seen.add(k); }),
    included: chosen.map((c) => ({ label: c.label, protected: c.protected })),
  };
}
