import type { ChapterDraft, AuditIssue } from "./audit.js";
import type { StoryTruth } from "./truth.js";
import type { StyleRules } from "./author-memory.js";
import type { SettingCitation } from "./citation.js";
import type { TokenUsage } from "./trace.js";

/**
 * The model port used by the Arc chapter pipeline. A real adapter wraps the
 * InkOS LLM provider (packages/core/src/llm/provider.ts); tests and the demo
 * use ScriptedArcModel, which needs no API key.
 */
export interface ArcModelContext {
  readonly chapter: number;
  readonly truth: StoryTruth;
  readonly style: StyleRules;
  readonly citations: ReadonlyArray<SettingCitation>;
  /** Patchable prompt surface (see eval/rsi.ts). */
  readonly promptSuffix?: string;
}

export interface ModelResult<T> {
  readonly value: T;
  readonly usage: TokenUsage;
}

export interface ArcModel {
  outline(ctx: ArcModelContext): Promise<ModelResult<string>>;
  draft(ctx: ArcModelContext, outline: string): Promise<ModelResult<ChapterDraft>>;
  revise(ctx: ArcModelContext, draft: ChapterDraft, issues: ReadonlyArray<AuditIssue>): Promise<ModelResult<ChapterDraft>>;
}

export interface ScriptedChapter {
  readonly outline: string;
  /** Drafts in order: index 0 is the first draft, later entries answer revisions. */
  readonly drafts: ReadonlyArray<Omit<ChapterDraft, "chapter">>;
  readonly usage?: TokenUsage;
}

/** Deterministic fake model: plays back scripted outlines/drafts per chapter and reports fixed usage. */
export class ScriptedArcModel implements ArcModel {
  readonly calls: Array<{ method: "outline" | "draft" | "revise"; chapter: number }> = [];
  private readonly cursor = new Map<number, number>();
  failNext?: { method: "outline" | "draft" | "revise"; error: Error };

  constructor(private readonly script: Readonly<Record<number, ScriptedChapter>>) {}

  private chapter(n: number): ScriptedChapter {
    const s = this.script[n];
    if (!s) throw new Error(`No script for chapter ${n}`);
    return s;
  }

  private maybeFail(method: "outline" | "draft" | "revise"): void {
    if (this.failNext?.method === method) {
      const { error } = this.failNext;
      this.failNext = undefined;
      throw error;
    }
  }

  private usage(n: number): TokenUsage {
    return this.chapter(n).usage ?? { input: 1200, output: 800 };
  }

  async outline(ctx: ArcModelContext): Promise<ModelResult<string>> {
    this.calls.push({ method: "outline", chapter: ctx.chapter });
    this.maybeFail("outline");
    return { value: this.chapter(ctx.chapter).outline, usage: this.usage(ctx.chapter) };
  }

  async draft(ctx: ArcModelContext): Promise<ModelResult<ChapterDraft>> {
    this.calls.push({ method: "draft", chapter: ctx.chapter });
    this.maybeFail("draft");
    this.cursor.set(ctx.chapter, 0);
    return { value: { ...this.chapter(ctx.chapter).drafts[0]!, chapter: ctx.chapter }, usage: this.usage(ctx.chapter) };
  }

  async revise(ctx: ArcModelContext, previous: ChapterDraft): Promise<ModelResult<ChapterDraft>> {
    this.calls.push({ method: "revise", chapter: ctx.chapter });
    this.maybeFail("revise");
    const drafts = this.chapter(ctx.chapter).drafts;
    const used = drafts.findIndex((d) => d.text === previous.text);
    const nextIndex = Math.min((used >= 0 ? used : this.cursor.get(ctx.chapter) ?? 0) + 1, drafts.length - 1);
    this.cursor.set(ctx.chapter, nextIndex);
    return { value: { ...drafts[nextIndex]!, chapter: ctx.chapter }, usage: this.usage(ctx.chapter) };
  }
}
