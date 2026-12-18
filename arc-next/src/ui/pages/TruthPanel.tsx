import { useEffect, useMemo, useState } from "react";
import { KINDS, type Kind } from "../../shared/domain.ts";
import type { Entity } from "../../shared/ipc.ts";
import type { FactHistoryItem, ReferenceDetail, ReferenceItem } from "../lib/types.ts";
import { KIND_LABEL } from "../lib/labels.ts";
import { entitySummary, entityTitle, formatBodyPreview, nameLookup, type NameOf } from "../lib/format.ts";
import { PlusIcon } from "../components/ArcIcons.tsx";

interface TruthPanelProps {
  bookId: string;
  bookTitle: string;
  currentRevision: number;
  entities: Entity[];
  references: ReferenceItem[];
  loadHistory: (kind: Kind, id: string) => Promise<FactHistoryItem[]>;
  loadReference: (id: string) => Promise<ReferenceDetail | null>;
  onSaveReference: (input: { id?: string; bookId: string | null; title: string; text: string }) => Promise<boolean>;
  onRemoveReference: (id: string) => Promise<boolean>;
}

function historySummary(kind: Kind, id: string, body: unknown, nameOf: NameOf): string {
  try {
    return entitySummary({ kind, id, body } as unknown as Entity, nameOf);
  } catch {
    return formatBodyPreview(body);
  }
}

export function TruthPanel({
  bookId,
  bookTitle,
  currentRevision,
  entities,
  references,
  loadHistory,
  loadReference,
  onSaveReference,
  onRemoveReference,
}: TruthPanelProps) {
  const [subTab, setSubTab] = useState<"facts" | "references">("facts");
  const [kindFilter, setKindFilter] = useState<Kind | "all">("all");
  const [query, setQuery] = useState("");
  const [selectedKey, setSelectedKey] = useState<string>("");
  const [history, setHistory] = useState<FactHistoryItem[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const [selectedRefId, setSelectedRefId] = useState<string>("");
  const [selectedRefDetail, setSelectedRefDetail] = useState<ReferenceDetail | null>(null);
  const [showRefForm, setShowRefForm] = useState(false);
  const [editingRefId, setEditingRefId] = useState<string | undefined>(undefined);
  const [refTitle, setRefTitle] = useState("");
  const [refText, setRefText] = useState("");
  const [refGlobal, setRefGlobal] = useState(false);
  const [savingRef, setSavingRef] = useState(false);

  const nameOf = useMemo(() => nameLookup(entities), [entities]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entities.filter((e) => {
      if (kindFilter !== "all" && e.kind !== kindFilter) return false;
      if (!q) return true;
      return (
        e.id.toLowerCase().includes(q) ||
        entityTitle(e, nameOf).toLowerCase().includes(q) ||
        entitySummary(e, nameOf).toLowerCase().includes(q)
      );
    });
  }, [entities, kindFilter, query, nameOf]);

  const active = useMemo(() => {
    return filtered.find((e) => `${e.kind}:${e.id}` === selectedKey) ?? filtered[0] ?? null;
  }, [filtered, selectedKey]);

  useEffect(() => {
    if (!active || subTab !== "facts") {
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
  }, [active?.kind, active?.id, currentRevision, subTab, loadHistory]);

  useEffect(() => {
    const id = selectedRefId || references[0]?.id || "";
    if (!id || subTab !== "references") {
      setSelectedRefDetail(null);
      return;
    }
    let cancelled = false;
    loadReference(id).then((detail) => {
      if (!cancelled) setSelectedRefDetail(detail);
    });
    return () => {
      cancelled = true;
    };
  }, [selectedRefId, references, subTab, loadReference]);

  async function handleSaveRef(e: React.FormEvent) {
    e.preventDefault();
    if (!refTitle.trim() || !refText.trim()) return;
    setSavingRef(true);
    try {
      const payload: { id?: string; bookId: string | null; title: string; text: string } = {
        bookId: refGlobal ? null : bookId,
        title: refTitle.trim(),
        text: refText.trim(),
      };
      if (editingRefId) payload.id = editingRefId;
      const ok = await onSaveReference(payload);
      if (ok) {
        setShowRefForm(false);
        setEditingRefId(undefined);
        setRefTitle("");
        setRefText("");
      }
    } finally {
      setSavingRef(false);
    }
  }

  return (
    <section aria-label="故事设定" className="space-y-4">
      <div className="arc-surface-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-2xl font-semibold tracking-tight">故事设定</h2>
            <p className="mt-1 text-sm opacity-75">
              {subTab === "facts"
                ? `《${bookTitle}》的人物、地点、规则和伏笔。只有你采用过的内容才会出现在这里。`
                : "背景考据、术语表等资料。写作时会参考，但不会被当成故事设定。"}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div role="tablist" aria-label="设定与资料切换" className="flex gap-1 rounded-full border border-[var(--arc-border-strong)] p-0.5">
              <button
                type="button"
                role="tab"
                aria-selected={subTab === "facts"}
                onClick={() => setSubTab("facts")}
                className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                  subTab === "facts" ? "arc-glass-pill-active" : "opacity-75 hover:bg-[var(--arc-accent-soft)]"
                }`}
              >
                设定 ({entities.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={subTab === "references"}
                onClick={() => setSubTab("references")}
                className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                  subTab === "references" ? "arc-glass-pill-active" : "opacity-75 hover:bg-[var(--arc-accent-soft)]"
                }`}
              >
                资料 ({references.length})
              </button>
            </div>
            {subTab === "references" && (
              <button
                type="button"
                onClick={() => {
                  setEditingRefId(undefined);
                  setRefTitle("");
                  setRefText("");
                  setRefGlobal(false);
                  setShowRefForm((v) => !v);
                }}
                className="arc-glass-pill-active inline-flex items-center gap-1 rounded-full px-3.5 py-1.5 font-semibold"
              >
                <PlusIcon className="h-3.5 w-3.5" />
                添加资料
              </button>
            )}
          </div>
        </div>

        {subTab === "facts" && (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <div role="tablist" aria-label="设定分类筛选" className="flex flex-wrap gap-1.5">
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
                placeholder="搜索人物、地点、设定…"
                className="w-52 rounded-full border border-[var(--arc-border-strong)] bg-[var(--arc-surface-subtle)] px-3.5 py-1.5 text-xs outline-none focus:border-[var(--arc-focus)]"
              />
            </label>
          </div>
        )}

        {subTab === "references" && showRefForm && (
          <form onSubmit={handleSaveRef} className="arc-surface-subtle mt-4 space-y-3 p-4">
            <p className="text-xs font-semibold">
              {editingRefId ? "修改资料" : "添加资料"}
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <input
                type="text"
                required
                maxLength={120}
                value={refTitle}
                onChange={(e) => setRefTitle(e.target.value)}
                placeholder="资料标题，例如：清代海事潮汐术语表"
                className="min-w-[14rem] flex-1 rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-3 py-1.5 text-xs"
              />
              {!editingRefId && (
                <label className="flex cursor-pointer items-center gap-1.5 text-xs">
                  <input
                    type="checkbox"
                    checked={refGlobal}
                    onChange={(e) => setRefGlobal(e.target.checked)}
                    className="h-4 w-4 rounded"
                  />
                  <span>所有作品都能用</span>
                </label>
              )}
            </div>
            <textarea
              rows={5}
              required
              value={refText}
              onChange={(e) => setRefText(e.target.value)}
              placeholder="粘贴或输入资料内容…"
              className="w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] p-3 text-xs leading-6"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowRefForm(false)}
                className="rounded-full border border-[var(--arc-border-strong)] px-3.5 py-1.5 text-xs font-medium"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={savingRef}
                className="arc-glass-pill-active rounded-full px-4 py-1.5 text-xs font-semibold disabled:opacity-45"
              >
                {savingRef ? "保存中…" : "保存资料"}
              </button>
            </div>
          </form>
        )}
      </div>

      {subTab === "facts" ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
          <div className="arc-surface-card p-3">
            {filtered.length === 0 ? (
              <p className="p-6 text-center text-sm opacity-65">
                {entities.length === 0
                  ? "还没有设定。新建作品或采用章节后，设定会出现在这里。"
                  : "没有找到符合条件的设定。"}
              </p>
            ) : (
              <ul className="space-y-1.5" aria-label="设定条目列表">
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
                        </div>
                        <p className="mt-1.5 font-semibold tracking-tight">{entityTitle(item, nameOf)}</p>
                        <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed opacity-75">
                          {entitySummary(item, nameOf)}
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
              <p className="py-12 text-center text-sm opacity-65">选一条设定查看详情和变化历史。</p>
            ) : (
              <div className="space-y-6">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--arc-border)] pb-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-md border border-[var(--arc-border-strong)] px-2 py-0.5 text-xs font-medium">
                        {KIND_LABEL[active.kind]}
                      </span>
                    </div>
                    <h3 className="mt-2 text-2xl font-semibold tracking-tight">{entityTitle(active, nameOf)}</h3>
                    <p className="mt-1 text-sm opacity-80">{entitySummary(active, nameOf)}</p>
                  </div>
                </div>


                <div>
                  <h4 className="text-xs font-semibold tracking-wide uppercase opacity-60">
                    {`变化历史（${history.length} 个版本）`}
                  </h4>
                  {loadingHistory ? (
                    <p className="mt-3 text-xs opacity-65">正在读取…</p>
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
                              <span className="font-mono font-semibold">{`第 ${h.version} 版`}</span>
                              {h.body === null && (
                                <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-rose-700 dark:text-rose-300">
                                  已删除
                                </span>
                              )}
                            </div>
                            <span className="font-mono opacity-60">
                              {new Date(h.createdAt).toLocaleString("zh-CN", { dateStyle: "medium", timeStyle: "short" })}
                            </span>
                          </div>
                          {h.body !== null && (
                              <p className="mt-2 leading-relaxed opacity-85">
                                {historySummary(active.kind, active.id, h.body, nameOf)}
                              </p>
                            )}
                        </li>
                      ))}
                    </ol>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
          <div className="arc-surface-card p-3">
            {references.length === 0 ? (
              <p className="p-6 text-center text-sm opacity-65">还没有资料，可以点右上角“添加资料”。</p>
            ) : (
              <ul className="space-y-1.5" aria-label="参考资料列表">
                {references.map((r) => {
                  const selected = selectedRefDetail?.id === r.id;
                  return (
                    <li key={r.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedRefId(r.id)}
                        aria-current={selected ? "true" : undefined}
                        className={`w-full rounded-2xl p-3.5 text-left transition ${
                          selected
                            ? "bg-[var(--arc-accent-soft)] ring-1 ring-[var(--arc-border-strong)]"
                            : "hover:bg-[var(--arc-accent-soft)]/60"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px] opacity-65">
                          <span>{r.bookId ? "本作品" : "所有作品"}</span>
                          <span className="font-mono">v{r.version}</span>
                        </div>
                        <p className="mt-1 text-sm font-semibold">{r.title}</p>
                        <p className="mt-0.5 font-mono text-[11px] opacity-60">{r.chars.toLocaleString()} 字</p>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="arc-surface-card p-6">
            {!selectedRefDetail ? (
              <p className="py-12 text-center text-sm opacity-65">选一份资料查看内容。</p>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--arc-border)] pb-4">
                  <div>
                    <div className="flex items-center gap-2 text-xs">
                      <span className="rounded border border-[var(--arc-border-strong)] px-2 py-0.5">
                        {selectedRefDetail.bookId ? "本作品" : "所有作品"}
                      </span>
                      <span className="font-mono opacity-65">v{selectedRefDetail.version}</span>
                    </div>
                    <h3 className="mt-2 text-xl font-semibold">{selectedRefDetail.title}</h3>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingRefId(selectedRefDetail.id);
                        setRefTitle(selectedRefDetail.title);
                        setRefText(selectedRefDetail.text);
                        setRefGlobal(selectedRefDetail.bookId === null);
                        setShowRefForm(true);
                      }}
                      className="rounded-full border border-[var(--arc-border-strong)] px-3.5 py-1.5 text-xs font-medium hover:bg-[var(--arc-accent-soft)]"
                    >
                      修改
                    </button>
                    <button
                      type="button"
                      onClick={() => void onRemoveReference(selectedRefDetail.id)}
                      className="rounded-full border border-rose-500/40 bg-rose-500/10 px-3.5 py-1.5 text-xs font-semibold text-rose-700 dark:text-rose-300"
                    >
                      删除
                    </button>
                  </div>
                </div>
                <div className="arc-surface-subtle p-4 text-sm leading-7 whitespace-pre-wrap">
                  {selectedRefDetail.text}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
