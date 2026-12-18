import { useEffect, useState } from "react";
import type { Language } from "../../shared/domain.ts";
import type { CommitItem, JobDetail, JobItem, ProposalDetail, ProposalSummary } from "../lib/types.ts";
import type { Entity } from "../../shared/ipc.ts";
import { PROPOSAL_STATUS_LABEL } from "../lib/labels.ts";
import { UndoIcon } from "../components/ArcIcons.tsx";
import { JobPipelineStrip } from "../components/JobPipelineStrip.tsx";
import { ProposalReview } from "../components/ProposalReview.tsx";

interface ProposalPanelProps {
  bookId: string;
  proposals: ProposalSummary[];
  entities: Entity[];
  commits: CommitItem[];
  jobs: JobItem[];
  selectedJobId: string;
  selectedJobDetail: JobDetail | null;
  selectedProposalId: string;
  selectedDetail: ProposalDetail | null;
  loadingDetail: boolean;
  onSelectJob: (jobId: string) => void;
  onStartChapter: (instruction: string, targetChars: number, language?: Language) => Promise<void>;
  onStartVolume: (volume: number, instruction: string) => Promise<void>;
  onResumeJob: (jobId: string, acknowledgeUnknown?: boolean) => Promise<void>;
  onStopJob: (jobId: string) => Promise<void>;
  onDiscardJob: (jobId: string) => Promise<void>;
  onSelectProposal: (id: string) => void;
  onConfirm: (proposalId: string, contentHash: string, acknowledgeStale?: boolean) => Promise<void>;
  onReject: (proposalId: string, reason: string) => Promise<void>;
  onRefresh: (proposalId: string) => Promise<void>;
  onUndo: (revision: number) => Promise<void>;
}

function formatWhen(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getMonth() + 1}月${d.getDate()}日 ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function ProposalPanel({
  bookId,
  entities,
  proposals,
  commits,
  jobs,
  selectedJobId,
  selectedJobDetail,
  selectedProposalId,
  selectedDetail,
  loadingDetail,
  onSelectJob,
  onStartChapter,
  onStartVolume,
  onResumeJob,
  onStopJob,
  onDiscardJob,
  onSelectProposal,
  onConfirm,
  onReject,
  onRefresh,
  onUndo,
}: ProposalPanelProps) {
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const pending = proposals.filter((p) => p.status === "awaiting_author" || p.status === "stale");
  const awaitingCount = proposals.filter((p) => p.status === "awaiting_author").length;
  const selectedIsPending = pending.some((p) => p.id === selectedProposalId);

  useEffect(() => {
    const first = pending[0];
    if (first && !selectedIsPending) onSelectProposal(first.id);
  }, [pending[0]?.id, selectedIsPending, onSelectProposal]);

  async function runAction(key: string, fn: () => Promise<void>) {
    setBusyAction(key);
    try {
      await fn();
    } finally {
      setBusyAction(null);
    }
  }

  const reviewing = selectedDetail !== null && selectedIsPending ? selectedDetail : null;
  const reviewJob = reviewing ? (jobs.find((j) => j.proposalId === reviewing.summary.id) ?? null) : null;
  const recentCommits = commits.filter((c) => c.kind !== "undo").slice(0, 8);

  return (
    <section aria-label="写作" className="space-y-4">
      {loadingDetail && !reviewing && pending.length > 0 ? (
        <div className="arc-surface-card p-10 text-center text-sm opacity-65">正在打开…</div>
      ) : (
        reviewing && (
          <ProposalReview
            key={reviewing.summary.id}
            detail={reviewing}
            entities={entities}
            spend={reviewJob ? { tokens: reviewJob.tokens, cny: reviewJob.apiCny } : null}
            busyAction={busyAction}
            onConfirm={() => void runAction("confirm", () => onConfirm(reviewing.summary.id, reviewing.contentHash))}
            onReject={(reason) => void runAction("reject", () => onReject(reviewing.summary.id, reason))}
            onRefresh={() => void runAction("refresh", () => onRefresh(reviewing.summary.id))}
          />
        )
      )}

      {pending.length > 1 && (
        <div className="arc-surface-card flex flex-wrap items-center gap-2 px-5 py-3 text-sm">
          <span className="opacity-70">还有 {pending.length - 1} 项等你过目：</span>
          {pending.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => onSelectProposal(p.id)}
              aria-current={p.id === selectedProposalId ? "true" : undefined}
              className={`rounded-full px-3 py-1 text-xs ${
                p.id === selectedProposalId ? "arc-glass-pill-active" : "border border-[var(--arc-border-strong)]"
              }`}
            >
              {p.title}
            </button>
          ))}
        </div>
      )}

      <JobPipelineStrip
        bookId={bookId}
        jobs={jobs}
        selectedJobId={selectedJobId}
        selectedJobDetail={selectedJobDetail}
        hasOpenProposal={awaitingCount > 0}
        onSelectJob={onSelectJob}
        onStartChapter={onStartChapter}
        onStartVolume={onStartVolume}
        onResumeJob={onResumeJob}
        onStopJob={onStopJob}
        onDiscardJob={onDiscardJob}
      />

      <div className="arc-surface-card p-5">
        <h3 className="text-sm font-semibold">最近采用</h3>
        {recentCommits.length === 0 ? (
          <p className="mt-3 text-sm opacity-65">还没有采用过任何内容。</p>
        ) : (
          <ul className="mt-3 divide-y divide-[var(--arc-border)]" aria-label="采用记录">
            {recentCommits.map((c) => (
              <li key={c.revision} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm">
                <div className="min-w-0">
                  <p className="truncate font-medium">{c.title}</p>
                  <p className="text-xs opacity-60">
                    {formatWhen(c.createdAt)}
                    {c.status !== "committed" ? ` · ${PROPOSAL_STATUS_LABEL[c.status]}` : ""}
                  </p>
                </div>
                {c.undoable && (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void runAction(`undo-${c.revision}`, () => onUndo(c.revision))}
                    className="inline-flex items-center gap-1 rounded-xl border border-[var(--arc-border-strong)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--arc-accent-soft)] disabled:opacity-45"
                  >
                    <UndoIcon className="h-3 w-3" />
                    {busyAction === `undo-${c.revision}` ? "撤回中…" : "撤回"}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
