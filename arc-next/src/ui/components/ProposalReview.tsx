import { useState } from "react";
import type { Dimension, Issue, Kind, Review } from "../../shared/domain.ts";
import { recapVolume } from "../../shared/domain.ts";
import type { Entity } from "../../shared/ipc.ts";
import type { ProposalDetail } from "../lib/types.ts";
import { KIND_LABEL, PROPOSAL_STATUS_LABEL, SOURCE_KIND_LABEL } from "../lib/labels.ts";
import { entitySummary, entityTitle, formatBodyPreview, formatSpend, nameLookup, type NameOf } from "../lib/format.ts";

const CHECK_PASSED: Record<Dimension, string> = {
  character: "人物言行和前文一致",
  hook: "伏笔推进正常",
  timeline: "时间线没有矛盾",
  style: "文风符合你的偏好",
};

const CHECK_NAME: Record<Dimension, string> = {
  character: "人物",
  hook: "伏笔",
  timeline: "时间线",
  style: "文风",
};

function readable(kind: Kind, id: string, body: unknown, nameOf: NameOf): { title: string; summary: string } {
  if (body === null || body === undefined) return { title: id, summary: "" };
  try {
    const entity = { kind, id, body } as unknown as Entity;
    return { title: entityTitle(entity, nameOf), summary: entitySummary(entity, nameOf) };
  } catch {
    return { title: id, summary: formatBodyPreview(body) };
  }
}

function CheckSummary({ issues, reviews }: { issues: Issue[]; reviews: Review[] }) {
  const visible = issues.filter((i) => i.level !== "note");
  if (reviews.length === 0 && visible.length === 0) return null;
  const dimensions: Dimension[] = ["character", "hook", "timeline", "style"];
  return (
    <div className="rounded-2xl border border-[var(--arc-border)] p-4">
      <h4 className="text-sm font-semibold">自动检查</h4>
      <ul className="mt-2.5 space-y-2 text-sm leading-relaxed">
        {dimensions.map((d) => {
          const review = reviews.find((r) => r.dimension === d);
          const found = visible.filter((i) => i.dimension === d);
          if (review?.status === "unverified") {
            return (
              <li key={d} className="flex gap-2">
                <span className="font-bold text-slate-500">–</span>
                <span className="opacity-80">{CHECK_NAME[d]}：这次没能检查，不代表没有问题</span>
              </li>
            );
          }
          if (found.length === 0) {
            if (!review) return null;
            return (
              <li key={d} className="flex gap-2">
                <span className="font-bold text-emerald-600">✓</span>
                <span>{CHECK_PASSED[d]}</span>
              </li>
            );
          }
          return found.map((iss, idx) => (
            <li key={`${d}-${idx}`} className="flex gap-2">
              <span className={`font-bold ${iss.level === "block" ? "text-rose-600" : "text-amber-600"}`}>!</span>
              <span>
                <span className="font-medium">{CHECK_NAME[d]}：</span>
                {iss.message}
                {iss.quote && <span className="mt-0.5 block text-xs opacity-65">原文：“{iss.quote}”</span>}
              </span>
            </li>
          ));
        })}
      </ul>
    </div>
  );
}

interface ProposalReviewProps {
  detail: ProposalDetail;
  entities: Entity[];
  spend: { tokens: number; cny: number } | null;
  busyAction: string | null;
  onConfirm: () => void;
  onReject: (reason: string) => void;
  onRefresh: () => void;
}

export function ProposalReview({ detail, entities, spend, busyAction, onConfirm, onReject, onRefresh }: ProposalReviewProps) {
  const [rejecting, setRejecting] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [showFull, setShowFull] = useState(false);

  const { summary, content, diff, evidence, chapterBefore } = detail;
  const nameOf = nameLookup([
    ...entities,
    ...diff.filter((d) => d.after !== null).map((d) => ({ kind: d.kind, id: d.id, body: d.after }) as unknown as Entity),
  ]);
  const chapter = content.chapter;
  const awaiting = summary.status === "awaiting_author";
  const staleCitations = evidence?.citations.filter((c) => c.stale) ?? [];
  const isFoundation = chapter === null && diff.length > 0 && summary.chapter === null;
  const chapterText = chapter?.text ?? "";
  const longText = chapterText.length > 600;
  const hasSide =
    evidence !== null &&
    (evidence.reviews.length > 0 ||
      evidence.issues.some((i) => i.level !== "note") ||
      evidence.gaps.length > 0 ||
      staleCitations.length > 0);

  const eyebrow = awaiting
    ? chapter
      ? "新章节已写好，等你过目"
      : content.changes.length > 0 && content.changes.some((c) => c.kind === "outline") && content.changes.every((c) => c.kind === "outline" || (c.kind === "summary" && recapVolume(c.id) !== undefined))
        ? "章纲已排好，等你过目"
        : isFoundation
        ? "故事设定已生成，等你过目"
        : "建议的设定更新，等你过目"
    : PROPOSAL_STATUS_LABEL[summary.status];

  return (
    <section aria-label="审阅待采用内容" className="arc-surface-card space-y-5 p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className={`text-xs font-semibold ${awaiting ? "text-amber-700 dark:text-amber-300" : "opacity-65"}`}>
            {eyebrow}
          </p>
          <h3 className="mt-1 text-xl font-semibold tracking-tight">
            {chapter ? `第 ${chapter.number} 章 · ${chapter.title}` : summary.title}
          </h3>
          {summary.reason && <p className="mt-1 text-xs opacity-70">备注：{summary.reason}</p>}
        </div>
        <div className="text-right text-xs opacity-65">
          {chapter && chapter.text !== null && (
            <p>
              {chapter.text.length.toLocaleString()} 字 · 约 {Math.max(1, Math.round(chapter.text.length / 400))} 分钟读完
            </p>
          )}
          {spend && spend.tokens + spend.cny > 0 && <p className="mt-0.5">这一版用了 {formatSpend(spend.tokens, spend.cny)}</p>}
        </div>
      </div>

      <div
        className={`grid grid-cols-1 gap-5 ${
          hasSide ? "xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]" : ""
        }`}
      >
        <div className="min-w-0 space-y-4">
          {chapter &&
            (chapterBefore !== null ? (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="rounded-2xl border border-[var(--arc-border)] bg-[var(--arc-surface-subtle)] p-4 text-sm leading-7 whitespace-pre-wrap">
                  <p className="mb-1.5 text-xs font-semibold opacity-70">原来的正文</p>
                  {chapterBefore}
                </div>
                <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/5 p-4 text-sm leading-7 whitespace-pre-wrap">
                  <p className="mb-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">新的正文</p>
                  {chapter.text ?? "（删除这一章）"}
                </div>
              </div>
            ) : (
              <article className="rounded-2xl border border-[var(--arc-border)] bg-[var(--arc-surface-subtle)] px-5 py-4 text-[15px] leading-[1.9]">
                <div className={`whitespace-pre-wrap ${longText && !showFull ? "max-h-72 overflow-hidden" : ""}`}>
                  {chapter.text ?? "（删除这一章）"}
                </div>
                {longText && (
                  <button
                    type="button"
                    onClick={() => setShowFull((v) => !v)}
                    className="mt-3 text-sm font-semibold text-sky-700 hover:underline dark:text-sky-300"
                  >
                    {showFull ? "收起" : "展开全文"}
                  </button>
                )}
              </article>
            ))}

          {diff.length > 0 && (
            <div className="rounded-2xl border border-[var(--arc-border)] p-4">
              <h4 className="text-sm font-semibold">
                {awaiting ? "采用后，故事设定会这样更新" : "涉及的设定"}（{diff.length} 条）
              </h4>
              <ul className="mt-2.5 space-y-2">
                {diff.map((d, idx) => {
                  const action = d.before === null ? "新增" : d.after === null ? "删除" : "更新";
                  const after = readable(d.kind, d.id, d.after ?? d.before, nameOf);
                  const before = d.before !== null && d.after !== null ? readable(d.kind, d.id, d.before, nameOf) : null;
                  return (
                    <li key={`${d.kind}:${d.id}:${idx}`} className="text-sm">
                      <details className="group">
                        <summary className="cursor-pointer list-none leading-relaxed">
                          <span className="mr-1.5 rounded-md bg-[var(--arc-accent-soft)] px-1.5 py-0.5 text-xs">
                            {action}
                            {KIND_LABEL[d.kind]}
                          </span>
                          <span className="font-medium">{after.title}</span>
                          <span className="ml-1.5 text-xs text-sky-700 group-open:hidden dark:text-sky-300">对比</span>
                        </summary>
                        <div className="mt-2 grid grid-cols-1 gap-2 md:grid-cols-2">
                          <div className="rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface-subtle)] p-3 text-xs leading-6">
                            <p className="font-semibold opacity-70">之前</p>
                            <p className="mt-1 whitespace-pre-wrap">
  {d.before === null ? "（还没有）" : (before ?? readable(d.kind, d.id, d.before, nameOf)).summary || "（无内容）"}
</p>
                          </div>
                          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3 text-xs leading-6">
                            <p className="font-semibold text-emerald-700 dark:text-emerald-300">之后</p>
                            <p className="mt-1 whitespace-pre-wrap">
  {d.after === null ? "（删除）" : after.summary || "（无内容）"}
</p>
                          </div>
                        </div>
                        {d.quote && <p className="mt-1.5 text-xs opacity-70">出自原文：“{d.quote}”</p>}
                      </details>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>

        <div className={hasSide ? "min-w-0 space-y-4" : "hidden"}>
          {evidence && <CheckSummary issues={evidence.issues} reviews={evidence.reviews} />}

          {staleCitations.length > 0 && (
            <div className="rounded-2xl border border-rose-500/40 bg-rose-500/8 p-4 text-sm">
              <p className="font-semibold text-rose-700 dark:text-rose-300">写完之后，这些参考内容又改过：</p>
              <ul className="mt-1.5 list-disc space-y-0.5 pl-5">
                {staleCitations.map((c, i) => (
                  <li key={i}>
                    {SOURCE_KIND_LABEL[c.source] ?? c.source}：{c.label}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {evidence && evidence.gaps.length > 0 && (
            <div className="rounded-2xl border border-amber-500/35 bg-amber-500/8 p-4 text-sm">
              <p className="font-semibold text-amber-800 dark:text-amber-200">写这一章时缺少的信息</p>
              <ul className="mt-1.5 list-disc space-y-0.5 pl-5">
                {evidence.gaps.map((g, i) => (
                  <li key={i}>{g}</li>
                ))}
              </ul>
            </div>
          )}

        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2.5 border-t border-[var(--arc-border)] pt-4">
        {awaiting ? (
          rejecting ? (
            <>
              <input
                type="text"
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="哪里不满意？（可不填）"
                aria-label="不满意的原因"
                className="min-w-[14rem] flex-1 rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface-subtle)] px-3.5 py-2.5 text-sm outline-none focus:border-[var(--arc-focus)]"
              />
              <button
                type="button"
                onClick={() => setRejecting(false)}
                className="rounded-xl border border-[var(--arc-border-strong)] px-4 py-2.5 text-sm hover:bg-[var(--arc-accent-soft)]"
              >
                取消
              </button>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => {
                  onReject(rejectReason.trim());
                  setRejectReason("");
                  setRejecting(false);
                }}
                className="arc-glass-pill-active rounded-xl px-4 py-2.5 text-sm font-semibold disabled:opacity-45"
              >
                {busyAction === "reject" ? "处理中…" : "放弃这一版"}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={onConfirm}
                className="arc-glass-pill-active rounded-xl px-6 py-2.5 text-sm font-semibold transition hover:opacity-90 disabled:opacity-45"
              >
                {busyAction === "confirm" ? "正在采用…" : chapter ? "采用这一章" : "采用"}
              </button>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => setRejecting(true)}
                className="rounded-xl border border-[var(--arc-border-strong)] px-4 py-2.5 text-sm hover:bg-[var(--arc-accent-soft)] disabled:opacity-45"
              >
                不满意，不要这一版
              </button>
              <span className="text-xs opacity-60">采用后可以撤回</span>
            </>
          )
        ) : summary.status === "stale" ? (
          <>
            <p className="text-sm opacity-75">写好之后故事设定又变了，可以按最新设定重新整理。</p>
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={onRefresh}
              className="arc-glass-pill-active rounded-xl px-4 py-2.5 text-sm font-semibold disabled:opacity-45"
            >
              {busyAction === "refresh" ? "更新中…" : "按最新设定更新"}
            </button>
          </>
        ) : (
          <p className="text-sm opacity-70">这一项{PROPOSAL_STATUS_LABEL[summary.status]}。</p>
        )}
      </div>
    </section>
  );
}
