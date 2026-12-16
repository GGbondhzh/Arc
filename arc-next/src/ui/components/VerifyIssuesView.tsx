import { useState } from "react";
import type { Dimension, Issue, Review } from "../../shared/domain.ts";
import { DIMENSION_LABEL } from "../lib/arc-client.ts";

const DIMENSIONS: Dimension[] = ["character", "hook", "timeline", "style"];

const LEVEL_LABEL: Record<Issue["level"], string> = {
  block: "阻断",
  should_fix: "需修订",
  note: "提示",
};

const LEVEL_ORDER: Record<Issue["level"], number> = {
  block: 0,
  should_fix: 1,
  note: 2,
};

function levelTone(level: Issue["level"]): string {
  switch (level) {
    case "block":
      return "border-rose-500/50 bg-rose-500/15 text-rose-800 dark:text-rose-200";
    case "should_fix":
      return "border-amber-500/45 bg-amber-500/14 text-amber-800 dark:text-amber-200";
    case "note":
      return "border-[var(--arc-border-strong)] bg-[var(--arc-accent-soft)]";
  }
}

interface VerifyIssuesViewProps {
  issues: Issue[];
  reviews?: Review[];
  title?: string;
}

export function VerifyIssuesView({
  issues,
  reviews = [],
  title = "四路核验结果",
}: VerifyIssuesViewProps) {
  const [dimFilter, setDimFilter] = useState<Dimension | "all">("all");

  if (issues.length === 0 && reviews.length === 0) return null;

  const blockCount = issues.filter((i) => i.level === "block").length;
  const shouldFixCount = issues.filter((i) => i.level === "should_fix").length;
  const filtered = (
    dimFilter === "all" ? issues : issues.filter((i) => i.dimension === dimFilter)
  )
    .slice()
    .sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level]);

  return (
    <div
      role="region"
      aria-label={title}
      className="space-y-3 rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface-subtle)] p-3.5 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-semibold">
          {title}（共 {issues.length} 条问题
          {blockCount > 0 ? ` · ${blockCount} 阻断` : ""}
          {shouldFixCount > 0 ? ` · ${shouldFixCount} 需修订` : ""}）
        </p>
        {issues.length > 0 && (
          <div className="flex flex-wrap gap-1" role="tablist" aria-label="按核验维度筛选">
            <button
              type="button"
              role="tab"
              aria-selected={dimFilter === "all"}
              onClick={() => setDimFilter("all")}
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition ${
                dimFilter === "all"
                  ? "arc-glass-pill-active"
                  : "border border-[var(--arc-border)] hover:bg-[var(--arc-accent-soft)]"
              }`}
            >
              全部 ({issues.length})
            </button>
            {DIMENSIONS.map((d) => {
              const count = issues.filter((i) => i.dimension === d).length;
              return (
                <button
                  key={d}
                  type="button"
                  role="tab"
                  aria-selected={dimFilter === d}
                  onClick={() => setDimFilter(d)}
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition ${
                    dimFilter === d
                      ? "arc-glass-pill-active"
                      : "border border-[var(--arc-border)] hover:bg-[var(--arc-accent-soft)]"
                  }`}
                >
                  {DIMENSION_LABEL[d]} ({count})
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Four-dimension reviewer status strip (unverified is explicitly NOT a pass) */}
      {reviews.length > 0 && (
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4" aria-label="四路核验器状态">
          {reviews.map((rev) => {
            const unverified = rev.status === "unverified";
            return (
              <div
                key={rev.dimension}
                className={`rounded-xl border p-2.5 ${
                  unverified
                    ? "border-rose-500/45 bg-rose-500/10"
                    : "border-[var(--arc-border)] bg-[var(--arc-surface)]"
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="font-semibold">{DIMENSION_LABEL[rev.dimension]}</span>
                  <span
                    className={`rounded-full px-2 py-0.2 text-[10px] font-semibold ${
                      unverified
                        ? "bg-rose-500/20 text-rose-800 dark:text-rose-200"
                        : "bg-emerald-500/15 text-emerald-800 dark:text-emerald-200"
                    }`}
                  >
                    {unverified ? "未核验" : "已核验"}
                  </span>
                </div>
                {unverified ? (
                  <p className="mt-1 text-[11px] text-rose-700 dark:text-rose-300">
                    {rev.reason ?? "核验器未返回结果，不视为通过"}
                  </p>
                ) : (
                  <p className="mt-1 font-mono text-[10px] opacity-70">
                    有效发现 {rev.findings}
                    {rev.discarded > 0 ? ` · 丢弃无引用 ${rev.discarded}` : ""}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}

      {filtered.length > 0 && (
        <ul className="space-y-2">
          {filtered.map((iss, idx) => (
            <li
              key={`${iss.dimension}-${iss.code}-${idx}`}
              className="rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface)] p-3"
            >
              <div className="flex flex-wrap items-center gap-1.5">
                <span className={`rounded-full border px-2 py-0.2 text-[10px] font-semibold ${levelTone(iss.level)}`}>
                  {LEVEL_LABEL[iss.level]}
                </span>
                <span className="rounded border border-[var(--arc-border-strong)] px-1.5 py-0.2 text-[10px] font-medium">
                  {DIMENSION_LABEL[iss.dimension]}
                </span>
                <span className="rounded bg-[var(--arc-accent-soft)] px-1.5 py-0.2 text-[10px] opacity-75">
                  {iss.source === "rule" ? "规则" : "模型意见，仅供参考"}
                </span>
                {iss.code === "REVIEW_CONFLICT" && (
                  <span className="rounded-full border border-amber-500/50 bg-amber-500/15 px-2 py-0.2 text-[10px] font-semibold text-amber-800 dark:text-amber-200">
                    核验器结论冲突 · 由作者裁决
                  </span>
                )}
                <span className="font-mono text-[10px] opacity-65">{iss.code}</span>
              </div>
              <p className="mt-1.5 leading-relaxed">{iss.message}</p>
              {iss.quote && (
                <p className="mt-1.5 border-l-2 border-[var(--arc-border-strong)] pl-2.5 text-[11px] opacity-80">
                  原文引用：{iss.quote}
                </p>
              )}
              {iss.fact && (
                <p className="mt-1 font-mono text-[11px] opacity-70">真相依据：{iss.fact}</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
