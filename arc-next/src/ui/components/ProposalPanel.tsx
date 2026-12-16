import { useMemo, useState } from "react";
import {
  ENTITY_KIND_LABEL,
  PROPOSAL_STATUS_LABEL,
  type ApproveOptions,
  type ProposalItem,
  type ProposalStatus,
} from "../lib/r1-client.ts";
import { UndoIcon } from "./ArcIcons.tsx";

interface ProposalPanelProps {
  currentRevision: number;
  proposals: ProposalItem[];
  onApprove: (id: string, options?: ApproveOptions) => void;
  onReject: (id: string, note?: string) => void;
  onRevert: (id: string) => void;
}

type StatusFilter = "all" | "pending" | "committed" | "closed";

function statusTone(status: ProposalStatus): string {
  switch (status) {
    case "awaiting_author":
      return "border-amber-500/40 bg-amber-500/12 text-amber-800 dark:text-amber-200";
    case "committed":
      return "border-emerald-500/40 bg-emerald-500/12 text-emerald-800 dark:text-emerald-200";
    case "reverted":
    case "rejected":
      return "border-slate-400/40 bg-slate-500/10 text-slate-700 dark:text-slate-300";
    case "stale":
      return "border-rose-500/40 bg-rose-500/12 text-rose-800 dark:text-rose-200";
    default:
      return "border-[var(--arc-border-strong)] bg-[var(--arc-accent-soft)]";
  }
}

export function ProposalPanel({
  currentRevision,
  proposals,
  onApprove,
  onReject,
  onRevert,
}: ProposalPanelProps) {
  const [filter, setFilter] = useState<StatusFilter>("all");
  const [selectedId, setSelectedId] = useState<string>(proposals[0]?.id ?? "");
  const [overrideChecked, setOverrideChecked] = useState<Record<string, boolean>>({});
  const [rejectNote, setRejectNote] = useState("");

  const filtered = useMemo(() => {
    return proposals.filter((p) => {
      if (filter === "pending") return p.status === "awaiting_author";
      if (filter === "committed") return p.status === "committed";
      if (filter === "closed") return p.status === "rejected" || p.status === "reverted" || p.status === "stale";
      return true;
    });
  }, [proposals, filter]);

  const active = useMemo(() => {
    return filtered.find((p) => p.id === selectedId) ?? filtered[0] ?? null;
  }, [filtered, selectedId]);

  const blockingConflicts = useMemo(
    () => (active ? active.conflicts.filter((c) => c.severity === "blocking") : []),
    [active],
  );

  const selectedOverrides = useMemo(() => {
    if (!active) return [];
    return blockingConflicts
      .filter((c) => overrideChecked[`${active.id}:${c.code}`])
      .map((c) => c.code);
  }, [active, blockingConflicts, overrideChecked]);

  const pendingCount = proposals.filter((p) => p.status === "awaiting_author").length;
  const committedCount = proposals.filter((p) => p.status === "committed").length;

  return (
    <section aria-label="提案决策门" className="space-y-4">
      <div className="arc-surface-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-medium tracking-wide uppercase opacity-60">
              作者确认闸门 · 当前真相基线 r{currentRevision}
            </p>
            <h2 className="mt-1 text-xl font-semibold tracking-tight">
              提案审阅、确认落盘与安全撤销
            </h2>
            <p className="mt-1 text-sm opacity-75">
              模型产物仅作为待审提案存在；确认后以原子事务推进真相版本，撤销前自动校验哈希以防覆盖手工改稿。
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="提案状态筛选">
            {(
              [
                ["all", `全部 (${proposals.length})`],
                ["pending", `待确认 (${pendingCount})`],
                ["committed", `已落盘 (${committedCount})`],
                ["closed", "已结束 / 过时"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={filter === key}
                onClick={() => setFilter(key)}
                className={`rounded-full px-3 py-1.5 text-xs font-medium transition ${
                  filter === key
                    ? "arc-glass-pill-active"
                    : "border border-[var(--arc-border)] hover:bg-[var(--arc-accent-soft)]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,21rem)_minmax(0,1fr)]">
        <div className="arc-surface-card p-3">
          {filtered.length === 0 ? (
            <p className="p-6 text-center text-sm opacity-65">当前筛选下没有提案。</p>
          ) : (
            <ul className="space-y-1.5" aria-label="提案列表">
              {filtered.map((item) => {
                const isSelected = active?.id === item.id;
                const hasBlocking = item.conflicts.some((c) => c.severity === "blocking");
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(item.id)}
                      aria-current={isSelected ? "true" : undefined}
                      className={`w-full rounded-2xl p-3.5 text-left transition ${
                        isSelected
                          ? "bg-[var(--arc-accent-soft)] ring-1 ring-[var(--arc-border-strong)]"
                          : "hover:bg-[var(--arc-accent-soft)]/60"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${statusTone(item.status)}`}
                        >
                          {PROPOSAL_STATUS_LABEL[item.status]}
                        </span>
                        <span className="font-mono text-[11px] opacity-60">
                          Ch.{item.chapter} · base r{item.baseRevision}
                        </span>
                      </div>
                      <p className="mt-1.5 text-sm font-semibold leading-snug">{item.title}</p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] opacity-70">
                        <span>{item.diffs.length} 处事实变更</span>
                        {hasBlocking && (
                          <span className="font-semibold text-rose-600 dark:text-rose-400">
                            · 含阻断冲突
                          </span>
                        )}
                        {item.humanEditedAfterCommit && (
                          <span className="font-semibold text-amber-700 dark:text-amber-300">
                            · 作者已手工改稿
                          </span>
                        )}
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="arc-surface-card p-6">
          {!active ? (
            <p className="py-12 text-center text-sm opacity-65">请选择左侧提案查看 Diff 与证据。</p>
          ) : (
            <div className="space-y-6">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--arc-border)] pb-4">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${statusTone(active.status)}`}
                    >
                      {PROPOSAL_STATUS_LABEL[active.status]}
                    </span>
                    <span className="font-mono text-xs opacity-60">{active.id}</span>
                    <span className="font-mono text-xs opacity-60">
                      base r{active.baseRevision}
                      {active.commitRevision !== undefined ? ` → r${active.commitRevision}` : ""}
                    </span>
                  </div>
                  <h3 className="text-xl font-semibold tracking-tight">{active.title}</h3>
                  <p className="text-sm opacity-80">{active.summary}</p>
                </div>
                <div className="text-right font-mono text-[11px] opacity-60">
                  <p>sha256: {active.contentHash.slice(0, 12)}…</p>
                  <p className="mt-0.5">{active.committedAt ? `提交于 ${active.committedAt}` : `创建于 ${active.createdAt}`}</p>
                </div>
              </div>

              {blockingConflicts.length > 0 && (
                <div
                  role="region"
                  aria-label="阻断级冲突"
                  className="rounded-2xl border border-rose-500/35 bg-rose-500/8 p-4"
                >
                  <p className="text-sm font-semibold text-rose-700 dark:text-rose-300">
                    检测到 {blockingConflicts.length} 项阻断冲突（须显式勾选放行后方可确认）
                  </p>
                  <ul className="mt-2.5 space-y-2">
                    {blockingConflicts.map((c) => {
                      const key = `${active.id}:${c.code}`;
                      const checked = Boolean(overrideChecked[key]);
                      return (
                        <li key={c.code} className="rounded-xl border border-rose-500/20 bg-[var(--arc-surface)] p-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-mono text-xs font-semibold text-rose-700 dark:text-rose-300">
                              {c.code}
                            </span>
                            {c.ref && <span className="font-mono text-[11px] opacity-60">{c.ref}</span>}
                          </div>
                          <p className="mt-1 text-sm">{c.message}</p>
                          {active.status === "awaiting_author" && (
                            <label className="mt-2.5 flex cursor-pointer items-center gap-2 text-xs font-medium">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) =>
                                  setOverrideChecked((prev) => ({
                                    ...prev,
                                    [key]: e.target.checked,
                                  }))
                                }
                                className="h-4 w-4 rounded accent-rose-600"
                              />
                              <span>我已核对并决定显式放行此项冲突（记录至确认审计）</span>
                            </label>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              {active.humanEditedAfterCommit && active.humanEditedMeta && (
                <div className="rounded-2xl border border-amber-500/35 bg-amber-500/10 p-4 text-sm">
                  <p className="font-semibold text-amber-800 dark:text-amber-200">
                    手工编辑保护已激活（ARC_HUMAN_EDITED）
                  </p>
                  <p className="mt-1 text-xs leading-relaxed opacity-85">
                    文件 <code className="font-mono">{active.humanEditedMeta.filePath}</code> 在提交后已被作者修改（提交哈希{" "}
                    <code className="font-mono">{active.humanEditedMeta.expectedHash}</code> → 当前{" "}
                    <code className="font-mono">{active.humanEditedMeta.actualHash}</code>
                    ）。尝试撤销将被安全拦截，不会覆盖你的正文。
                  </p>
                </div>
              )}

              <div>
                <h4 className="text-xs font-semibold tracking-wide uppercase opacity-60">
                  真相变更对比（Before / After）
                </h4>
                <div className="mt-2.5 space-y-3">
                  {active.diffs.map((diff, idx) => (
                    <div key={`${diff.entityId}-${idx}`} className="arc-surface-subtle p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="rounded border border-[var(--arc-border-strong)] px-2 py-0.5 text-[11px] font-medium">
                            {ENTITY_KIND_LABEL[diff.entityKind]}
                          </span>
                          <span className="text-sm font-semibold">{diff.entityTitle}</span>
                          <span className="text-xs opacity-65">· {diff.field}</span>
                        </div>
                        <span className="font-mono text-[11px] opacity-60">{diff.operation}</span>
                      </div>
                      <div className="mt-3 grid grid-cols-1 gap-2.5 md:grid-cols-2">
                        <div className="rounded-xl border border-rose-500/20 bg-rose-500/6 p-3 text-xs leading-relaxed">
                          <p className="font-semibold text-rose-700 dark:text-rose-300">变更前</p>
                          <p className="mt-1">{diff.before}</p>
                        </div>
                        <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/8 p-3 text-xs leading-relaxed">
                          <p className="font-semibold text-emerald-700 dark:text-emerald-300">变更后</p>
                          <p className="mt-1">{diff.after}</p>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <h4 className="text-xs font-semibold tracking-wide uppercase opacity-60">
                  支撑证据（{active.evidence.length} 条）
                </h4>
                <ul className="mt-2.5 space-y-2">
                  {active.evidence.map((ev, idx) => (
                    <li key={`${ev.ref}-${idx}`} className="arc-surface-subtle px-4 py-3 text-sm">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-medium">{ev.label}</span>
                        <span className="font-mono opacity-60">{ev.ref}</span>
                      </div>
                      <p className="mt-1 text-xs leading-relaxed opacity-85">{ev.excerpt}</p>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--arc-border)] pt-4">
                {active.status === "awaiting_author" || active.status === "stale" ? (
                  <>
                    <input
                      type="text"
                      value={rejectNote}
                      onChange={(e) => setRejectNote(e.target.value)}
                      placeholder="可选：填写审阅备注或拒绝原因…"
                      aria-label="审阅备注"
                      className="min-w-[14rem] flex-1 rounded-full border border-[var(--arc-border-strong)] bg-[var(--arc-surface-subtle)] px-4 py-2 text-xs outline-none focus:border-[var(--arc-focus)]"
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          onReject(active.id, rejectNote.trim() || undefined);
                          setRejectNote("");
                        }}
                        className="rounded-full border border-[var(--arc-border-strong)] px-4 py-2 text-xs font-semibold transition hover:bg-[var(--arc-accent-soft)]"
                      >
                        拒绝提案
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const opts: ApproveOptions = {};
                          if (selectedOverrides.length > 0) opts.overrideCodes = selectedOverrides;
                          if (rejectNote.trim()) opts.note = rejectNote.trim();
                          onApprove(active.id, opts);
                          setRejectNote("");
                        }}
                        className="arc-glass-pill-active rounded-full px-5 py-2 text-xs font-semibold transition hover:opacity-90"
                      >
                        {blockingConflicts.length > 0 && selectedOverrides.length === blockingConflicts.length
                          ? "放行冲突并确认落盘"
                          : "确认并写入真相库"}
                      </button>
                    </div>
                  </>
                ) : active.status === "committed" ? (
                  <>
                    <p className="text-xs opacity-70">
                      已落盘至 commit <code className="font-mono">{active.commitId}</code>（r{active.commitRevision}）。
                    </p>
                    <button
                      type="button"
                      onClick={() => onRevert(active.id)}
                      className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/40 bg-rose-500/10 px-4 py-2 text-xs font-semibold text-rose-700 transition hover:bg-rose-500/18 dark:text-rose-300"
                    >
                      <UndoIcon className="h-3.5 w-3.5" />
                      撤销此次提交
                    </button>
                  </>
                ) : (
                  <p className="text-xs opacity-70">
                    该提案已进入终态（{PROPOSAL_STATUS_LABEL[active.status]}）
                    {active.decisionNote ? ` · 备注：${active.decisionNote}` : ""}。
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
