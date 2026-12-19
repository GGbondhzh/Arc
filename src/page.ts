import { isIP } from "node:net";
import { RadarError } from "./errors.ts";

export type Fetch = (url: string, init: { headers: Record<string, string>; redirect: "follow"; signal: AbortSignal }) => Promise<Response>;

export const USER_AGENT = "Mozilla/5.0 (compatible; ArcNext/0.1; single page opened by the author)";
const PAGE_LIMIT = 4_000_000, TEXT_LIMIT = 30_000, TIMEOUT_MS = 15_000;
const CHALLENGE = [/probe\.js/i, /captcha/i, /验证码/, /人机验证/, /安全验证/, /acw_sc__v2/i, /_waf_/i, /cf-chl/i, /challenge-platform/i, /请开启\s*JavaScript/i, /enable javascript/i];
const PRIVATE_USE = /[\uE000-\uF8FF]/g;

export const needsPaste = (message: string, reason: string) => new RadarError("CONFLICT", message, { needsPaste: true, reason });

export function checkPublicUrl(raw: string): URL {
  let url: URL;
  try { url = new URL(raw); } catch { throw new RadarError("INVALID", "链接格式不对"); }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new RadarError("INVALID", "只支持 http 或 https 链接");
  if (url.username || url.password) throw new RadarError("INVALID", "链接里不能带账号密码");
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || !host.includes(".") && isIP(host) === 0) throw new RadarError("INVALID", "只能打开公开网站的页面");
  if (isIP(host) && privateAddress(host)) throw new RadarError("INVALID", "只能打开公开网站的页面");
  url.hash = "";
  return url;
}

function privateAddress(ip: string): boolean {
  if (ip.includes(":")) return ip === "::1" || ip === "::" || /^f[cd]/i.test(ip) || /^fe80/i.test(ip) || /^::ffff:/i.test(ip);
  const [a = 0, b = 0] = ip.split(".").map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}

export function robotsAllows(robots: string, path: string): boolean {
  const groups: Array<{ agents: string[]; rules: Array<{ allow: boolean; path: string }> }> = [];
  let current: (typeof groups)[number] | undefined, lastWasAgent = false;
  for (const raw of robots.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim(), m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1]!.toLowerCase(), value = m[2]!.trim();
    if (key === "user-agent") {
      if (!current || !lastWasAgent) { current = { agents: [], rules: [] }; groups.push(current); }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
    } else {
      lastWasAgent = false;
      if (current && (key === "allow" || key === "disallow") && value) current.rules.push({ allow: key === "allow", path: value });
    }
  }
  const mine = groups.filter((g) => g.agents.some((a) => a !== "*" && "arcnext".includes(a)));
  const rules = (mine.length ? mine : groups.filter((g) => g.agents.includes("*"))).flatMap((g) => g.rules);
  let best: { allow: boolean; length: number } | undefined;
  for (const r of rules) {
    const pattern = new RegExp(`^${r.path.split("*").map((p) => p.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*").replace(/\\\$$/, "$")}`);
    if (!pattern.test(path)) continue;
    if (!best || r.path.length > best.length || (r.path.length === best.length && r.allow)) best = { allow: r.allow, length: r.path.length };
  }
  return best?.allow ?? true;
}

async function get(fetcher: Fetch, url: string): Promise<{ status: number; type: string; bytes: Uint8Array; finalUrl: string }> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetcher(url, { headers: { "user-agent": USER_AGENT, accept: "text/html,text/plain;q=0.9,*/*;q=0.5" }, redirect: "follow", signal });
  } catch (error) {
    throw new RadarError("CONFLICT", `没能打开这个页面：${(error as Error).name === "TimeoutError" ? "等了 15 秒没有回应" : "网络连接失败"}`, { needsPaste: true, reason: "network" });
  }
  const length = Number(response.headers.get("content-length") ?? 0);
  if (length > PAGE_LIMIT) throw needsPaste("这个页面太大了，请复制需要的部分粘贴进来", "too_large");
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length > PAGE_LIMIT) throw needsPaste("这个页面太大了，请复制需要的部分粘贴进来", "too_large");
  return { status: response.status, type: response.headers.get("content-type") ?? "", bytes, finalUrl: response.url || url };
}

export function decode(bytes: Uint8Array, type: string): string {
  const declared = /charset=["']?([\w-]+)/i.exec(type)?.[1] ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(new TextDecoder("latin1").decode(bytes.slice(0, 4096)))?.[1] ?? "utf-8";
  const label = /^(gb2312|gbk|gb_2312-80)$/i.test(declared) ? "gb18030" : declared;
  try { return new TextDecoder(label).decode(bytes); } catch { return new TextDecoder("utf-8").decode(bytes); }
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ", middot: "·", hellip: "…", ldquo: "“", rdquo: "”", mdash: "—" };
export const decodeEntities = (text: string) => text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, code: string) => {
  if (code[0] === "#") { const n = code[1]?.toLowerCase() === "x" ? parseInt(code.slice(2), 16) : Number(code.slice(1)); return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ""; }
  return ENTITIES[code.toLowerCase()] ?? all;
});

export function htmlToText(html: string): string {
  return decodeEntities(html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|template|head)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/?(p|div|li|tr|h[1-6]|section|article|ul|ol|dd|dt|table|header|footer)\b[^>]*>/gi, "\n")
    .replace(/<\/t[dh]>/gi, " | ")
    .replace(/<[^>]+>/g, " "))
    .replace(/[ \t\u00a0\u3000]+/g, " ")
    .split("\n").map((l) => l.trim()).filter(Boolean).join("\n");
}

export const challengeLike = (status: number, html: string) =>
  status === 202 || status === 401 || status === 403 || status === 429 || status === 503 || CHALLENGE.some((r) => r.test(html.slice(0, 20_000))) && htmlToText(html).length < 3000;

export interface Page { url: string; html: string; text: string; notes: string[] }

async function checkRobots(fetcher: Fetch, url: URL): Promise<void> {
  const robots = await get(fetcher, `${url.origin}/robots.txt`);
  if (robots.status >= 500 || robots.status === 202 || robots.status === 401 || robots.status === 403 || robots.status === 429) throw needsPaste("这个网站不让程序读取，请在浏览器里打开后复制页面文字粘贴进来", "robots_blocked");
  if (robots.status === 200) {
    const text = decode(robots.bytes, robots.type);
    if (/<html|<script/i.test(text)) throw needsPaste("这个网站不让程序读取，请在浏览器里打开后复制页面文字粘贴进来", "robots_challenge");
    if (!robotsAllows(text, url.pathname + url.search)) throw needsPaste("这个网站不允许程序读取这个页面，请在浏览器里打开后复制页面文字粘贴进来", "robots_disallow");
  }
}

export async function fetchPublicJson(fetcher: Fetch, raw: string): Promise<unknown> {
  const url = checkPublicUrl(raw);
  await checkRobots(fetcher, url);
  const page = await get(fetcher, url.href);
  const body = decode(page.bytes, page.type);
  if (challengeLike(page.status, body)) throw needsPaste("这个接口需要先通过网站的验证，不会绕过", "challenge");
  if (page.status >= 400) throw needsPaste(`网站返回了错误（${page.status}）`, "http");
  checkPublicUrl(page.finalUrl);
  try { return JSON.parse(body) as unknown; } catch { throw needsPaste("返回的内容不是 JSON", "not_json"); }
}

export async function fetchPublicPage(fetcher: Fetch, raw: string): Promise<Page> {
  const url = checkPublicUrl(raw);
  await checkRobots(fetcher, url);
  const page = await get(fetcher, url.href);
  const html = decode(page.bytes, page.type);
  if (challengeLike(page.status, html)) throw needsPaste("这个页面需要先通过网站的验证，Arc 不会绕过；请在浏览器里打开后复制页面文字粘贴进来", "challenge");
  if (page.status >= 400) throw needsPaste(`网站返回了错误（${page.status}），请在浏览器里打开后复制页面文字粘贴进来`, "http");
  if (!/html|text\/plain/i.test(page.type) && page.type) throw needsPaste("这个链接不是网页，请把需要的内容复制粘贴进来", "not_html");
  checkPublicUrl(page.finalUrl);
  const notes: string[] = [];
  const hidden = html.match(PRIVATE_USE)?.length ?? 0;
  if (hidden > 50) notes.push("页面用特殊字体隐藏了部分文字（如书名、简介），Arc 不会破解；需要的话请从浏览器复制");
  let text = htmlToText(html).replace(PRIVATE_USE, "□");
  if (text.length > TEXT_LIMIT) { text = text.slice(0, TEXT_LIMIT); notes.push(`页面很长，只保留了前 ${TEXT_LIMIT.toLocaleString()} 字`); }
  if (text.length < 40) throw needsPaste("页面里几乎没有可读的文字，可能需要登录或由脚本生成；请在浏览器里打开后复制粘贴进来", "empty");
  return { url: page.finalUrl, html, text, notes };
}
