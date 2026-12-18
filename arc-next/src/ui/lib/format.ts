import type {
  Patch,
  PreferenceRule,
} from "../../shared/domain.ts";
import type { ArcFailure, Entity, ErrorCode, KeyTestResult } from "../../shared/ipc.ts";
import { HOOK_STATUS_LABEL, type KeyCardState } from "./labels.ts";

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
      return base("提案内容与你刚才看到的不一致，已重新加载，请重看后再决定");
    case "STALE": {
      const staleCitations = extractStaleCitations(error.details);
      if (staleCitations) {
        return {
          ...base("提案引用的设定或资料已更新，请核对后选择「仍然确认」或重写"),
          staleCitations,
        };
      }
      return base("真相库或章节已更新，已重新加载，请刷新提案或重看后再决定");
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
          ...base("存在阻断级核验问题，须填写放行理由后方可确认"),
          blockingIssues,
        };
      }
      return base("提案涉及的事实已被后续提交改动，无法自动刷新");
    }
    case "NOT_LATEST":
      return base("只能撤销最新一条未撤销的提交");
    case "NOT_AWAITING":
      return base("该提案已不在待确认状态");
    case "ENGINE_RESTARTED":
      return base("引擎在请求中途重启，结果未知；已为你重新加载，确认与撤销重复提交是安全的");
    case "INVALID":
      return base("输入或提案内容校验未通过");
    case "NOT_FOUND":
      return base("未找到对应记录");
    case "FORBIDDEN":
      return base("当前操作仅限作者执行");
    case "KEY_STORE":
      return base("macOS 钥匙串未能保存或读取密钥，本次未保存");
    case "INTERNAL":
      return base("引擎内部错误");
  }
}

export function entityTitle(entity: Entity): string {
  switch (entity.kind) {
    case "character":
      return entity.body.name;
    case "setting":
      return entity.body.title;
    case "secret":
      return entity.body.description.slice(0, 36);
    case "knowledge":
      return `${entity.body.characterId} 知晓 ${entity.body.secretId}`;
    case "item":
      return entity.body.name;
    case "hook":
      return entity.body.description.slice(0, 36);
    case "event":
      return `第 ${entity.body.day} 日 · 第 ${entity.body.chapter} 章`;
    case "fact":
      return `${entity.body.subject} · ${entity.body.predicate}`;
    case "summary":
      return `第 ${entity.body.chapter} 章摘要`;
  }
}

export function entitySummary(entity: Entity): string {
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
      return `自第 ${entity.body.sinceChapter} 章起知情`;
    case "item":
      return entity.body.holderId ? `当前持有者：${entity.body.holderId}` : "当前无明确持有者";
    case "hook":
      return `[${HOOK_STATUS_LABEL[entity.body.status] ?? entity.body.status}] 第 ${entity.body.plantedChapter} 章埋设${
        entity.body.dueByChapter !== null ? ` · 预计第 ${entity.body.dueByChapter} 章回收` : ""
      }`;
    case "event":
      return `${entity.body.flashback ? "【回忆】" : ""}${entity.body.description}`;
    case "fact":
      return `${entity.body.object}（第 ${entity.body.fromChapter} 章起${
        entity.body.untilChapter !== null ? `至第 ${entity.body.untilChapter} 章` : ""
      }）`;
    case "summary":
      return entity.body.events;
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
