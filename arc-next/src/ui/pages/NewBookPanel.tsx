import { useState } from "react";
import type { BookCards, Change, ProposalContent } from "../../shared/domain.ts";
import { PlusIcon } from "../components/ArcIcons.tsx";

interface NewBookPanelProps {
  draft?: { premise: string; cards: BookCards } | null;
  scripted: boolean;
  onStartFoundationBook: (title: string, premise: string, chapters: number, cards: BookCards) => Promise<boolean>;
  onCreateBookWithFoundation: (
    title: string,
    foundationProposal: ProposalContent | null,
  ) => Promise<boolean>;
}

const CARD_FIELDS: Array<{ key: keyof BookCards; label: string; placeholder: string }> = [
  { key: "positioning", label: "市场定位与卖点", placeholder: "例如：男频悬疑，读者群偏爱烧脑反转；卖点是每卷一次以弱胜强的反杀" },
  { key: "tropes", label: "想用的套路", placeholder: "例如：扮猪吃虎、身世之谜、师门背叛" },
  { key: "structure", label: "结构方法", placeholder: "例如：每卷三幕，卷中小高潮，卷末大反转；每三章一个钩子" },
  { key: "world", label: "世界观", placeholder: "例如：修行靠典当寿命换力量；三大商会分治港口；专有名词：潮信表、渡契" },
  { key: "style", label: "文风", placeholder: "例如：短句为主，冷峻克制，少用形容词，对话推动情节" },
];

export function NewBookPanel({
  draft,
  scripted,
  onStartFoundationBook,
  onCreateBookWithFoundation,
}: NewBookPanelProps) {
  const [title, setTitle] = useState("");
  const [premise, setPremise] = useState(draft?.premise ?? "");
  const [chapters, setChapters] = useState("30");
  const [startingAi, setStartingAi] = useState(false);
  const [showCards, setShowCards] = useState(Boolean(draft));
  const [cards, setCards] = useState<Record<keyof BookCards, string>>({ positioning: draft?.cards.positioning ?? "", tropes: draft?.cards.tropes ?? "", structure: draft?.cards.structure ?? "", world: draft?.cards.world ?? "", style: draft?.cards.style ?? "" });

  const [showManual, setShowManual] = useState(false);
  const [manualTitle, setManualTitle] = useState("");
  const charId = "protagonist";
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
      const filled = Object.fromEntries(Object.entries(cards).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v)) as BookCards;
      const ok = await onStartFoundationBook(t, p, ch, filled);
      if (ok) {
        setTitle("");
        setPremise("");
        setCards({ positioning: "", tropes: "", structure: "", world: "", style: "" });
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
            <h2 className="text-2xl font-semibold tracking-tight">新建作品</h2>
            <p className="mt-1 text-sm opacity-75">
              写下书名和故事梗概，Arc 会先帮你搭好世界观、主要人物和开篇伏笔。你过目满意后，就可以一章一章往下写。
            </p>
          </div>
          {scripted && (
            <span className="rounded-full border border-amber-500/45 bg-amber-500/12 px-3 py-1 text-xs font-semibold text-amber-800 dark:text-amber-200">
              测试模式
            </span>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
        <form onSubmit={handleStartFoundation} className="arc-surface-card space-y-4 p-6">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
            <label className="block md:col-span-3">
              <span className="text-sm font-medium">书名</span>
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
              <span className="text-sm font-medium">计划写多少章</span>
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
            <span className="text-sm font-medium">故事梗概</span>
            <span className="ml-2 text-xs opacity-60">主角是谁、核心冲突、世界的特别规则、开篇氛围</span>
            <textarea
              rows={6}
              required
              maxLength={4000}
              value={premise}
              onChange={(e) => setPremise(e.target.value)}
              placeholder="例如：旧港修表铺学徒林砚在朔望大潮夜触碰沉钟指针，卷入三十年前白鹭号沉船谜案…"
              aria-label="故事梗概"
              className="mt-1.5 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface-subtle)] p-3.5 text-sm leading-7 outline-none focus:border-[var(--arc-focus)]"
            />
          </label>

          <div className="rounded-xl border border-[var(--arc-border)]">
            <button
              type="button"
              onClick={() => setShowCards((v) => !v)}
              aria-expanded={showCards}
              className="flex w-full items-center justify-between px-4 py-3 text-left text-sm"
            >
              <span>
                <span className="font-medium">定位、结构、世界观与文风</span>
                <span className="ml-2 text-xs opacity-60">可选。定位、卖点和套路用来排大纲和分卷章纲，文风用在每章正文</span>
              </span>
              <span className="text-xs opacity-60">{showCards ? "收起" : "展开"}</span>
            </button>
            {showCards && (
              <div className="grid grid-cols-1 gap-3 border-t border-[var(--arc-border)] p-4 md:grid-cols-2">
                {CARD_FIELDS.map((f) => (
                  <label key={f.key} className="block">
                    <span className="text-xs font-medium">{f.label}</span>
                    <textarea
                      rows={3}
                      maxLength={2000}
                      value={cards[f.key]}
                      onChange={(e) => setCards((c) => ({ ...c, [f.key]: e.target.value }))}
                      placeholder={f.placeholder}
                      aria-label={f.label}
                      className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface-subtle)] p-2.5 text-sm leading-6 outline-none focus:border-[var(--arc-focus)]"
                    />
                  </label>
                ))}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--arc-border)] pt-4">
            <p className="text-xs opacity-65">
              生成的设定会先给你过目，你采用后才会保存。
            </p>
            <button
              type="submit"
              disabled={startingAi || !title.trim() || !premise.trim()}
              className="arc-glass-pill-active inline-flex items-center gap-1.5 rounded-xl px-5 py-2.5 text-sm font-semibold transition hover:opacity-90 disabled:opacity-45"
            >
              <PlusIcon className="h-3.5 w-3.5" />
              {startingAi ? "正在开始…" : "创建并生成故事设定"}
            </button>
          </div>
        </form>

        <aside className="arc-surface-card space-y-4 p-5">
          <div>
            <h3 className="text-sm font-semibold tracking-tight">不用 AI，自己从头写</h3>
            <p className="mt-1 text-xs leading-relaxed opacity-75">
              先建一本空白作品，可以顺手填一个主角和一条核心设定。
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowManual((v) => !v)}
            className="w-full rounded-full border border-[var(--arc-border-strong)] px-4 py-2 text-xs font-medium transition hover:bg-[var(--arc-accent-soft)]"
          >
            {showManual ? "收起" : "建一本空白作品"}
          </button>

          {showManual && (
            <form onSubmit={handleManualSubmit} className="space-y-3 border-t border-[var(--arc-border)] pt-3">
              <label className="block">
                <span className="text-xs opacity-75">书名</span>
                <input
                  type="text"
                  required
                  value={manualTitle}
                  onChange={(e) => setManualTitle(e.target.value)}
                  placeholder="书名"
                  className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface-subtle)] px-3 py-1.5 text-xs outline-none focus:border-[var(--arc-focus)]"
                />
              </label>
              <div className="grid grid-cols-1 gap-2">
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
                <span className="text-xs opacity-75">核心设定名称（可选）</span>
                <input
                  type="text"
                  value={settingTitle}
                  onChange={(e) => setSettingTitle(e.target.value)}
                  placeholder="沉钟潮汐律"
                  className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface-subtle)] px-3 py-1.5 text-xs"
                />
              </label>
              <label className="block">
                <span className="text-xs opacity-75">设定内容（可选）</span>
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
                {creatingManual ? "创建中…" : "创建空白作品"}
              </button>
            </form>
          )}
        </aside>
      </div>
    </section>
  );
}
