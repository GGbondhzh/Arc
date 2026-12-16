import { useState } from "react";
import type { Change, ProposalContent } from "../../shared/domain.ts";
import { PlusIcon } from "./ArcIcons.tsx";

interface NewBookPanelProps {
  scripted: boolean;
  onStartFoundationBook: (title: string, premise: string, chapters: number) => Promise<boolean>;
  onCreateBookWithFoundation: (
    title: string,
    foundationProposal: ProposalContent | null,
  ) => Promise<boolean>;
}

export function NewBookPanel({
  scripted,
  onStartFoundationBook,
  onCreateBookWithFoundation,
}: NewBookPanelProps) {
  // Primary R2 flow: books.create -> jobs.start { kind: "foundation" }
  const [title, setTitle] = useState("");
  const [premise, setPremise] = useState("");
  const [chapters, setChapters] = useState("30");
  const [startingAi, setStartingAi] = useState(false);

  // Secondary manual flow: books.create (+ optional manual initial proposal)
  const [showManual, setShowManual] = useState(false);
  const [manualTitle, setManualTitle] = useState("");
  const [charId, setCharId] = useState("protagonist");
  const [charName, setCharName] = useState("");
  const [settingTitle, setSettingTitle] = useState("");
  const [settingBody, setSettingBody] = useState("");
  const [creatingManual, setCreatingManual] = useState(false);

  async function handleStartFoundation(e: React.FormEvent) {
    e.preventDefault();
    const t = title.trim();
    const p = premise.trim();
    const ch = Number(chapters);
    if (!t || !p || !Number.isInteger(ch) || ch < 3 || ch > 2000) return;
    setStartingAi(true);
    try {
      const ok = await onStartFoundationBook(t, p, ch);
      if (ok) {
        setTitle("");
        setPremise("");
      }
    } finally {
      setStartingAi(false);
    }
  }

  async function handleManualSubmit(e: React.FormEvent) {
    e.preventDefault();
    const t = manualTitle.trim();
    if (!t) return;
    const changes: Change[] = [];
    if (charId.trim() && charName.trim()) {
      changes.push({
        kind: "character",
        id: charId.trim(),
        expectVersion: 0,
        body: { name: charName.trim(), traits: [], notes: "" },
      });
    }
    if (settingTitle.trim() && settingBody.trim()) {
      changes.push({
        kind: "setting",
        id: "core_rule",
        expectVersion: 0,
        body: { title: settingTitle.trim(), body: settingBody.trim(), keywords: [] },
      });
    }
    const proposal: ProposalContent | null =
      changes.length > 0 ? { title: `建书初始设定：《${t}》`, changes, chapter: null } : null;

    setCreatingManual(true);
    try {
      const ok = await onCreateBookWithFoundation(t, proposal);
      if (ok) {
        setManualTitle("");
        setCharName("");
        setSettingTitle("");
        setSettingBody("");
      }
    } finally {
      setCreatingManual(false);
    }
  }

  return (
    <section aria-label="新建书目与建书任务" className="space-y-4">
      <div className="arc-surface-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-medium tracking-wide uppercase opacity-60">
              建书工作流 · books.create → jobs.start (foundation)
            </p>
            <h2 className="mt-1 text-xl font-semibold tracking-tight">新建书目并生成初始设定</h2>
            <p className="mt-1 text-sm opacity-75">
              提交书名、故事梗概与规划章数后，引擎依次运行「建书框架 → 建书角色与伏笔 → 生成提案」，全部结果以待审提案交付你确认落盘。
            </p>
          </div>
          {scripted && (
            <span className="rounded-full border border-amber-500/45 bg-amber-500/12 px-3 py-1 text-xs font-semibold text-amber-800 dark:text-amber-200">
              脚本模型模式（不花试写额度）
            </span>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
        <form onSubmit={handleStartFoundation} className="arc-surface-card space-y-4 p-6">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
            <label className="block md:col-span-3">
              <span className="text-xs font-semibold tracking-wide uppercase opacity-70">书名 *</span>
              <input
                type="text"
                required
                maxLength={120}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="例如：青铜潮汐"
                aria-label="新书标题"
                className="mt-1.5 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface-subtle)] px-4 py-2.5 text-base font-medium outline-none focus:border-[var(--arc-focus)]"
              />
            </label>
            <label className="block">
              <span className="text-xs font-semibold tracking-wide uppercase opacity-70">规划章数 *</span>
              <input
                type="number"
                required
                min={3}
                max={2000}
                value={chapters}
                onChange={(e) => setChapters(e.target.value)}
                aria-label="规划章数"
                className="mt-1.5 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface-subtle)] px-3.5 py-2.5 font-mono text-base outline-none focus:border-[var(--arc-focus)]"
              />
            </label>
          </div>

          <label className="block">
            <span className="text-xs font-semibold tracking-wide uppercase opacity-70">
              故事梗概与核心设定（1–4000 字）*
            </span>
            <textarea
              rows={6}
              required
              maxLength={4000}
              value={premise}
              onChange={(e) => setPremise(e.target.value)}
              placeholder="描述主角身份、核心冲突、世界观硬规则与开篇氛围。例如：旧港修表铺学徒林砚在朔望大潮夜触碰沉钟指针，卷入三十年前白鹭号沉船谜案…"
              aria-label="故事梗概"
              className="mt-1.5 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface-subtle)] p-3.5 text-sm leading-7 outline-none focus:border-[var(--arc-focus)]"
            />
          </label>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--arc-border)] pt-4">
            <p className="text-xs opacity-65">
              建书任务仅产出待审提案，未经你点击确认不会写入真相库。
            </p>
            <button
              type="submit"
              disabled={startingAi || !title.trim() || !premise.trim()}
              className="arc-glass-pill-active inline-flex items-center gap-1.5 rounded-full px-5 py-2 text-xs font-semibold transition hover:opacity-90 disabled:opacity-45"
            >
              <PlusIcon className="h-3.5 w-3.5" />
              {startingAi ? "正在启动建书任务…" : "创建书目并启动建书任务"}
            </button>
          </div>
        </form>

        <aside className="arc-surface-card space-y-4 p-5">
          <div>
            <h3 className="text-sm font-semibold tracking-tight">或：手工空书 / 快速建档</h3>
            <p className="mt-1 text-xs leading-relaxed opacity-75">
              如果你不想运行模型建书任务，可直接创建空白书目并手动填写少量初始设定。
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowManual((v) => !v)}
            className="w-full rounded-full border border-[var(--arc-border-strong)] px-4 py-2 text-xs font-medium transition hover:bg-[var(--arc-accent-soft)]"
          >
            {showManual ? "收起手工建书" : "展开手工建书表单"}
          </button>

          {showManual && (
            <form onSubmit={handleManualSubmit} className="space-y-3 border-t border-[var(--arc-border)] pt-3">
              <label className="block">
                <span className="text-xs opacity-75">书名 *</span>
                <input
                  type="text"
                  required
                  value={manualTitle}
                  onChange={(e) => setManualTitle(e.target.value)}
                  placeholder="手工书名"
                  className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface-subtle)] px-3 py-1.5 text-xs outline-none focus:border-[var(--arc-focus)]"
                />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="block">
                  <span className="text-xs opacity-75">主角 ID（可选）</span>
                  <input
                    type="text"
                    value={charId}
                    onChange={(e) => setCharId(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface-subtle)] px-2.5 py-1.5 font-mono text-xs"
                  />
                </label>
                <label className="block">
                  <span className="text-xs opacity-75">主角名（可选）</span>
                  <input
                    type="text"
                    value={charName}
                    onChange={(e) => setCharName(e.target.value)}
                    placeholder="林砚"
                    className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface-subtle)] px-2.5 py-1.5 text-xs"
                  />
                </label>
              </div>
              <label className="block">
                <span className="text-xs opacity-75">核心设定标题（可选）</span>
                <input
                  type="text"
                  value={settingTitle}
                  onChange={(e) => setSettingTitle(e.target.value)}
                  placeholder="沉钟潮汐律"
                  className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface-subtle)] px-3 py-1.5 text-xs"
                />
              </label>
              <label className="block">
                <span className="text-xs opacity-75">设定正文（可选）</span>
                <textarea
                  rows={2}
                  value={settingBody}
                  onChange={(e) => setSettingBody(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface-subtle)] p-2 text-xs"
                />
              </label>
              <button
                type="submit"
                disabled={creatingManual || !manualTitle.trim()}
                className="arc-glass-pill-active w-full rounded-full px-4 py-2 text-xs font-semibold disabled:opacity-45"
              >
                {creatingManual ? "创建中…" : "仅创建手工书目"}
              </button>
            </form>
          )}
        </aside>
      </div>
    </section>
  );
}
