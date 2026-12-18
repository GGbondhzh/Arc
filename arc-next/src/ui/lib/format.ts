import type {
  Patch,
  PreferenceRule,
} from "../../shared/domain.ts";
import type { ArcFailure, Entity, ErrorCode, KeyTestResult } from "../../shared/ipc.ts";
import { HOOK_STATUS_LABEL, type KeyCardState } from "./labels.ts";
import { recapVolume } from "../../shared/domain.ts";

export function formatPatchSummary(patch: Patch | null): string {
  if (!patch) return "内置初始配置";
  switch (patch.target) {
    case "note":
      return patch.text
        ? `${patch.stage} 附加说明：「${patch.text}」`
        : `清空 ${patch.stage} 附加说明`;
    case "skills":
      return `${patch.stage} Skill 列表 → ${patch.files.join("、")}`;
    case "recall":
      return `召回片段上限 → ${patch.maxPassages}`;
  }
}

export function locateQuoteRange(text: string, quote: string): { start: number; end: number } | null {
  const q = quote.trim();
  if (!q) return null;
  const idx = text.indexOf(q);
  if (idx === -1) return null;
  return { start: idx, end: idx + q.length };
}

export function getKeyCardState(saved: boolean, result: KeyTestResult | null | undefined): KeyCardState {
  if (!saved) return "unconfigured";
  if (!result) return "untested";
  return result.ok ? "ok" : "failed";
}

export function formatCheckedAt(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function formatCny(
  cny: number,
  options?: { backend?: string; unknown?: boolean },
): string {
  const isGemini = options?.backend?.startsWith("gemini") ?? false;
  if (cny === 0 && isGemini) return "¥0（免费层）";
  const base = `¥${cny.toFixed(4)}`;
  return options?.unknown ? `${base}（按上限估计）` : base;
}

export interface HumanEditedDetails {
  committed: string;
  current: string;
}

export interface StaleCitationItem {
  label: string;
  source?: string;
  id?: string;
  usedVersion?: number;
  currentVersion?: number;
}

export interface FormattedError {
  code: ErrorCode | "BRIDGE_UNAVAILABLE" | "UNKNOWN";
  title: string;
  detail: string;
  humanEdited?: HumanEditedDetails;
  problems?: string[];
  staleCitations?: StaleCitationItem[];
  staleProposal?: { proposalId: string; contentHash: string };
  blockingIssues?: Array<{ code: string; message: string; quote?: string | null; fact?: string | null }>;
  blockingProposal?: { proposalId: string; contentHash: string };
}

export function extractHumanEdited(details?: Record<string, unknown>): HumanEditedDetails | undefined {
  if (!details) return undefined;
  const committed = details["committed"];
  const current = details["current"];
  if (typeof committed === "string" && typeof current === "string") {
    return { committed, current };
  }
  return undefined;
}

export function extractStaleCitations(details?: Record<string, unknown>): StaleCitationItem[] | undefined {
  if (!details) return undefined;
  const raw = details["citations"];
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const items: StaleCitationItem[] = raw.map((entry) => {
    if (typeof entry === "string") return { label: entry };
    if (entry && typeof entry === "object") {
      const obj = entry as Record<string, unknown>;
      const label =
        typeof obj["label"] === "string"
          ? obj["label"]
          : typeof obj["id"] === "string"
            ? obj["id"]
            : JSON.stringify(obj);
      const item: StaleCitationItem = { label };
      if (typeof obj["source"] === "string") item.source = obj["source"];
      if (typeof obj["id"] === "string") item.id = obj["id"];
      if (typeof obj["usedVersion"] === "number") item.usedVersion = obj["usedVersion"];
      if (typeof obj["currentVersion"] === "number") item.currentVersion = obj["currentVersion"];
      return item;
    }
    return { label: String(entry) };
  });
  return items;
}

export function formatArcError(error: ArcFailure): FormattedError {
  const problems = Array.isArray(error.details?.["problems"])
    ? error.details["problems"].map((p) => String(p))
    : undefined;

  const base = (title: string): FormattedError => {
    const out: FormattedError = { code: error.code, title, detail: error.message };
    if (problems && problems.length > 0) out.problems = problems;
    return out;
  };

  switch (error.code) {
    case "HUMAN_EDITED": {
      const out = base("你改过这一章，所以没有撤销");
      const he = extractHumanEdited(error.details);
      if (he) out.humanEdited = he;
      return out;
    }
    case "HASH_MISMATCH":
      return base("内容和你刚才看到的不一样了，已重新加载，请再看一遍");
    case "STALE": {
      const staleCitations = extractStaleCitations(error.details);
      if (staleCitations) {
        return {
          ...base("这一章参考的设定后来改过，请确认是否仍然采用"),
          staleCitations,
        };
      }
      return base("故事内容刚刚有更新，已重新加载，请再看一遍");
    }
    case "CONFLICT": {
      const rawIssues = error.details?.["issues"];
      if (Array.isArray(rawIssues) && rawIssues.length > 0) {
        const blockingIssues = rawIssues
          .filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === "object")
          .map((obj) => ({
            code: typeof obj["code"] === "string" ? obj["code"] : "BLOCK",
            message: typeof obj["message"] === "string" ? obj["message"] : JSON.stringify(obj),
            quote: typeof obj["quote"] === "string" ? obj["quote"] : null,
            fact: typeof obj["fact"] === "string" ? obj["fact"] : null,
          }));
        return {
          ...base("这一章有明显问题，需要写明原因才能采用"),
          blockingIssues,
        };
      }
      return base("相关设定已被后来的改动修改，无法自动更新");
    }
    case "NOT_LATEST":
      return base("只能撤回最近一次采用");
    case "NOT_AWAITING":
      return base("这项内容已经处理过了");
    case "ENGINE_RESTARTED":
      return base("刚才的操作中途被打断，已重新加载；再操作一次是安全的");
    case "INVALID":
      return base("填写的内容不符合要求");
    case "NOT_FOUND":
      return base("找不到这项内容");
    case "FORBIDDEN":
      return base("这个操作只能由你本人进行");
    case "KEY_STORE":
      return base("钥匙串没能保存密钥，这次没有保存");
    case "INTERNAL":
      return base("出了点问题，请稍后再试");
  }
}

export type NameOf = (id: string) => string;

const sameId: NameOf = (id) => id;

export function nameLookup(entities: readonly Entity[]): NameOf {
  const names = new Map<string, string>();
  for (const e of entities) {
    if (e.kind === "character" || e.kind === "item") names.set(e.id, e.body.name);
    else if (e.kind === "secret") names.set(e.id, e.body.description.slice(0, 24));
    else if (e.kind === "setting") names.set(e.id, e.body.title);
  }
  return (id) => names.get(id) ?? id;
}

function chapterPoint(chapter: number): string {
  return chapter <= 0 ? "开篇前" : `第 ${chapter} 章`;
}

export function entityTitle(entity: Entity, nameOf: NameOf = sameId): string {
  switch (entity.kind) {
    case "character":
      return entity.body.name;
    case "setting":
      return entity.body.title;
    case "secret":
      return entity.body.description.slice(0, 36);
    case "knowledge":
      return `${nameOf(entity.body.characterId)} 知道「${nameOf(entity.body.secretId)}」`;
    case "item":
      return entity.body.name;
    case "hook":
      return entity.body.description.slice(0, 36);
    case "event":
      return `第 ${entity.body.day} 日 · 第 ${entity.body.chapter} 章`;
    case "fact":
      return `${nameOf(entity.body.subject)} · ${entity.body.predicate}`;
    case "summary":
      return recapVolume(entity.id) === undefined ? `第 ${entity.body.chapter} 章摘要` : `第 ${recapVolume(entity.id)} 卷回顾`;
    case "outline":
      return `第 ${entity.body.chapter} 章章纲${entity.body.title ? ` · ${entity.body.title}` : ""}`;
  }
}

export function entitySummary(entity: Entity, nameOf: NameOf = sameId): string {
  switch (entity.kind) {
    case "character":
      return entity.body.traits.length > 0
        ? `${entity.body.traits.join(" / ")}${entity.body.notes ? ` · ${entity.body.notes}` : ""}`
        : entity.body.notes || "暂无备注";
    case "setting":
      return entity.body.body;
    case "secret":
      return entity.body.description;
    case "knowledge":
      return entity.body.sinceChapter <= 0 ? "故事开始前就知道" : `从第 ${entity.body.sinceChapter} 章开始知道`;
    case "item":
      return entity.body.holderId ? `现在在${nameOf(entity.body.holderId)}手里` : "现在不在任何人手里";
    case "hook":
      return `${HOOK_STATUS_LABEL[entity.body.status] ?? entity.body.status} · ${chapterPoint(entity.body.plantedChapter)}埋下${
        entity.body.dueByChapter !== null ? ` · 计划第 ${entity.body.dueByChapter} 章揭开` : ""
      }`;
    case "event":
      return `${entity.body.flashback ? "【回忆】" : ""}${entity.body.description}`;
    case "fact":
      return `${nameOf(entity.body.object)}（${chapterPoint(entity.body.fromChapter)}起${
        entity.body.untilChapter !== null ? `到第 ${entity.body.untilChapter} 章` : ""
      }）`;
    case "summary":
      return entity.body.events;
    case "outline":
      return `${entity.body.goal}${entity.body.events.length ? ` · ${entity.body.events.join(" / ")}` : ""}`;
  }
}

export function formatPreferenceRule(rule: PreferenceRule): { title: string; detail: string } {
  switch (rule.type) {
    case "avoid_word":
      return { title: `禁用词「${rule.word}」`, detail: `正文中避免出现「${rule.word}」。` };
    case "max_sentence":
      return { title: `单句不超过 ${rule.chars} 字`, detail: `控制句长上限在 ${rule.chars} 字以内。` };
    case "style":
      return { title: rule.topic, detail: rule.instruction };
  }
}

export function formatBodyPreview(value: unknown): string {
  if (value === null || value === undefined) return "（无 / 删除）";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export function formatTokens(tokens: number): string {
  if (tokens < 10_000) return `${tokens.toLocaleString()} token`;
  return `${(tokens / 10_000).toFixed(tokens < 100_000 ? 1 : 0)} 万 token`;
}

export function formatMoney(cny: number): string {
  if (cny > 0 && cny < 0.01) return "不到 ¥0.01";
  return `¥${cny.toFixed(2)}`;
}

export function formatSpend(tokens: number, cny: number): string {
  return cny > 0 ? `${formatTokens(tokens)} · ${formatMoney(cny)}` : formatTokens(tokens);
}
