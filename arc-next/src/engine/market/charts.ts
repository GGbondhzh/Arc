import type { MarketEntry } from "../../shared/ipc.ts";
import { ArcError } from "../errors.ts";
import { decodeEntities } from "./page.ts";

export interface ChartParse { entries: MarketEntry[]; windowEnd: string | null; text: string; notes: string[] }
export interface ChartVariant { id: string; label: string; url: string }
export interface Chart { id: string; platform: string; name: string; url: string; note: string; variants?: readonly ChartVariant[]; parse: (html: string, variant: ChartVariant | null) => ChartParse }

const clean = (html: string) => decodeEntities(html.replace(/<[^>]+>/g, " ")).replace(/[\uE000-\uF8FF]/g, "").replace(/\s+/g, " ").trim();
const first = (re: RegExp, html: string) => { const m = re.exec(html); return m?.[1] === undefined ? null : clean(m[1]) || null; };
const entry = (e: Partial<MarketEntry> & { title: string }): MarketEntry => ({ rank: null, author: null, category: null, words: null, metric: null, blurb: null, ...e });
const split = (html: string, marker: RegExp) => { const at = [...html.matchAll(marker)].map((m) => m.index); return at.map((start, i) => html.slice(start, at[i + 1] ?? html.length)); };
const summary = (entries: readonly MarketEntry[]) => entries.map((e) => [e.rank === null ? "" : `${e.rank}.`, e.title, e.author, e.category, e.words, e.metric].filter(Boolean).join("｜")).join("\n");

export function parseZongheng(html: string): ChartParse {
  const entries: MarketEntry[] = [];
  for (const block of split(html, /<section class="zh-modules-rank[ "]/g)) {
    const books = split(block, /<div data-id="\d+" class="zh-modules-rank-book/g);
    const unit = books[0] ? first(/<em[^>]*>[\d.]+<\/em><\/span>\s*<span[^>]*>([^<]{1,6})<\/span>/, books[0]) : null;
    if (!unit || /字/.test(unit)) continue;
    books.forEach((b, i) => {
      const title = first(/<a title="([^"]+)"/, b), value = first(/rank-content-default__rank-text"[^>]*>([\d.,]+)</, b);
      if (!title || !value) return;
      entries.push(entry({ rank: i + 1, title, author: i === 0 ? first(/rank-content-default__right-slot"[^>]*><a[^>]*>([^<]+)<\/a>/, b) : null, category: `按${unit}排`, metric: `${value} ${unit}` }));
    });
  }
  return { entries, windowEnd: null, text: summary(entries), notes: ["纵横榜单页没有写统计截止时间"] };
}

export function parseQimao(html: string): ChartParse {
  const entries = split(html, /<li class="rank-list-item"/g).flatMap((li, i): MarketEntry[] => {
    const title = first(/class="s-book-title"[^>]*>([^<]+)</, li);
    if (!title) return [];
    const info = /<span class="s-book-info[^"]*"[^>]*>([\s\S]*?)<\/span>/.exec(li)?.[1] ?? "";
    const links = [...info.matchAll(/<a[^>]*>([^<]+)<\/a>/g)].map((m) => clean(m[1]!)), ems = [...info.matchAll(/<em[^>]*>([^<]+)<\/em>/g)].map((m) => clean(m[1]!));
    const heat = /rank-num"[^>]*>([\d.]+)<\/em>\s*<em class="rank-unit"[^>]*>([^<]*)<\/em>\s*<em[^>]*>([^<]+)<\/em>/.exec(li);
    return [entry({
      rank: Number(first(/class="rank-number[^"]*"[^>]*>(\d+)</, li) ?? i + 1), title, author: links[0] ?? null, category: links.slice(1).join("·") || null,
      words: [ems.find((e) => /连载|完结/.test(e)), ems.find((e) => /字$/.test(e))].filter(Boolean).join(" ") || null,
      metric: heat ? `${heat[1]}${heat[2]} ${clean(heat[3]!)}` : null, blurb: first(/class="s-book-intro"[^>]*>([\s\S]*?)<\/span>/, li)?.slice(0, 120) ?? null,
    })];
  });
  const rule = first(/(基于[^<]{2,30}排行)/, html);
  return { entries, windowEnd: null, text: [rule, summary(entries)].filter(Boolean).join("\n"), notes: rule ? [`七猫说明：${rule}`] : [] };
}

export function parseFanqie(html: string, variant: ChartVariant | null): ChartParse {
  const windowEnd = first(/统计时间截止至(?:<!-- -->)?([^<]+)</, html);
  const rules = [...html.matchAll(/<div class="item"><p>([\s\S]*?)<\/div>/g)].map((m) => clean(m[1]!.replace(/<\/p><p>/g, "；"))).filter(Boolean);
  const entries = split(html, /<div class="rank-book-item">/g).flatMap((item, i): MarketEntry[] => {
    const reading = first(/book-item-count">在读：(?:<!-- -->)?([^<]+)</, item);
    if (!reading) return [];
    const status = first(/book-item-footer-status">([^<]+)</, item);
    return [entry({ rank: Number(first(/book-item-index"><h1>(\d+)</, item) ?? i + 1), title: "", category: variant?.label ?? null, words: status, metric: `在读 ${reading}` })];
  });
  return {
    entries, windowEnd,
    text: [...rules, `统计时间截止至 ${windowEnd ?? "未写明"}`, summary(entries)].join("\n"),
    notes: ["番茄用特殊字体隐藏了书名、作者和简介，Arc 不会破解，只读了名次、状态和在读人数；需要书名请从浏览器复制"],
  };
}

export function parseJinjiang(html: string): ChartParse {
  const at = html.indexOf("序号");
  const entries = at < 0 ? [] : split(html.slice(at), /<tr\b/g).flatMap((raw): MarketEntry[] => {
    const blurb = first(/rel="([^"]{1,400})/, raw.replace(/<br\s*\/?>/gi, " ")), row = raw.replace(/\s(rel|data-recommendInfo)=(["'])[\s\S]*?\2/g, "");
    const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)(?=<td\b|<\/tr>|$)/g)].map((m) => clean(m[1]!));
    const rank = Number(cells[0]);
    if (!Number.isInteger(rank) || rank < 1 || cells.length < 7) return [];
    return [entry({ rank, author: cells[1] || null, title: cells[2] ?? "", category: cells[3] || null, words: [cells[4], cells[5] ? `${cells[5]}字` : ""].filter(Boolean).join(" ") || null, metric: cells[6] ? `积分 ${cells[6]}` : null, blurb: blurb?.slice(0, 120) ?? null })];
  });
  return { entries, windowEnd: null, text: summary(entries), notes: ["晋江月榜按作品积分排序，页面没有写统计截止时间"] };
}

const FANQIE_CATEGORIES: Record<"male" | "female", Array<[string, string]>> = {
  male: [["1141", "西方奇幻"], ["1140", "东方仙侠"], ["8", "科幻末世"], ["261", "都市日常"], ["124", "都市修真"], ["1014", "都市高武"], ["273", "历史古代"], ["27", "战神赘婿"], ["263", "都市种田"], ["258", "传统玄幻"], ["272", "历史脑洞"], ["539", "悬疑脑洞"], ["262", "都市脑洞"], ["257", "玄幻脑洞"], ["751", "悬疑灵异"], ["504", "抗战谍战"], ["746", "游戏体育"], ["718", "动漫衍生"], ["1016", "男频衍生"]],
  female: [["1139", "古风世情"], ["8", "科幻末世"], ["746", "游戏体育"], ["1015", "女频衍生"], ["248", "玄幻言情"], ["23", "种田"], ["79", "年代"], ["267", "现言脑洞"], ["246", "宫斗宅斗"], ["539", "悬疑脑洞"], ["253", "古言脑洞"], ["24", "快穿"], ["749", "青春甜宠"], ["745", "星光璀璨"], ["747", "女频悬疑"], ["750", "职场婚恋"], ["748", "豪门总裁"], ["1017", "民国言情"]],
};
const fanqie = (gender: "male" | "female", board: "read" | "new"): Chart => {
  const code = `${gender === "male" ? 1 : 0}_${board === "read" ? 2 : 1}`, name = `${gender === "male" ? "男频" : "女频"}${board === "read" ? "阅读榜" : "新书榜"}`;
  return {
    id: `fanqie-${gender}-${board}`, platform: "番茄", name, url: "https://fanqienovel.com/rank",
    note: board === "read" ? "按在读人数排，30 万字以上；书名被网站隐藏，只读名次和在读人数" : "按在读人数排，30 万字以下的新书；书名被网站隐藏，只读名次和在读人数",
    variants: FANQIE_CATEGORIES[gender].map(([id, label]) => ({ id, label, url: `https://fanqienovel.com/rank/${code}_${id}` })),
    parse: parseFanqie,
  };
};

export const CHARTS: readonly Chart[] = [
  { id: "zongheng-default", platform: "纵横", name: "人气榜单", url: "https://www.zongheng.com/rank", note: "月票、点击、推荐等榜的前十名，书名和票数都是明文", parse: parseZongheng },
  { id: "qimao-boy-hot", platform: "七猫", name: "男生大热榜", url: "https://www.qimao.com/paihang", note: "按昨日热度排，有书名、作者、分类、字数和简介", parse: parseQimao },
  fanqie("male", "read"), fanqie("male", "new"), fanqie("female", "read"), fanqie("female", "new"),
  { id: "jinjiang-month", platform: "晋江", name: "月度排行榜", url: "https://www.jjwxc.net/topten.php?orderstr=5", note: "按作品积分排，有书名、作者、类型、字数和简介", parse: parseJinjiang },
];

export function chartById(id: string, variantId: string | null): { chart: Chart; variant: ChartVariant | null; key: string; url: string; label: string } {
  const chart = CHARTS.find((c) => c.id === id);
  if (!chart) throw new ArcError("NOT_FOUND", "没有这个榜单");
  if (!chart.variants) return { chart, variant: null, key: chart.id, url: chart.url, label: chart.name };
  const variant = chart.variants.find((v) => v.id === variantId);
  if (!variant) throw new ArcError("INVALID", `请选择${chart.platform}${chart.name}的分类`);
  return { chart, variant, key: `${chart.id}:${variant.id}`, url: variant.url, label: `${chart.name}·${variant.label}` };
}
