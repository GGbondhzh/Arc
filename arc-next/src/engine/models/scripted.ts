import type { Cast, Frame } from "../steps/foundation.ts";
import { paragraphs, type ChapterPlan, type Edits } from "../steps/prompts.ts";
import type { Extraction } from "../steps/extraction.ts";
import type { Backend, ModelRequest } from "./types.ts";
import { ModelError } from "./errors.ts";
import { estimateTokens, type Ledger, type Usage } from "./ledger.ts";

const FRAME = (chapters: number): Frame => ({
  premise: "渡口少年林烬拾到一张旧海图，必须在潮期结束前找到沉船，否则渡口将被收走。",
  conflict: "林烬要保住渡口，商会要抹掉沉船的证据；而沉船正是商会当年亲手凿沉的。",
  readerContract: "每次靠近真相，都要付出一件看得见的东西。", ending: "林烬公开海图，渡口保住，他自己再也不能出海。",
  rules: ["潮期每月只有三天，错过要等下一月", "海图沾水后字迹只显一刻钟", "全书用林烬的有限视角"],
  settings: [{ id: "ferry", title: "老渡口", body: "三条旧船，一盏风灯，账房欠着商会二百两。", keywords: ["渡口"] }, { id: "guild", title: "潮信商会", body: "掌握沿岸船契，会长姓莫。", keywords: ["商会"] }],
  volumes: [{ title: "潮起", fromChapter: 1, toChapter: Math.ceil(chapters / 2), goal: "找到沉船的位置", endState: "林烬失去了渡口的船契" }, { title: "沉钟", fromChapter: Math.ceil(chapters / 2) + 1, toChapter: chapters, goal: "让真相公开", endState: "商会解散" }],
});
const CAST: Cast = {
  characters: [
    { id: "linjin", name: "林烬", traits: ["谨慎", "水性极好"], notes: "想保住父亲留下的渡口，不肯求人。" },
    { id: "suwan", name: "苏晚", traits: ["直率", "识古字"], notes: "商会账房之女，怀疑父亲的死。" },
    { id: "moheng", name: "莫衡", traits: ["温和", "记仇"], notes: "商会会长，当年下令凿船。" },
  ],
  secrets: [{ id: "sunk_ship", description: "沉船是商会自己凿沉的", knownBy: ["moheng"] }],
  items: [{ id: "chart", name: "旧海图", holderId: "linjin" }],
  hooks: [{ id: "old_map", description: "海图缺掉的一角在谁手里", dueByChapter: 3 }, { id: "bell", description: "退潮时水下为什么有钟声", dueByChapter: null }],
};
const KEY = (n: number) => ({
  meet: n === 1 ? "驿卒阿成把一封没有署名的信塞进他手里。" : "阿成隔着雾朝他点了点头。",
  map: n === 3 ? "苏晚把缺掉的那一角拼了上去，海图终于完整。" : `海图的边缘又显出第${n}道细线。`,
  item: n === 2 ? "林烬把旧海图交到苏晚手上。" : "风灯晃了一下，又稳住了。",
  secret: n === 3 ? "“船是商会自己凿沉的。”苏晚一字一字地说。" : "没有人提起那条沉船。",
});
const FILL = ["潮水贴着石阶往上爬，木桩发出闷响。", "他数了三遍缆绳，才肯松手。", "远处有人收网，网里只有碎贝壳。", "雾散开一线，露出对岸的灯。", "他把湿透的袖口拧干，没有说话。", "船板下传来一声很轻的钟响。", "她低头看账本，指尖停在最后一行。", "风从堂口穿过去，吹灭了半截蜡烛。"];
function prose(n: number, chars: number): string {
  const k = KEY(n), lines = [`第${n}天清晨，林烬推开了渡口的门。`, k.meet, k.map, k.item, k.secret];
  for (let i = n; lines.join("").length < chars; i++) lines.splice(lines.length - 1, 0, FILL[i % FILL.length]!);
  return lines.reduce<string[]>((ps, l, i) => { if (i % 4 === 0) ps.push(l); else ps[ps.length - 1] += l; return ps; }, []).join("\n\n");
}
const PLAN = (n: number): ChapterPlan => ({
  title: ["潮期第一天", "缺角", "凿船的人"][n - 1] ?? `潮声之${n}`, goal: "让林烬离沉船更近一步",
  scenes: [{ place: "老渡口，清晨", characterIds: ["linjin"], objective: "看懂海图", obstacle: "字迹只显一刻钟", turn: "多出一道细线" }, { place: "账房", characterIds: ["linjin", "suwan"], objective: "说动苏晚", obstacle: "她不信任他", turn: "两人各退一步" }],
  hooks: n <= 3 ? [{ id: "old_map", action: n === 3 ? "resolve" : "advance", how: "海图显出新的线" }] : [{ id: "bell", action: "mention", how: "钟声又响" }],
  endState: "林烬不能再装作不知道", needs: n === 1 ? ["潮信表"] : [], avoid: ["不能让莫衡露出马脚"],
});
const EXTRACT = (n: number): Extraction => {
  const k = KEY(n), ops: Extraction["ops"] = [{ op: "event.add", id: `day-${n}`, day: n, description: `渡口第 ${n} 天`, flashback: false, quote: `第${n}天清晨，林烬推开了渡口的门。` }];
  if (n === 1) ops.push({ op: "character.new", id: "acheng", name: "阿成", traits: ["话少"], notes: "驿卒，送来匿名信。", quote: k.meet }, { op: "hook.plant", id: "letter", description: "匿名信是谁写的", dueByChapter: 8, quote: k.meet });
  if (n < 3) ops.push({ op: "hook.advance", id: "old_map", note: `显出第 ${n} 道线`, quote: k.map });
  if (n === 2) ops.push({ op: "item.move", id: "chart", holderId: "suwan", quote: k.item });
  if (n === 3) ops.push({ op: "hook.resolve", id: "old_map", note: "缺角一直在苏晚手里", quote: k.map }, { op: "knowledge.learn", characterId: "suwan", secretId: "sunk_ship", quote: k.secret }, { op: "knowledge.learn", characterId: "linjin", secretId: "sunk_ship", quote: k.secret });
  return { ops, uses: n === 1 ? [{ characterId: "linjin", itemId: "chart", quote: k.map }] : [], reveals: n === 3 ? [{ characterId: "suwan", secretId: "sunk_ship", quote: k.secret }] : [], summary: { events: `第 ${n} 天，林烬继续追查海图。`, changes: n === 2 ? "海图到了苏晚手里。" : "" } };
};

const MARKET = (prompt: string) => {
  const sources = [...prompt.matchAll(/【资料 (S\d+)】[^\n]*\n([^\n]+)/g)].map((m) => ({ key: m[1]!, quote: m[2]!.trim().slice(0, 30) }));
  const evidence = sources.map((x, i) => ({ id: `E${i + 1}`, source: x.key, quote: x.quote, window: null }));
  const interpretations = evidence.length ? [{ id: "I1", cites: evidence.map((e) => e.id).slice(0, 2), claim: "这类题材的读者在意开篇就给出的明确承诺", confidence: "low", alternative: "也可能只是近期推荐位带来的短期热度" }] : [];
  const cites = interpretations.length ? ["I1"] : [];
  return {
    evidence, interpretations,
    recommendations: [
      { id: "R1", cites, direction: "小人物卷入旧案，每卷揭开一层真相", mechanism: "信息差：读者比主角早一步知道危险", counterSignal: "读者评论集中抱怨节奏慢", saturationRisk: "旧案题材常见，要靠独特的规则设定区分", avoid: ["照搬别人的开篇场景"] },
      { id: "R2", cites, direction: "以一门手艺为线索的群像悬疑", mechanism: "手艺细节带来的真实感和破案爽点", counterSignal: "手艺描写被跳读", saturationRisk: "容易写成说明文", avoid: ["堆砌专业术语"] },
    ],
    gaps: ["看不到落榜作品的数量，无法判断这个方向的成功率"],
    questions: ["你更想写单主角还是群像？"],
    cards: { positioning: "面向喜欢解谜的读者，承诺每卷揭开一层真相", tropes: "可用：小人物逆袭、旧案重查；避开：天降系统", structure: "每卷三段：起案、追查、反转；每三章至少一个钩子", style: "短句为主，冷静克制，用对话推进线索" },
  };
};

const WORKS = (prompt: string) => {
  const body = prompt.split(/【样本】[^\n]*\n/)[1] ?? "";
  const lines = body.split(/\n+/).map((l) => l.trim()).filter((l) => l.length >= 6 && !l.startsWith("第") && !l.startsWith("【") && !l.startsWith("请写") && !l.startsWith("-"));
  const quote = (n: number) => (lines[n % Math.max(1, lines.length)] ?? "").split(/[。！？]/)[0]!.slice(0, 30);
  return {
    style: "第三人称近距离跟着主角走。短句多，动作和对话推着场景走，少用形容词；情绪不直接说出来，落在手上的小动作里。",
    structure: "开篇第一章就让主角撞上麻烦；每章两到三个场景，章末停在一个没解决的问题上；大约每五章一次小的翻转。",
    world: "沿海渡口小城，潮期决定一切买卖。商会掌握渡契，渡口人靠潮信表吃饭。名词：潮信表（记录潮期的册子）；渡契（过渡的凭证）。",
    evidence: [{ card: "style", quote: quote(0), point: "短句和动作开场" }, { card: "structure", quote: quote(1), point: "麻烦来得早" }, { card: "world", quote: quote(2), point: "潮期和渡口的规矩" }],
    gaps: ["样本里看不出全书的结局是怎么收的"],
  };
};

export function scriptedAnswer(r: ModelRequest): { text: string; structured?: unknown } {
  const n = Number(/【本章】第 (\d+) 章/.exec(r.prompt)?.[1] ?? 0), target = Number(/目标 (\d+) 字/.exec(r.prompt)?.[1] ?? 1000);
  const json = (structured: unknown) => ({ text: JSON.stringify(structured), structured });
  switch (r.purpose) {
    case "foundation.frame": return json(FRAME(Number(/全书约 (\d+) 章/.exec(r.prompt)?.[1] ?? 10)));
    case "foundation.cast": return json(CAST);
    case "outline": {
      const [, a, b] = /请为第 (\d+) 到第 (\d+) 章/.exec(r.prompt) ?? ["", "1", "1"];
      return json({ chapters: Array.from({ length: Number(b) - Number(a) + 1 }, (_, i) => Number(a) + i).map((chapter) => ({
        chapter, title: `潮声之${chapter}`, goal: `林烬在第 ${chapter} 章离沉船更近一步`, events: [`林烬在渡口发现第 ${chapter} 条线索`, "苏晚帮他认出海图上的古字"],
        hooks: chapter % 2 === 0 ? [{ id: "bell", action: "advance", how: "退潮时又听见钟声" }] : [], endState: `林烬拿到第 ${chapter} 条线索` })) });
    }
    case "recap": {
      const [, v] = /【本卷】第 (\d+) 卷/.exec(r.prompt) ?? ["", "1"], names = /【本卷反复出现的人物】(.+)/.exec(r.prompt)?.[1] ?? "";
      return json({ events: `第 ${v} 卷：${names}在渡口追查海图，找到沉船的位置。`, changes: `第 ${v} 卷末，海图在苏晚手里。` });
    }
    case "plan": return json(PLAN(n));
    case "draft": return { text: prose(n, n === 2 ? target * 0.5 : target) };
    case "revise": {
      const old = paragraphs(r.prompt.split(/【正文】每段前是段号和字数|\[Text\] Each paragraph/)[1] ?? "").filter((l) => /^\[\d+\|/.test(l)).length, next = paragraphs(prose(n, target));
      const edits: Edits["edits"] = Array.from({ length: old }, (_, i) => ({ paragraph: i + 1, text: i < old - 1 ? next[i] ?? "" : next.slice(i).join("\n\n") }));
      return json({ edits });
    }
    case "localize": return json({ items: [...r.prompt.matchAll(/<note n="(\d+)">([\s\S]*?)<\/note>/g)].map((m) => ({ n: Number(m[1]), en: `EN ${m[2]}` })) });
    case "review.character": return json({ checks: [{ fact: "character/linjin", verdict: "ok", severity: "note", note: "林烬谨慎，行动一致", quote: "林烬推开了渡口的门" }] });
    case "review.style": return json({ checks: [{ fact: null, verdict: "problem", severity: "note", note: "开头两章句式相同", quote: "林烬推开了渡口的门" }, { fact: null, verdict: "problem", severity: "should_fix", note: "引文不存在，应作废", quote: "这句话不在正文里面" }] });
    case "review.hook": case "review.timeline": return json({ checks: [] });
    case "extract": return json(EXTRACT(n));
    case "market": return json(MARKET(r.prompt));
    case "works": return json(WORKS(r.prompt));
    default: throw new ModelError("FAILED", `脚本模型没有准备 ${r.purpose} 的回答`);
  }
}

export function createScripted(options: { ledger: Ledger; answer?: (r: ModelRequest) => { text: string; structured?: unknown }; onSend?: (r: ModelRequest) => void; delayMs?: number }): Backend {
  const estimate = (r: ModelRequest) => estimateTokens(r.system) + estimateTokens(r.prompt) + r.maxOutputTokens;
  return {
    name: "scripted", estimate,
    call: async (r) => {
      const worst = estimate(r), id = options.ledger.reserve("scripted", r.purpose, worst);
      options.onSend?.(r);
      if (options.delayMs) await new Promise<void>((resolve) => { const t = setTimeout(resolve, options.delayMs); r.signal?.addEventListener("abort", () => { clearTimeout(t); resolve(); }, { once: true }); });
      if (r.signal?.aborted) { options.ledger.unknown(id, "CANCELLED"); throw new ModelError("CANCELLED", "已取消", { outcomeUnknown: true, charged: worst }); }
      try {
        const a = (options.answer ?? scriptedAnswer)(r);
        const usage: Usage = { input: estimateTokens(r.system + r.prompt), output: estimateTokens(a.text), cacheWrite: 0, cacheRead: 0 };
        options.ledger.settle(id, usage, options.delayMs ?? 0, "ok");
        return { ...a, usage, durationMs: options.delayMs ?? 0, turns: 1, model: "scripted" };
      } catch (error) {
        if (error instanceof ModelError && error.outcomeUnknown) options.ledger.unknown(id, error.code);
        else if (error instanceof ModelError && error.charged) options.ledger.settle(id, { input: error.charged, output: 0, cacheWrite: 0, cacheRead: 0 }, 0, error.code);
        else options.ledger.release(id, "refused");
        throw error;
      }
    },
  };
}
