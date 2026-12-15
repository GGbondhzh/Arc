import { ArcError, readJsonFile, writeJsonFile } from "./hash.js";
import { arcPaths } from "./paths.js";

/**
 * Per-chapter trace and cost budget. Token counts come from the model
 * adapter's usage report (fake models report fake usage; it is recorded the
 * same way). Durations come from an injectable clock so tests are exact.
 */

export interface TokenUsage {
  readonly input: number;
  readonly output: number;
}

export interface TraceEvent {
  readonly at: number;
  readonly kind: "stage" | "model" | "tool" | "audit" | "revision" | "budget" | "author";
  readonly name: string;
  readonly detail?: Record<string, unknown>;
}

export interface ChapterTrace {
  readonly chapter: number;
  startedAt: number;
  updatedAt: number;
  durationMs: number;
  tokens: { input: number; output: number; total: number };
  modelCalls: number;
  toolCalls: Array<{ tool: string; tier: string; caller: string; ok: boolean; error?: string }>;
  auditCount: number;
  revisionCount: number;
  budgetExceeded: boolean;
  events: TraceEvent[];
}

export interface ChapterBudget {
  /** Hard cap on input+output tokens for one chapter. */
  readonly maxTokens: number;
}

export class ArcBudgetExceeded extends ArcError {
  constructor(chapter: number, used: number, limit: number) {
    super("ARC_BUDGET_EXCEEDED", `Chapter ${chapter} used ${used} tokens, over budget ${limit}; pipeline halted`, { chapter, used, limit });
  }
}

export class ChapterTracer {
  private constructor(
    private readonly bookDir: string,
    readonly trace: ChapterTrace,
    private readonly budget: ChapterBudget | undefined,
    private readonly clock: () => number,
  ) {}

  /** Loads an existing trace so resumed jobs keep accumulating cost. */
  static async open(bookDir: string, chapter: number, options: { budget?: ChapterBudget; clock?: () => number } = {}): Promise<ChapterTracer> {
    const clock = options.clock ?? Date.now;
    const existing = await readJsonFile<ChapterTrace>(arcPaths.trace(bookDir, chapter));
    const now = clock();
    const trace: ChapterTrace = existing ?? {
      chapter, startedAt: now, updatedAt: now, durationMs: 0,
      tokens: { input: 0, output: 0, total: 0 }, modelCalls: 0, toolCalls: [],
      auditCount: 0, revisionCount: 0, budgetExceeded: false, events: [],
    };
    return new ChapterTracer(bookDir, trace, options.budget, clock);
  }

  private touch(): void {
    const now = this.clock();
    this.trace.updatedAt = now;
    this.trace.durationMs = now - this.trace.startedAt;
  }

  event(kind: TraceEvent["kind"], name: string, detail?: Record<string, unknown>): void {
    this.trace.events.push({ at: this.clock(), kind, name, ...(detail ? { detail } : {}) });
    this.touch();
  }

  /** Record model usage; throws ArcBudgetExceeded (after recording) when over the hard cap. */
  model(name: string, usage: TokenUsage): void {
    this.trace.modelCalls += 1;
    this.trace.tokens.input += usage.input;
    this.trace.tokens.output += usage.output;
    this.trace.tokens.total = this.trace.tokens.input + this.trace.tokens.output;
    this.event("model", name, { input: usage.input, output: usage.output });
    if (this.budget && this.trace.tokens.total > this.budget.maxTokens) {
      this.trace.budgetExceeded = true;
      this.event("budget", "exceeded", { used: this.trace.tokens.total, limit: this.budget.maxTokens });
      throw new ArcBudgetExceeded(this.trace.chapter, this.trace.tokens.total, this.budget.maxTokens);
    }
  }

  tool(record: { tool: string; tier: string; caller: string; ok: boolean; error?: string }): void {
    this.trace.toolCalls.push(record);
    this.event("tool", record.tool, { tier: record.tier, ok: record.ok });
  }

  audit(verdict: string, issues: number): void {
    this.trace.auditCount += 1;
    this.event("audit", verdict, { issues });
  }

  revision(): void {
    this.trace.revisionCount += 1;
    this.event("revision", "revise");
  }

  async save(): Promise<void> {
    this.touch();
    await writeJsonFile(arcPaths.trace(this.bookDir, this.trace.chapter), this.trace);
  }
}

export async function loadChapterTrace(bookDir: string, chapter: number): Promise<ChapterTrace | null> {
  return readJsonFile<ChapterTrace>(arcPaths.trace(bookDir, chapter));
}
