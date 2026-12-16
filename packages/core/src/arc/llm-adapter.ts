import { z } from "zod";
import {
  chatCompletion,
  createLLMClient,
  ContextWindowExceededError,
  LLMRequestTimeoutError,
  LLMStreamInactivityError,
  type LLMMessage,
  type LLMResponse,
} from "../llm/provider.js";
import { ServiceApiKeyNotFoundError } from "../llm/service-resolver.js";
import { LLMConfigurationError } from "../utils/effective-llm-config.js";
import { loadProjectConfig } from "../utils/config-loader.js";
import { createClaudeCliCompleter, loadArcModelBackend, probeClaudeCli } from "./cli-adapter.js";
import { ArcError } from "./hash.js";
import { TruthOpSchema, type StoryTruth, type TruthOp } from "./truth.js";
import type { AuditIssue, ChapterDraft, DraftClaims } from "./audit.js";
import type { ArcModel, ArcModelContext, ModelResult } from "./model.js";
import type { TokenUsage } from "./trace.js";
import type { SettingCitation } from "./citation.js";

/**
 * Real-model adapter for the Arc chapter pipeline, built on the upstream
 * InkOS transport (llm/provider.ts chatCompletion + createLLMClient).
 *
 * draft / revise use two calls:
 *   A. free-text chapter (Markdown, first line "# 标题") at writing temperature;
 *   B. structured extraction at temperature 0 → { ops, claims, citedSettingIds },
 *      validated with zod; one repair retry with the validation error.
 * If extraction still fails, the draft is returned with empty ops/claims and
 * `extractionError` set — the audit turns that into a blocker, so the chapter
 * goes to revise / the author and can never be committed silently.
 *
 * Secrets: this module never reads or prints key values; every error message
 * that leaves it passes through redactSecretLikeText().
 */

export type ArcTextCompleter = (
  messages: ReadonlyArray<LLMMessage>,
  options?: { readonly temperature?: number; readonly maxTokens?: number },
) => Promise<LLMResponse>;

export interface InkOSArcModelDeps {
  readonly complete: ArcTextCompleter;
  /** Optional separate completer for extraction (e.g. a cheaper model). */
  readonly extractComplete?: ArcTextCompleter;
  readonly writingTemperature?: number;
  readonly language?: "zh" | "en";
}

const SECRET_PATTERNS: ReadonlyArray<RegExp> = [
  /Bearer\s+[A-Za-z0-9._\-+/=]+/gi,
  /\bsk-[A-Za-z0-9_\-]{6,}/g,
  /\b(api[_-]?key|x-api-key|authorization)\s*[=:]\s*["']?[^\s"',;]+/gi,
];

export function redactSecretLikeText(text: string): string {
  return SECRET_PATTERNS.reduce((acc, re) => acc.replace(re, "[REDACTED]"), text);
}

/** Map upstream transport errors to Arc error codes (messages redacted). */
export function toArcModelError(error: unknown): ArcError {
  if (error instanceof ArcError) return error;
  const message = redactSecretLikeText(error instanceof Error ? error.message : String(error));
  if (error instanceof ServiceApiKeyNotFoundError || error instanceof LLMConfigurationError) {
    return new ArcError("ARC_MODEL_UNAVAILABLE", message);
  }
  if (error instanceof ContextWindowExceededError) return new ArcError("ARC_CONTEXT_EXCEEDED", message);
  if (error instanceof LLMRequestTimeoutError || error instanceof LLMStreamInactivityError) return new ArcError("ARC_MODEL_TIMEOUT", message);
  const status = (error as { status?: unknown } | null)?.status;
  if (status === 429 || /\b429\b|rate.?limit|请求过多/i.test(message)) return new ArcError("ARC_MODEL_RATE_LIMITED", message);
  return new ArcError("ARC_MODEL_FAILED", message);
}

export function toArcUsage(usage: LLMResponse["usage"]): TokenUsage {
  return { input: usage.promptTokens, output: usage.completionTokens };
}

function addUsage(a: TokenUsage, b: TokenUsage): TokenUsage {
  return { input: a.input + b.input, output: a.output + b.output };
}

const DraftClaimsSchema = z.object({
  reveals: z.array(z.object({ characterId: z.string(), secretId: z.string(), quote: z.string().optional() }).strict()).default([]),
  itemUses: z.array(z.object({ characterId: z.string(), item: z.string(), quote: z.string().optional() }).strict()).default([]),
}).strict();

const ExtractionSchema = z.object({
  ops: z.array(TruthOpSchema).default([]),
  claims: DraftClaimsSchema.default({ reveals: [], itemUses: [] }),
  citedSettingIds: z.array(z.string()).default([]),
}).strict();
type Extraction = z.infer<typeof ExtractionSchema>;

/** Pull the first JSON object out of a model reply (tolerates ```json fences and chatter). */
export function parseJsonObject(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fenced ? fenced[1]! : text;
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("no JSON object found");
  return JSON.parse(body.slice(start, end + 1));
}

export function parseExtraction(text: string, truth: StoryTruth): { ok: true; value: Extraction } | { ok: false; error: string } {
  let raw: unknown;
  try { raw = parseJsonObject(text); } catch (e) { return { ok: false, error: `invalid JSON: ${(e as Error).message}` }; }
  const parsed = ExtractionSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") };
  }
  const v = parsed.data;
  const unknownIds = [
    ...v.claims.reveals.flatMap((r) => [truth.characters[r.characterId] ? [] : [`character ${r.characterId}`], truth.secrets[r.secretId] ? [] : [`secret ${r.secretId}`]].flat()),
    ...v.claims.itemUses.flatMap((u) => (truth.characters[u.characterId] ? [] : [`character ${u.characterId}`])),
    ...v.citedSettingIds.flatMap((id) => (truth.settings[id] ? [] : [`setting ${id}`])),
  ];
  if (unknownIds.length) return { ok: false, error: `unknown ids: ${[...new Set(unknownIds)].join(", ")}` };
  return { ok: true, value: v };
}

/** Split "# 标题\n正文" into title + body. */
export function parseChapterMarkdown(text: string, chapter: number): { title: string; body: string } {
  const trimmed = text.replace(/^```(?:markdown|md)?\s*|```\s*$/gi, "").trim();
  const match = trimmed.match(/^#{1,3}\s*(?:第\s*\d+\s*章\s*)?(.+)\n+([\s\S]*)$/);
  if (match) return { title: match[1]!.trim(), body: match[2]!.trim() };
  return { title: `第${chapter}章`, body: trimmed };
}

function truthBrief(truth: StoryTruth): string {
  const chars = Object.values(truth.characters).map((c) => `- ${c.id}「${c.name}」特质:${c.traits.join("、") || "-"}；已知秘密:${c.knows.join(",") || "无"}；持有:${c.inventory.join("、") || "无"}`);
  const secrets = Object.values(truth.secrets).map((s) => `- ${s.id}: ${s.description}`);
  const settings = Object.values(truth.settings).map((s) => `- ${s.id}「${s.title}」v${s.version}: ${s.body}`);
  const hooks = Object.values(truth.hooks).filter((h) => h.status === "open").map((h) => `- ${h.id}: ${h.description}（最迟第${h.dueByChapter}章回收）`);
  const lastDay = truth.timeline.filter((e) => !e.flashback).reduce((m, e) => Math.max(m, e.day), 0);
  return [
    `角色：\n${chars.join("\n") || "（无）"}`,
    `秘密（只有“已知秘密”里列出的角色知道）：\n${secrets.join("\n") || "（无）"}`,
    `设定：\n${settings.join("\n") || "（无）"}`,
    `未回收伏笔：\n${hooks.join("\n") || "（无）"}`,
    `故事内时间：目前最晚是第 ${lastDay} 天；不要写早于这一天的事件，除非明确是回忆。`,
  ].join("\n\n");
}

function systemPrompt(ctx: ArcModelContext): string {
  const style = [
    ctx.style.bannedWords.length ? `禁用词：${ctx.style.bannedWords.join("、")}` : "",
    ctx.style.maxSentenceChars ? `单句不超过 ${ctx.style.maxSentenceChars} 字` : "",
    ...ctx.style.notes,
  ].filter(Boolean).join("；");
  const cites = ctx.citations.map((c) => `- ${c.settingId} v${c.version}: ${c.excerpt}`).join("\n");
  return [
    "你是长篇小说写作助手。故事事实只以下面的“真相文件”为准，不要编造与之矛盾的事实；角色不能说出自己不知道的秘密，不能使用自己没有的物品。",
    `【真相文件 r${ctx.truth.revision}，已写到第 ${ctx.truth.lastCommittedChapter} 章】\n${truthBrief(ctx.truth)}`,
    cites ? `【相关设定引用】\n${cites}` : "",
    style ? `【作者文风要求】${style}` : "",
    ctx.promptSuffix ?? "",
  ].filter(Boolean).join("\n\n");
}

const EXTRACTION_INSTRUCTIONS = `只输出一个 JSON 对象，不要解释。格式：
{
  "ops": [ /* 本章对真相文件的变更，只能用下面这些 op */ ],
  "claims": { "reveals": [ {"characterId","secretId","quote"} ], "itemUses": [ {"characterId","item","quote"} ] },
  "citedSettingIds": [ /* 本章依据的设定 id */ ]
}
可用 op：
- {"op":"character.learn","characterId","secretId"}  角色在本章得知秘密
- {"op":"character.gain","characterId","item"} / {"op":"character.lose","characterId","item"}
- {"op":"hook.plant","hook":{"id","description","plantedChapter","dueByChapter"}} / {"op":"hook.resolve","hookId"}
- {"op":"timeline.add","event":{"id","day","description","flashback":false}}
- {"op":"character.upsert","character":{"id","name","traits":[],"knows":[],"inventory":[]}}
- {"op":"setting.upsert","setting":{"id","title","body","keywords":[]}} / {"op":"secret.upsert","secret":{"id","description","keywords":[]}}
claims.reveals：正文里某角色表现出知道某秘密的地方（无论是否合理，如实记录）。
claims.itemUses：正文里某角色使用某物品的地方（如实记录）。
id 只能用真相文件里已有的 id；新实体用 upsert/plant 新建，id 用英文小写加下划线。`;

export function createInkOSArcModel(deps: InkOSArcModelDeps): ArcModel {
  const writingTemperature = deps.writingTemperature ?? 0.8;
  const extract = deps.extractComplete ?? deps.complete;

  const call = async (complete: ArcTextCompleter, messages: LLMMessage[], temperature: number): Promise<{ text: string; usage: TokenUsage }> => {
    try {
      const r = await complete(messages, { temperature });
      return { text: r.content, usage: toArcUsage(r.usage) };
    } catch (error) {
      throw toArcModelError(error);
    }
  };

  async function extractFacts(ctx: ArcModelContext, chapterText: string): Promise<{ value?: Extraction; error?: string; usage: TokenUsage }> {
    const base: LLMMessage[] = [
      { role: "system", content: `你从小说章节中抽取结构化事实。\n【真相文件实体】\n${truthBrief(ctx.truth)}\n\n${EXTRACTION_INSTRUCTIONS}` },
      { role: "user", content: `第 ${ctx.chapter} 章正文：\n${chapterText}` },
    ];
    const first = await call(extract, base, 0);
    const a = parseExtraction(first.text, ctx.truth);
    if (a.ok) return { value: a.value, usage: first.usage };
    const repair = await call(extract, [...base, { role: "assistant", content: first.text }, { role: "user", content: `上面的 JSON 不合格：${a.error}。请只输出修正后的 JSON 对象。` }], 0);
    const b = parseExtraction(repair.text, ctx.truth);
    const usage = addUsage(first.usage, repair.usage);
    return b.ok ? { value: b.value, usage } : { error: redactSecretLikeText(b.error), usage };
  }

  async function buildDraft(ctx: ArcModelContext, markdown: string, usage: TokenUsage): Promise<ModelResult<ChapterDraft>> {
    const { title, body } = parseChapterMarkdown(markdown, ctx.chapter);
    const ex = await extractFacts(ctx, body);
    const total = addUsage(usage, ex.usage);
    const citations: SettingCitation[] = (ex.value?.citedSettingIds ?? []).map((id) => {
      const s = ctx.truth.settings[id]!;
      return { settingId: id, version: s.version, excerpt: s.body.slice(0, 120) };
    });
    const draft: ChapterDraft = {
      chapter: ctx.chapter, title, text: body,
      ops: (ex.value?.ops ?? []) as TruthOp[],
      claims: (ex.value?.claims ?? {}) as DraftClaims,
      citations,
      ...(ex.error ? { extractionError: ex.error } : {}),
    };
    return { value: draft, usage: total };
  }

  return {
    async outline(ctx) {
      const r = await call(deps.complete, [
        { role: "system", content: systemPrompt(ctx) },
        { role: "user", content: `为第 ${ctx.chapter} 章写一个 3-6 条要点的大纲，只输出要点列表。` },
      ], writingTemperature);
      return { value: r.text.trim(), usage: r.usage };
    },
    async draft(ctx, outline) {
      const r = await call(deps.complete, [
        { role: "system", content: systemPrompt(ctx) },
        { role: "user", content: `按大纲写第 ${ctx.chapter} 章正文。输出 Markdown：第一行“# 章节标题”，之后是正文，不要输出其他说明。\n大纲：\n${outline}` },
      ], writingTemperature);
      return buildDraft(ctx, r.text, r.usage);
    },
    async revise(ctx, previous, issues: ReadonlyArray<AuditIssue>) {
      const list = issues.map((i) => `- [${i.code}/${i.severity}] ${i.message}${i.evidence.find((e) => e.quote) ? `（原文：${i.evidence.find((e) => e.quote)!.quote}）` : ""}`).join("\n");
      const r = await call(deps.complete, [
        { role: "system", content: systemPrompt(ctx) },
        { role: "user", content: `下面是第 ${ctx.chapter} 章草稿和审计发现的问题。请修订正文解决这些问题，其余保持不变。输出 Markdown：第一行“# 章节标题”，之后是正文。\n\n问题：\n${list || "（无）"}\n\n草稿：\n# ${previous.title}\n${previous.text}` },
      ], writingTemperature);
      return buildDraft(ctx, r.text, r.usage);
    },
  };
}

/**
 * Resolve the project's configured upstream model into a text completer
 * (inkos.json + secrets / env via upstream loadProjectConfig). Returns undefined
 * when no usable model service is configured. Key values are never read here.
 */
export async function resolveArcCompleterForProject(
  projectRoot: string,
  options: { readonly loadConfig?: typeof loadProjectConfig; readonly env?: NodeJS.ProcessEnv } = {},
): Promise<{ readonly complete: ArcTextCompleter; readonly model: string; readonly temperature?: number } | undefined> {
  // Subscription backend: the user's logged-in local `claude` CLI (no API key involved).
  const backend = await loadArcModelBackend(projectRoot, options.env ?? process.env);
  if (backend.backend === "claude-cli") {
    const model = backend.model ?? "opus";
    return { complete: createClaudeCliCompleter({ model, effort: backend.effort ?? "medium" }), model: `claude-cli:${model}` };
  }
  const load = options.loadConfig ?? loadProjectConfig;
  let config;
  try {
    config = await load(projectRoot, { consumer: "studio", requireApiKey: true });
  } catch (error) {
    if (error instanceof LLMConfigurationError || error instanceof ServiceApiKeyNotFoundError) return undefined;
    throw toArcModelError(error);
  }
  const llm = config.llm;
  if (!llm?.model) return undefined;
  const client = createLLMClient(llm);
  const model = llm.model;
  return {
    complete: (messages, opts) => chatCompletion(client, model, messages, opts),
    model,
    ...(typeof llm.temperature === "number" ? { temperature: llm.temperature } : {}),
  };
}

/**
 * Build a real Arc model from the project's InkOS LLM configuration.
 * Returns undefined when no usable model is configured, so callers can answer
 * 503 ARC_MODEL_UNAVAILABLE.
 */
export async function resolveArcModelForProject(
  projectRoot: string,
  options: { readonly loadConfig?: typeof loadProjectConfig; readonly env?: NodeJS.ProcessEnv } = {},
): Promise<ArcModel | undefined> {
  const resolved = await resolveArcCompleterForProject(projectRoot, options);
  if (!resolved) return undefined;
  return createInkOSArcModel({ complete: resolved.complete, ...(resolved.temperature !== undefined ? { writingTemperature: resolved.temperature } : {}) });
}

/** Report which model backend the project uses and whether it looks usable (never spends quota, never reads key values). */
export async function probeArcModelBackend(projectRoot: string, options: { readonly env?: NodeJS.ProcessEnv; readonly runner?: import("./cli-adapter.js").CliRunner } = {}): Promise<import("./cli-adapter.js").ArcModelStatus> {
  const backend = await loadArcModelBackend(projectRoot, options.env ?? process.env);
  if (backend.backend === "claude-cli") {
    const cli = await probeClaudeCli(options.runner ? { runner: options.runner } : {});
    return {
      backend: "claude-cli", model: backend.model ?? "opus", effort: backend.effort ?? "medium", ready: cli.found, cli,
      note: cli.found ? "claude CLI reachable; login is verified on the first real call (uses your subscription quota)." : "claude CLI not reachable; install it or fix PATH, then run `claude` once in a terminal to log in.",
    };
  }
  const resolved = await resolveArcCompleterForProject(projectRoot, { env: { ...(options.env ?? process.env), ARC_MODEL_BACKEND: "api" } });
  return {
    backend: "api", model: resolved?.model ?? null, effort: null, ready: Boolean(resolved),
    note: resolved ? "API model service configured (inkos.json + key)." : "No API model service configured; configure one in Studio → 模型配置, or switch to backend claude-cli.",
  };
}
