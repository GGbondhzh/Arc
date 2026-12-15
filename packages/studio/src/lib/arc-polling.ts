import type { ArcWorkbenchBundle } from "./arc-api";

export const ARC_POLL_ACTIVE_MS = 5_000;

const ACTIVE_JOB_STATUSES = new Set(["running", "halted", "awaiting_author"]);
const ACTIVE_PROPOSAL_STATUSES = new Set(["draft", "audited", "awaiting_author", "confirmed"]);

/**
 * Determine whether the Arc workbench should poll and at what interval.
 *  - Pauses immediately when the page is hidden (`!isDocumentVisible`).
 *  - Pauses polling when SSE is connected (`sseConnected === true`), relying on
 *    push events; automatically falls back to 5s polling when SSE disconnects.
 *  - Polls every 5s when any chapter job is running/halted/awaiting_author
 *    or any proposal is non-terminal (draft/audited/awaiting_author/confirmed).
 *  - Stops polling (`null`) when idle, uninitialized, or no book is active.
 */
export function deriveArcPollIntervalMs(params: {
  readonly hasActiveBook: boolean;
  readonly isDocumentVisible: boolean;
  readonly bundle: ArcWorkbenchBundle | null;
  readonly sseConnected?: boolean;
}): number | null {
  if (!params.hasActiveBook || !params.isDocumentVisible) return null;
  if (params.sseConnected) return null;
  const { bundle } = params;
  if (!bundle || bundle.mode !== "live") return null;

  const hasActiveJob = (bundle.pipeline?.chapters ?? []).some((ch) =>
    ACTIVE_JOB_STATUSES.has(ch.status),
  );
  if (hasActiveJob) return ARC_POLL_ACTIVE_MS;

  const hasPendingProposal = (bundle.proposals?.proposals ?? []).some((p) =>
    ACTIVE_PROPOSAL_STATUSES.has(p.status),
  );
  if (hasPendingProposal) return ARC_POLL_ACTIVE_MS;

  return null;
}

/**
 * Merge a freshly fetched ArcWorkbenchBundle into the previous state without
 * flicker: if we already have live data and a background refresh fails, keep
 * the previous live data intact and surface the error banner instead of wiping
 * the workbench into an empty state.
 */
export function mergeArcBundleRefresh(
  prev: ArcWorkbenchBundle | null,
  next: ArcWorkbenchBundle,
): ArcWorkbenchBundle {
  if (prev?.mode === "live" && next.mode === "error") {
    return {
      ...prev,
      error: next.error,
    };
  }
  return next;
}
