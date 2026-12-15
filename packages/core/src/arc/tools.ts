import type { ActionRisk } from "../harness/contracts.js";
import { ArcError } from "./hash.js";
import { loadTruth, type StoryTruth } from "./truth.js";
import { searchSettings, type SettingCitation } from "./citation.js";
import { ProposalStore, type Actor, type ChapterProposal } from "./proposal.js";
import type { ChapterDraft } from "./audit.js";

/**
 * Arc tool tiers:
 *  - read:    runs automatically for anyone (model included)
 *  - propose: model may create/revise proposals; never touches truth or chapters
 *  - commit:  author only, and only for a proposal already confirmed on disk
 *
 * Relation to upstream InkOS: `tierForAction()` maps the harness's ActionRisk
 * (`read | recoverable-write | destructive-write`) + requiresConfirmation onto
 * these tiers. Upstream lets profile policy auto-execute recoverable writes;
 * for story truth Arc forbids that.
 */
export type ArcToolTier = "read" | "propose" | "commit";

export function tierForAction(action: { readonly risk: ActionRisk; readonly requiresConfirmation?: boolean }): ArcToolTier {
  if (action.risk === "read") return "read";
  if (action.risk === "destructive-write" || action.requiresConfirmation) return "commit";
  return "propose";
}

export interface ArcToolCall {
  readonly tool: string;
  readonly input: Record<string, unknown>;
}

export interface ArcToolContext {
  readonly bookDir: string;
  readonly caller: Actor;
  readonly onCall?: (record: { tool: string; tier: ArcToolTier; caller: Actor; ok: boolean; error?: string }) => void;
}

interface ArcTool {
  readonly name: string;
  readonly tier: ArcToolTier;
  run(ctx: ArcToolContext, input: Record<string, unknown>): Promise<unknown>;
}

const TOOLS: ReadonlyArray<ArcTool> = [
  { name: "read_truth", tier: "read", run: async (ctx): Promise<StoryTruth> => loadTruth(ctx.bookDir) },
  {
    name: "search_settings", tier: "read",
    run: async (ctx, input): Promise<SettingCitation[]> => searchSettings(await loadTruth(ctx.bookDir), String(input.query ?? ""), { limit: Number(input.limit ?? 3) }),
  },
  { name: "list_proposals", tier: "read", run: async (ctx) => new ProposalStore(ctx.bookDir).list() },
  {
    name: "propose_chapter", tier: "propose",
    run: async (ctx, input): Promise<ChapterProposal> => new ProposalStore(ctx.bookDir).create(input.draft as ChapterDraft, ctx.caller),
  },
  {
    name: "revise_proposal", tier: "propose",
    run: async (ctx, input) => new ProposalStore(ctx.bookDir).revise(String(input.proposalId), input.draft as ChapterDraft, ctx.caller),
  },
  {
    name: "commit_proposal", tier: "commit",
    run: async (ctx, input) => new ProposalStore(ctx.bookDir).commit(String(input.proposalId)),
  },
];

export function listArcTools(): ReadonlyArray<{ name: string; tier: ArcToolTier }> {
  return TOOLS.map(({ name, tier }) => ({ name, tier }));
}

/** Tools the given caller may see (a model is never offered commit tools). */
export function toolsForCaller(caller: Actor): ReadonlyArray<{ name: string; tier: ArcToolTier }> {
  return listArcTools().filter((t) => t.tier !== "commit" || caller === "author");
}

export async function invokeArcTool(ctx: ArcToolContext, call: ArcToolCall): Promise<unknown> {
  const tool = TOOLS.find((t) => t.name === call.tool);
  if (!tool) throw new ArcError("ARC_TOOL_UNKNOWN", `Unknown tool "${call.tool}"`);
  try {
    if (tool.tier === "commit" && ctx.caller !== "author") {
      throw new ArcError("ARC_TOOL_FORBIDDEN", `"${tool.name}" is a commit-tier tool; caller "${ctx.caller}" may not invoke it`);
    }
    const result = await tool.run(ctx, call.input);
    ctx.onCall?.({ tool: tool.name, tier: tool.tier, caller: ctx.caller, ok: true });
    return result;
  } catch (error) {
    ctx.onCall?.({ tool: tool.name, tier: tool.tier, caller: ctx.caller, ok: false, error: error instanceof Error ? error.message : String(error) });
    throw error;
  }
}
