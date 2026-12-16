import { useMemo, useState } from "react";
import {
  ENTITY_KIND_LABEL,
  type EntityKind,
  type TruthEntity,
} from "../lib/r1-client.ts";

interface TruthPanelProps {
  bookTitle: string;
  currentRevision: number;
  entities: TruthEntity[];
}

const KIND_ORDER: Array<EntityKind | "all"> = [
  "all",
  "character",
  "setting",
  "secret",
  "hook",
  "timeline",
];

export function TruthPanel({ bookTitle, currentRevision, entities }: TruthPanelProps) {
  const [kindFilter, setKindFilter] = useState<EntityKind | "all">("all");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string>(entities[0]?.entityId ?? "");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entities.filter((e) => {
      if (kindFilter !== "all" && e.kind !== kindFilter) return false;
      if (!q) return true;
      return (
        e.title.toLowerCase().includes(q) ||
        e.subtitle.toLowerCase().includes(q) ||
        e.summary.toLowerCase().includes(q) ||
        e.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [entities, kindFilter, query]);

  const active = useMemo(() => {
    return filtered.find((e) => e.entityId === selectedId) ?? filtered[0] ?? null;
  }, [filtered, selectedId]);

  return (
    <section aria-label="真相事实浏览" className="space-y-4">
      <div className="arc-surface-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-medium tracking-wide uppercase opacity-60">
              真相库只读视图 · 《{bookTitle}》
            </p>
            <h2 className="mt-1 text-xl font-semibold tracking-tight">
              版本化故事事实（当前基线 r{currentRevision}）
            </h2>
            <p className="mt-1 text-sm opacity-75">
              真相文件拥有故事事实；所有变更均须经作者确认提案后追加新版本，历史版本只增不删。
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <span className="rounded-full border border-[var(--arc-border-strong)] px-3 py-1 font-medium">
              共 {entities.length} 条实体
            </span>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <div role="tablist" aria-label="事实分类筛选" className="flex flex-wrap gap-1.5">
            {KIND_ORDER.map((kind) => {
              const activeTab = kindFilter === kind;
              const count =
                kind === "all"
                  ? entities.length
                  : entities.filter((e) => e.kind === kind).length;
              return (
                <button
                  key={kind}
                  type="button"
                  role="tab"
                  aria-selected={activeTab}
                  onClick={() => setKindFilter(kind)}
                  className={`rounded-full px-3 py-1.5 text-xs font-medium transition ${
                    activeTab
                      ? "arc-glass-pill-active"
                      : "border border-[var(--arc-border)] bg-transparent hover:bg-[var(--arc-accent-soft)]"
                  }`}
                >
                  {kind === "all" ? "全部" : ENTITY_KIND_LABEL[kind]} ({count})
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
              placeholder="搜索角色、伏笔、标签…"
              className="w-52 rounded-full border border-[var(--arc-border-strong)] bg-[var(--arc-surface-subtle)] px-3.5 py-1.5 text-xs outline-none focus:border-[var(--arc-focus)]"
            />
          </label>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
        <div className="arc-surface-card p-3">
          {filtered.length === 0 ? (
            <p className="p-6 text-center text-sm opacity-65">没有匹配当前筛选条件的事实记录。</p>
          ) : (
            <ul className="space-y-1.5" aria-label="事实实体列表">
              {filtered.map((item) => {
                const isSelected = active?.entityId === item.entityId;
                return (
                  <li key={item.entityId}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(item.entityId)}
                      aria-current={isSelected ? "true" : undefined}
                      className={`w-full rounded-2xl p-3.5 text-left transition ${
                        isSelected
                          ? "bg-[var(--arc-accent-soft)] ring-1 ring-[var(--arc-border-strong)]"
                          : "hover:bg-[var(--arc-accent-soft)]/60"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="rounded-md border border-[var(--arc-border)] px-2 py-0.5 text-[11px] font-medium opacity-80">
                          {ENTITY_KIND_LABEL[item.kind]}
                        </span>
                        <span className="font-mono text-[11px] opacity-60">v{item.version}</span>
                      </div>
                      <p className="mt-1.5 font-semibold tracking-tight">{item.title}</p>
                      <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed opacity-75">
                        {item.summary}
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
            <p className="py-12 text-center text-sm opacity-65">请选择左侧实体查看正文与版本历史。</p>
          ) : (
            <div className="space-y-6">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--arc-border)] pb-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md border border-[var(--arc-border-strong)] px-2 py-0.5 text-xs font-medium">
                      {ENTITY_KIND_LABEL[active.kind]}
                    </span>
                    <span className="font-mono text-xs opacity-60">{active.entityId}</span>
                    <span className="rounded-full bg-[var(--arc-accent-soft)] px-2.5 py-0.5 font-mono text-xs font-semibold">
                      v{active.version}
                    </span>
                  </div>
                  <h3 className="mt-2 text-2xl font-semibold tracking-tight">{active.title}</h3>
                  <p className="mt-0.5 text-sm opacity-75">{active.subtitle}</p>
                </div>
                <p className="text-xs opacity-60">最近更新：{active.updatedAt}</p>
              </div>

              <div>
                <h4 className="text-xs font-semibold tracking-wide uppercase opacity-60">当前真相正文</h4>
                <div className="arc-surface-subtle mt-2 p-4 text-sm leading-7 whitespace-pre-wrap">
                  {active.body}
                </div>
                {active.tags.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {active.tags.map((tag) => (
                      <span
                        key={tag}
                        className="rounded-full border border-[var(--arc-border)] px-2.5 py-0.5 text-xs opacity-75"
                      >
                        #{tag}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <h4 className="text-xs font-semibold tracking-wide uppercase opacity-60">
                  版本演化历史（Append-Only · {active.history.length} 版）
                </h4>
                <ol className="mt-3 space-y-2.5">
                  {active.history.map((h) => (
                    <li
                      key={`${active.entityId}-v${h.version}`}
                      className="arc-surface-subtle flex flex-wrap items-baseline justify-between gap-2 px-4 py-3 text-sm"
                    >
                      <div className="flex flex-wrap items-baseline gap-2.5">
                        <span className="font-mono text-xs font-semibold">v{h.version}</span>
                        <span className="rounded border border-[var(--arc-border)] px-1.5 py-0.5 font-mono text-[11px] opacity-70">
                          r{h.revision} · {h.commitId}
                        </span>
                        <span>{h.summary}</span>
                      </div>
                      <span className="text-xs opacity-60">
                        {h.proposalId ? `提案 ${h.proposalId} · ` : ""}
                        {h.changedAt}
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
