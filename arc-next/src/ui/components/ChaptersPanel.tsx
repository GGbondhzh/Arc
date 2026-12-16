import { useEffect, useState } from "react";
import {
  SOURCE_KIND_LABEL,
  type AffectedChapter,
  type ChapterDetail,
  type ChapterListItem,
} from "../lib/arc-client.ts";

interface ChaptersPanelProps {
  bookTitle: string;
  chapters: ChapterListItem[];
  affectedChapters: AffectedChapter[];
  selectedChapter: ChapterDetail | null;
  loading: boolean;
  onSelectChapter: (number: number) => void;
  onSaveEdit: (number: number, baseRev: number, title: string, text: string) => Promise<boolean>;
  onReplayChapter: (number: number) => Promise<void>;
}

const ORIGIN_LABEL: Record<ChapterListItem["origin"], string> = {
  proposal: "提案提交",
  author: "作者手改",
  undo: "撤销恢复",
};

export function ChaptersPanel({
  bookTitle,
  chapters,
  affectedChapters,
  selectedChapter,
  loading,
  onSelectChapter,
  onSaveEdit,
  onReplayChapter,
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
    <section aria-label="章节阅读与编辑" className="space-y-4">
      <div className="arc-surface-card p-5">
        <p className="text-xs font-medium tracking-wide uppercase opacity-60">
          章节正文 · 《{bookTitle}》
        </p>
        <h2 className="mt-1 text-xl font-semibold tracking-tight">
          已提交章节阅读与作者直接修订
        </h2>
        <p className="mt-1 text-sm opacity-75">
          作者自己的修改立即保存，不受提案阻塞；手改后的章节将触发撤销保护（HUMAN_EDITED），防止自动回滚覆盖你的正文。
        </p>
      </div>

      {/* R2: chapters.affected advisory banner (reminder only, never auto-rewrites) */}
      {affectedChapters.length > 0 && (
        <div
          role="region"
          aria-label="设定变更影响提醒"
          className="arc-surface-card border-amber-500/40 bg-amber-500/8 p-4 text-xs"
        >
          <p className="font-semibold text-amber-800 dark:text-amber-200">
            有 {affectedChapters.length} 个已落盘章节依据的设定或资料后来发生过变动（仅提醒，不会自动改写）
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
                        `${SOURCE_KIND_LABEL[s.source] ?? s.source}「${s.label}」v${s.usedVersion} → v${s.currentVersion}`,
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
              暂无已提交章节。前往「工作台」写章并确认提案后，章节将出现在这里。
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
                          rev {ch.rev} · {ORIGIN_LABEL[ch.origin]}
                        </span>
                      </div>
                      <p className="mt-1 text-sm font-semibold">{ch.title}</p>
                      <div className="mt-1 flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-mono opacity-60">{ch.chars.toLocaleString()} 字</span>
                        {isAffected && (
                          <span className="font-medium text-amber-700 dark:text-amber-300">
                            依据已更新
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
            <p className="py-12 text-center text-sm opacity-65">请选择左侧章节阅读或修订。</p>
          ) : (
            <div className="space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--arc-border)] pb-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="rounded-md border border-[var(--arc-border-strong)] px-2 py-0.5 font-mono font-medium">
                      第 {selectedChapter.current.number} 章
                    </span>
                    <span className="rounded-full bg-[var(--arc-accent-soft)] px-2.5 py-0.5 font-mono">
                      rev {selectedChapter.current.rev} · {ORIGIN_LABEL[selectedChapter.current.origin]}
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
                        onClick={() => void onReplayChapter(selectedChapter.current.number)}
                        className="rounded-full border border-[var(--arc-border-strong)] px-3.5 py-1.5 text-xs font-medium transition hover:bg-[var(--arc-accent-soft)]"
                      >
                        重新登记试试（不改动书）
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditing(true)}
                        className="arc-glass-pill-active rounded-full px-4 py-1.5 text-xs font-semibold transition hover:opacity-90"
                      >
                        编辑正文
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
                        {saving ? "保存中…" : "保存作者修改"}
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
                <div className="arc-surface-subtle p-5 text-sm leading-8 whitespace-pre-wrap">
                  {selectedChapter.current.text ?? "（本章正文为空或已被撤销移除）"}
                </div>
              )}

              <div>
                <h4 className="text-xs font-semibold tracking-wide uppercase opacity-60">
                  章节修订记录（{selectedChapter.history.length} 版）
                </h4>
                <ol className="mt-2.5 space-y-2">
                  {selectedChapter.history.map((h) => (
                    <li
                      key={`${h.number}-rev-${h.rev}`}
                      className="arc-surface-subtle flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs"
                    >
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-semibold">rev {h.rev}</span>
                        <span className="rounded border border-[var(--arc-border)] px-1.5 py-0.5 opacity-80">
                          {ORIGIN_LABEL[h.origin]}
                        </span>
                        <span>{h.title}</span>
                      </div>
                      <span className="font-mono opacity-60">{h.createdAt}</span>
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
