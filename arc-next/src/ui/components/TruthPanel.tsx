import { useEffect, useMemo, useState } from "react";
import { KINDS, type Kind } from "../../shared/domain.ts";
import type { Entity } from "../../shared/ipc.ts";
import {
  KIND_LABEL,
  entitySummary,
  entityTitle,
  formatBodyPreview,
  type FactHistoryItem,
} from "../lib/arc-client.ts";

interface TruthPanelProps {
  bookTitle: string;
  currentRevision: number;
  viewingRevision: number;
  entities: Entity[];
  onSelectRevision: (revision: number) => void;
  loadHistory: (kind: Kind, id: string) => Promise<FactHistoryItem[]>;
}

export function TruthPanel({
  bookTitle,
  currentRevision,
  viewingRevision,
  entities,
  onSelectRevision,
  loadHistory,
}: TruthPanelProps) {
  const [kindFilter, setKindFilter] = useState<Kind | "all">("all");
  const [query, setQuery] = useState("");
  const [selectedKey, setSelectedKey] = useState<string>("");
  const [history, setHistory] = useState<FactHistoryItem[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entities.filter((e) => {
      if (kindFilter !== "all" && e.kind !== kindFilter) return false;
      if (!q) return true;
      return (
        e.id.toLowerCase().includes(q) ||
        entityTitle(e).toLowerCase().includes(q) ||
        entitySummary(e).toLowerCase().includes(q)
      );
    });
  }, [entities, kindFilter, query]);

  const active = useMemo(() => {
    return filtered.find((e) => `${e.kind}:${e.id}` === selectedKey) ?? filtered[0] ?? null;
  }, [filtered, selectedKey]);

  useEffect(() => {
    if (!active) {
      setHistory([]);
      return;
    }
    let cancelled = false;
    setLoadingHistory(true);
    loadHistory(active.kind, active.id)
      .then((rows) => {
        if (!cancelled) setHistory(rows);
      })
      .finally(() => {
        if (!cancelled) setLoadingHistory(false);
      });
    return () => {
      cancelled = true;
    };
  }, [active?.kind, active?.id, currentRevision, loadHistory]);

  const revisionOptions = useMemo(() => {
    const list: number[] = [];
    for (let r = currentRevision; r >= 0; r -= 1) list.push(r);
    return list;
  }, [currentRevision]);

  return (
    <section aria-label="真相事实浏览" className="space-y-4">
      <div className="arc-surface-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-medium tracking-wide uppercase opacity-60">
              真相库只读视图 · 《{bookTitle}》
            </p>
            <h2 className="mt-1 text-xl font-semibold tracking-tight">
              版本化故事事实（查看 r{viewingRevision}
              {viewingRevision < currentRevision ? ` · 历史快照，当前 r${currentRevision}` : " · 最新"}）
            </h2>
            <p className="mt-1 text-sm opacity-75">
              事实只能通过作者确认的提案写入数据库；支持按任意修订号回看历史快照。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <label className="flex items-center gap-1.5">
              <span className="opacity-70">修订号</span>
              <select
                aria-label="选择回看修订号"
                value={viewingRevision}
                onChange={(e) => onSelectRevision(Number(e.target.value))}
                className="rounded-full border border-[var(--arc-border-strong)] bg-[var(--arc-surface-subtle)] px-3 py-1 font-mono text-xs"
              >
                {revisionOptions.map((r) => (
                  <option key={r} value={r}>
                    r{r}
                    {r === currentRevision ? "（当前）" : ""}
                  </option>
                ))}
              </select>
            </label>
            <span className="rounded-full border border-[var(--arc-border-strong)] px-3 py-1 font-medium">
              共 {entities.length} 条实体
            </span>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <div role="tablist" aria-label="事实分类筛选" className="flex flex-wrap gap-1.5">
            <button
              type="button"
              role="tab"
              aria-selected={kindFilter === "all"}
              onClick={() => setKindFilter("all")}
              className={`rounded-full px-3 py-1.5 text-xs font-medium transition ${
                kindFilter === "all"
                  ? "arc-glass-pill-active"
                  : "border border-[var(--arc-border)] hover:bg-[var(--arc-accent-soft)]"
              }`}
            >
              全部 ({entities.length})
            </button>
            {KINDS.map((kind) => {
              const count = entities.filter((e) => e.kind === kind).length;
              const isSelected = kindFilter === kind;
              return (
                <button
                  key={kind}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => setKindFilter(kind)}
                  className={`rounded-full px-3 py-1.5 text-xs font-medium transition ${
                    isSelected
                      ? "arc-glass-pill-active"
                      : "border border-[var(--arc-border)] hover:bg-[var(--arc-accent-soft)]"
                  }`}
                >
                  {KIND_LABEL[kind]} ({count})
                </button>
              );
            })}
          </div>
          <label className="ml-auto flex items-center gap-2">
            <span className="sr-only">搜索事实</span>
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索 ID、角色、设定…"
              className="w-52 rounded-full border border-[var(--arc-border-strong)] bg-[var(--arc-surface-subtle)] px-3.5 py-1.5 text-xs outline-none focus:border-[var(--arc-focus)]"
            />
          </label>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
        <div className="arc-surface-card p-3">
          {filtered.length === 0 ? (
            <p className="p-6 text-center text-sm opacity-65">
              {entities.length === 0
                ? "当前修订号下暂无故事事实。前往「工作台」新建并确认提案即可写入。"
                : "没有匹配当前筛选条件的事实记录。"}
            </p>
          ) : (
            <ul className="space-y-1.5" aria-label="事实实体列表">
              {filtered.map((item) => {
                const key = `${item.kind}:${item.id}`;
                const isSelected = active && `${active.kind}:${active.id}` === key;
                return (
                  <li key={key}>
                    <button
                      type="button"
                      onClick={() => setSelectedKey(key)}
                      aria-current={isSelected ? "true" : undefined}
                      className={`w-full rounded-2xl p-3.5 text-left transition ${
                        isSelected
                          ? "bg-[var(--arc-accent-soft)] ring-1 ring-[var(--arc-border-strong)]"
                          : "hover:bg-[var(--arc-accent-soft)]/60"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="rounded-md border border-[var(--arc-border)] px-2 py-0.5 text-[11px] font-medium opacity-80">
                          {KIND_LABEL[item.kind]}
                        </span>
                        <span className="font-mono text-[11px] opacity-60">
                          v{item.version} · r{item.revision}
                        </span>
                      </div>
                      <p className="mt-1.5 font-semibold tracking-tight">{entityTitle(item)}</p>
                      <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed opacity-75">
                        {entitySummary(item)}
                      </p>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="arc-surface-card p-6">
          {!active ? (
            <p className="py-12 text-center text-sm opacity-65">请选择左侧实体查看结构化内容与版本历史。</p>
          ) : (
            <div className="space-y-6">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--arc-border)] pb-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md border border-[var(--arc-border-strong)] px-2 py-0.5 text-xs font-medium">
                      {KIND_LABEL[active.kind]}
                    </span>
                    <span className="font-mono text-xs opacity-60">{active.id}</span>
                    <span className="rounded-full bg-[var(--arc-accent-soft)] px-2.5 py-0.5 font-mono text-xs font-semibold">
                      v{active.version} · r{active.revision}
                    </span>
                  </div>
                  <h3 className="mt-2 text-2xl font-semibold tracking-tight">{entityTitle(active)}</h3>
                  <p className="mt-1 text-sm opacity-80">{entitySummary(active)}</p>
                </div>
              </div>

              <div>
                <h4 className="text-xs font-semibold tracking-wide uppercase opacity-60">结构化字段</h4>
                <pre className="arc-surface-subtle mt-2 overflow-x-auto p-4 font-mono text-xs leading-6 whitespace-pre-wrap">
                  {formatBodyPreview(active.body)}
                </pre>
              </div>

              <div>
                <h4 className="text-xs font-semibold tracking-wide uppercase opacity-60">
                  版本演化历史（Append-Only · {history.length} 版）
                </h4>
                {loadingHistory ? (
                  <p className="mt-3 text-xs opacity-65">正在读取版本历史…</p>
                ) : history.length === 0 ? (
                  <p className="mt-3 text-xs opacity-65">暂无历史记录。</p>
                ) : (
                  <ol className="mt-3 space-y-2.5">
                    {history.map((h) => (
                      <li
                        key={`${active.kind}:${active.id}:v${h.version}`}
                        className="arc-surface-subtle px-4 py-3 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-semibold">v{h.version}</span>
                            <span className="rounded border border-[var(--arc-border)] px-1.5 py-0.5 font-mono opacity-75">
                              r{h.revision}
                            </span>
                            {h.body === null && (
                              <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-rose-700 dark:text-rose-300">
                                已删除
                              </span>
                            )}
                          </div>
                          <span className="font-mono opacity-60">{h.createdAt}</span>
                        </div>
                        <pre className="mt-2 overflow-x-auto font-mono text-[11px] leading-5 opacity-85 whitespace-pre-wrap">
                          {formatBodyPreview(h.body)}
                        </pre>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
