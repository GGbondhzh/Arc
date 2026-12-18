import { useState } from "react";
import type { FormattedError } from "../lib/format.ts";
import type { EngineStatus } from "../lib/types.ts";

export interface SuccessBanner {
  tone: "success";
  title: string;
  detail: string;
}

export type FeedbackBanner = SuccessBanner | ({ tone: "error" } & FormattedError);

type ConfirmProposal = (
  proposalId: string,
  contentHash: string,
  acknowledgeStale?: boolean,
  overrideReason?: string,
) => Promise<void>;

export function EngineNotices({ engineStatus }: { engineStatus: EngineStatus | null }) {
  if (!engineStatus) return null;
  return (
    <>
      {engineStatus.scripted && (
        <div
          role="status"
          className="arc-surface-card border-amber-500/45 bg-amber-500/10 px-5 py-3 text-xs text-amber-900 dark:text-amber-200"
        >
          <strong>测试模式：内容由内置脚本生成，不是真实写作。</strong>
        </div>
      )}
      {engineStatus.problems.length > 0 && (
        <div role="alert" className="arc-surface-card border-rose-500/55 bg-rose-500/10 px-5 py-4 text-sm">
          <p className="font-semibold text-rose-700 dark:text-rose-300">
            检查到本地数据可能有问题，已暂停保存来保护你的稿子
          </p>
          <details className="mt-2 text-xs">
            <summary className="cursor-pointer opacity-80">查看 {engineStatus.problems.length} 项明细</summary>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              {engineStatus.problems.map((p, i) => (
                <li key={i}>{p}</li>
              ))}
            </ul>
          </details>
        </div>
      )}
    </>
  );
}

interface FeedbackNoticeProps {
  feedback: FeedbackBanner;
  onClose: () => void;
  onConfirm: ConfirmProposal;
}

export function FeedbackNotice({ feedback, onClose, onConfirm }: FeedbackNoticeProps) {
  const [overrideReason, setOverrideReason] = useState("");
  const isError = feedback.tone === "error";

  return (
    <div
      role={isError ? "alert" : "status"}
      className={`arc-surface-card space-y-3 px-4 py-3.5 text-sm ${
        isError ? "border-rose-500/45 bg-rose-500/8" : "border-emerald-500/40 bg-emerald-500/8"
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p
            className={`font-semibold ${
              isError ? "text-rose-700 dark:text-rose-300" : "text-emerald-800 dark:text-emerald-200"
            }`}
          >
            {feedback.title}
          </p>
          {(feedback.tone === "success" || feedback.detail !== feedback.title) && (
            <p className="mt-0.5 text-xs opacity-85">{feedback.detail}</p>
          )}
          {feedback.tone === "error" && feedback.problems && (
            <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-xs opacity-85">
              {feedback.problems.map((p, i) => (
                <li key={i}>{p}</li>
              ))}
            </ul>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-full border border-[var(--arc-border-strong)] px-2.5 py-1 text-xs font-medium hover:bg-[var(--arc-accent-soft)]"
        >
          关闭
        </button>
      </div>

      {feedback.tone === "error" && feedback.humanEdited && (
        <div className="grid grid-cols-1 gap-3 border-t border-rose-500/20 pt-3 md:grid-cols-2">
          <div className="rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] p-3 text-xs leading-6 whitespace-pre-wrap">
            <p className="mb-1 font-semibold opacity-75">当初采用时的版本</p>
            {feedback.humanEdited.committed}
          </div>
          <div className="rounded-xl border border-amber-500/40 bg-[var(--arc-surface)] p-3 text-xs leading-6 whitespace-pre-wrap">
            <p className="mb-1 font-semibold text-amber-800 dark:text-amber-200">你修改后的版本（已保留）</p>
            {feedback.humanEdited.current}
          </div>
        </div>
      )}

      {feedback.tone === "error" && feedback.staleCitations && feedback.staleProposal && (
        <div className="space-y-2.5 border-t border-rose-500/20 pt-3 text-xs">
          <p className="font-semibold text-rose-700 dark:text-rose-300">这一章写好之后，下面这些设定又改过：</p>
          <ul className="list-disc space-y-0.5 pl-5 opacity-90">
            {feedback.staleCitations.map((c, idx) => (
              <li key={idx}>
                {c.label}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                void onConfirm(feedback.staleProposal!.proposalId, feedback.staleProposal!.contentHash, true)
              }
              className="arc-glass-pill-active rounded-full px-4 py-1.5 text-xs font-semibold"
            >
              仍然采用
            </button>
            <span className="opacity-70">或者选“不满意，重写”，按最新设定重新写这一章。</span>
          </div>
        </div>
      )}

      {feedback.tone === "error" && feedback.blockingIssues && feedback.blockingProposal && (
        <div className="space-y-2.5 border-t border-rose-500/20 pt-3 text-xs">
          <p className="font-semibold text-rose-700 dark:text-rose-300">
            这一章有明显问题。如果仍要采用，请写一句原因，会和这一章一起记录下来：
          </p>
          <ul className="list-disc space-y-1 pl-5 opacity-90">
            {feedback.blockingIssues.map((iss, idx) => (
              <li key={idx}>
                {iss.message}
                {iss.fact ? `（依据：${iss.fact}）` : ""}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={overrideReason}
              onChange={(e) => setOverrideReason(e.target.value)}
              placeholder="为什么仍要采用？"
              aria-label="仍要采用的原因"
              className="min-w-[14rem] flex-1 rounded-full border border-rose-500/40 bg-[var(--arc-surface)] px-3.5 py-1.5 text-xs outline-none focus:border-[var(--arc-focus)]"
            />
            <button
              type="button"
              disabled={!overrideReason.trim()}
              onClick={() =>
                void onConfirm(
                  feedback.blockingProposal!.proposalId,
                  feedback.blockingProposal!.contentHash,
                  undefined,
                  overrideReason.trim(),
                )
              }
              className="arc-glass-pill-active rounded-full px-4 py-1.5 text-xs font-semibold disabled:opacity-45"
            >
              写明原因并采用
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
