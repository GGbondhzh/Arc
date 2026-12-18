import { useEffect, useState } from "react";
import type { AffectedChapter, ChapterDetail, ChapterListItem } from "../lib/types.ts";
import { SOURCE_KIND_LABEL } from "../lib/labels.ts";

interface ChaptersPanelProps {
  bookTitle: string;
  chapters: ChapterListItem[];
  affectedChapters: AffectedChapter[];
  selectedChapter: ChapterDetail | null;
  loading: boolean;
  onSelectChapter: (number: number) => void;
  onSaveEdit: (number: number, baseRev: number, title: string, text: string) => Promise<boolean>;
}

const ORIGIN_LABEL: Record<ChapterListItem["origin"], string> = {
  proposal: "AI 写作，你已采用",
  author: "你修改过",
  undo: "撤回后恢复",
};

export function ChaptersPanel({
  bookTitle,
  chapters,
  affectedChapters,
  selectedChapter,
  loading,
  onSelectChapter,
  onSaveEdit,
}: ChaptersPanelProps) {
  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftText, setDraftText] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setEditing(false);
    if (selectedChapter) {
      setDraftTitle(selectedChapter.current.title);
      setDraftText(selectedChapter.current.text ?? "");
    }
  }, [selectedChapter?.current.number, selectedChapter?.current.rev]);

  async function handleSave() {
    if (!selectedChapter || !draftTitle.trim() || !draftText.trim()) return;
    setSaving(true);
    try {
      const ok = await onSaveEdit(
        selectedChapter.current.number,
        selectedChapter.current.rev,
        draftTitle.trim(),
        draftText,
      );
      if (ok) setEditing(false);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-label="章节" className="space-y-4">
      <div className="px-1">
        <h2 className="text-2xl font-semibold tracking-tight">章节</h2>
        <p className="mt-1 text-sm opacity-70">
          《{bookTitle}》已采用的章节。你可以直接修改正文，改过的章节以后不会被撤回操作覆盖。
        </p>
      </div>

      {affectedChapters.length > 0 && (
        <div
          role="region"
          aria-label="设定变更影响提醒"
          className="arc-surface-card border-amber-500/40 bg-amber-500/8 p-4 text-xs"
        >
          <p className="font-semibold text-amber-800 dark:text-amber-200">
            有 {affectedChapters.length} 章写的时候参考的设定，后来又改过了。只是提醒，不会自动改写。
          </p>
          <ul className="mt-2 space-y-1.5">
            {affectedChapters.map((ch) => (
              <li key={ch.number} className="flex flex-wrap items-baseline gap-2">
                <button
                  type="button"
                  onClick={() => onSelectChapter(ch.number)}
                  className="font-semibold underline underline-offset-2 hover:opacity-80"
                >
                  第 {ch.number} 章 {ch.title}
                </button>
                <span className="opacity-80">
                  {ch.sources
                    .map(
                      (s) =>
                        `${SOURCE_KIND_LABEL[s.source] ?? s.source}「${s.label}」${""}`,
                    )
                    .join("；")}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,19rem)_minmax(0,1fr)]">
        <div className="arc-surface-card p-3">
          {chapters.length === 0 ? (
            <p className="p-6 text-center text-sm opacity-65">
              还没有章节。到“写作”页写好并采用后，章节会出现在这里。
            </p>
          ) : (
            <ul className="space-y-1.5" aria-label="章节列表">
              {chapters.map((ch) => {
                const isSelected = selectedChapter?.current.number === ch.number;
                const isAffected = affectedChapters.some((a) => a.number === ch.number);
                return (
                  <li key={ch.number}>
                    <button
                      type="button"
                      onClick={() => onSelectChapter(ch.number)}
                      aria-current={isSelected ? "true" : undefined}
                      className={`w-full rounded-2xl p-3.5 text-left transition ${
                        isSelected
                          ? "bg-[var(--arc-accent-soft)] ring-1 ring-[var(--arc-border-strong)]"
                          : "hover:bg-[var(--arc-accent-soft)]/60"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] opacity-70">
                        <span className="font-mono font-semibold">第 {ch.number} 章</span>
                        <span>
                          {""}
                          {ORIGIN_LABEL[ch.origin]}
                        </span>
                      </div>
                      <p className="mt-1 text-sm font-semibold">{ch.title}</p>
                      <div className="mt-1 flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-mono opacity-60">{ch.chars.toLocaleString()} 字</span>
                        {isAffected && (
                          <span className="font-medium text-amber-700 dark:text-amber-300">
                            设定有变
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
          {loading ? (
            <p className="py-12 text-center text-sm opacity-65">正在加载章节正文…</p>
          ) : !selectedChapter ? (
            <p className="py-12 text-center text-sm opacity-65">选一章开始阅读。</p>
          ) : (
            <div className="space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--arc-border)] pb-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="rounded-md border border-[var(--arc-border-strong)] px-2 py-0.5 font-mono font-medium">
                      第 {selectedChapter.current.number} 章
                    </span>
                    <span className="rounded-full bg-[var(--arc-accent-soft)] px-2.5 py-0.5 font-mono">
                      {""}
                      {ORIGIN_LABEL[selectedChapter.current.origin]}
                    </span>
                  </div>
                  <h3 className="mt-2 text-2xl font-semibold tracking-tight">
                    {selectedChapter.current.title}
                  </h3>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {!editing ? (
                    <>
                      <button
                        type="button"
                        onClick={() => setEditing(true)}
                        className="arc-glass-pill-active rounded-full px-4 py-1.5 text-xs font-semibold transition hover:opacity-90"
                      >
                        修改
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setEditing(false);
                          setDraftTitle(selectedChapter.current.title);
                          setDraftText(selectedChapter.current.text ?? "");
                        }}
                        className="rounded-full border border-[var(--arc-border-strong)] px-3.5 py-1.5 text-xs font-medium hover:bg-[var(--arc-accent-soft)]"
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        disabled={saving || !draftTitle.trim() || !draftText.trim()}
                        onClick={handleSave}
                        className="arc-glass-pill-active rounded-full px-4 py-1.5 text-xs font-semibold transition hover:opacity-90 disabled:opacity-45"
                      >
                        {saving ? "保存中…" : "保存修改"}
                      </button>
                    </>
                  )}
                </div>
              </div>

              {editing ? (
                <div className="space-y-3">
                  <label className="block">
                    <span className="text-xs font-medium opacity-75">章节标题</span>
                    <input
                      type="text"
                      value={draftTitle}
                      onChange={(e) => setDraftTitle(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface-subtle)] px-3.5 py-2 text-sm outline-none focus:border-[var(--arc-focus)]"
                    />
                  </label>
                  <label className="block">
                    <span className="text-xs font-medium opacity-75">章节正文</span>
                    <textarea
                      rows={12}
                      value={draftText}
                      onChange={(e) => setDraftText(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface-subtle)] p-3.5 text-sm leading-7 outline-none focus:border-[var(--arc-focus)]"
                    />
                  </label>
                </div>
              ) : (
                <div className="arc-surface-subtle px-6 py-5 text-[15px] leading-[1.9] whitespace-pre-wrap">
                  {selectedChapter.current.text ?? "（这一章目前没有正文）"}
                </div>
              )}

              <div>
                <h4 className="text-xs font-semibold tracking-wide uppercase opacity-60">
                  修改记录（{selectedChapter.history.length} 个版本）
                </h4>
                <ol className="mt-2.5 space-y-2">
                  {selectedChapter.history.map((h) => (
                    <li
                      key={`${h.number}-rev-${h.rev}`}
                      className="arc-surface-subtle flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs"
                    >
                      <div className="flex items-center gap-2">
                        <span className="rounded border border-[var(--arc-border)] px-1.5 py-0.5 opacity-80">
                          {ORIGIN_LABEL[h.origin]}
                        </span>
                        <span>{h.title}</span>
                      </div>
                      <span className="font-mono opacity-60">
                        {new Date(h.createdAt).toLocaleString("zh-CN", { dateStyle: "medium", timeStyle: "short" })}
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
