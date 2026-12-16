import { useState } from "react";
import type { Change, ProposalContent } from "../../shared/domain.ts";
import { PlusIcon } from "./ArcIcons.tsx";

interface NewBookPanelProps {
  onCreateBookWithFoundation: (
    title: string,
    foundationProposal: ProposalContent | null,
  ) => Promise<boolean>;
}

const FOUNDATION_STAGES = [
  { step: "1", name: "框架", desc: "世界观主线、核心冲突与卷纲结构" },
  { step: "2", name: "分卷", desc: "卷目标、起承转合与关键节点" },
  { step: "3", name: "角色", desc: "主角与核心配角卡（进入待确认提案）" },
  { step: "4", name: "书规", desc: "硬设定边界与不可违背铁律" },
  { step: "5", name: "伏笔", desc: "初期埋设伏笔与计划回收章" },
] as const;

export function NewBookPanel({ onCreateBookWithFoundation }: NewBookPanelProps) {
  const [title, setTitle] = useState("");
  const [withInitialTruth, setWithInitialTruth] = useState(true);
  const [charId, setCharId] = useState("protagonist");
  const [charName, setCharName] = useState("");
  const [charTraits, setCharTraits] = useState("");
  const [charNotes, setCharNotes] = useState("");
  const [settingId, setSettingId] = useState("core_rule");
  const [settingTitle, setSettingTitle] = useState("");
  const [settingBody, setSettingBody] = useState("");
  const [hookId, setHookId] = useState("opening_hook");
  const [hookDesc, setHookDesc] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmedTitle = title.trim();
    if (!trimmedTitle) return;

    const changes: Change[] = [];
    if (withInitialTruth) {
      if (charId.trim() && charName.trim()) {
        changes.push({
          kind: "character",
          id: charId.trim(),
          expectVersion: 0,
          body: {
            name: charName.trim(),
            traits: charTraits
              .split(/[,，、]/)
              .map((s) => s.trim())
              .filter(Boolean),
            notes: charNotes.trim(),
          },
        });
      }
      if (settingId.trim() && settingTitle.trim() && settingBody.trim()) {
        changes.push({
          kind: "setting",
          id: settingId.trim(),
          expectVersion: 0,
          body: {
            title: settingTitle.trim(),
            body: settingBody.trim(),
            keywords: [],
          },
        });
      }
      if (hookId.trim() && hookDesc.trim()) {
        changes.push({
          kind: "hook",
          id: hookId.trim(),
          expectVersion: 0,
          body: {
            description: hookDesc.trim(),
            status: "open",
            plantedChapter: 1,
            dueByChapter: null,
            note: "",
          },
        });
      }
    }

    const foundationProposal: ProposalContent | null =
      changes.length > 0
        ? {
            title: `建书初始设定提案：《${trimmedTitle}》`,
            changes,
            chapter: null,
          }
        : null;

    setSubmitting(true);
    try {
      const ok = await onCreateBookWithFoundation(trimmedTitle, foundationProposal);
      if (ok) {
        setTitle("");
        setCharName("");
        setCharTraits("");
        setCharNotes("");
        setSettingTitle("");
        setSettingBody("");
        setHookDesc("");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section aria-label="新建书目与建书向导" className="space-y-4">
      <div className="arc-surface-card p-5">
        <p className="text-xs font-medium tracking-wide uppercase opacity-60">
          建书工作流 · SQLite 真实建库
        </p>
        <h2 className="mt-1 text-xl font-semibold tracking-tight">新建书目与初始设定建档</h2>
        <p className="mt-1 text-sm opacity-75">
          建书立即写入本地数据库；可选附带初始角色、世界规则与伏笔，自动生成一条「待作者确认」提案，经你确认后写入真相库。
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
        <form onSubmit={handleSubmit} className="arc-surface-card space-y-5 p-6">
          <div>
            <label className="block">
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
          </div>

          <label className="flex cursor-pointer items-center gap-2 text-xs font-medium">
            <input
              type="checkbox"
              checked={withInitialTruth}
              onChange={(e) => setWithInitialTruth(e.target.checked)}
              className="h-4 w-4 rounded"
            />
            <span>同步创建建书初始设定提案（填入的项会进入工作台待确认队列）</span>
          </label>

          {withInitialTruth && (
            <div className="space-y-4">
              <div className="arc-surface-subtle space-y-3 p-4">
                <p className="text-xs font-semibold tracking-wide uppercase opacity-65">
                  1. 核心主角（可选）
                </p>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                  <label className="block">
                    <span className="text-xs opacity-75">角色 ID</span>
                    <input
                      type="text"
                      pattern="^[a-z][a-z0-9_-]{0,63}$"
                      value={charId}
                      onChange={(e) => setCharId(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-3 py-1.5 font-mono text-xs outline-none focus:border-[var(--arc-focus)]"
                    />
                  </label>
                  <label className="block">
                    <span className="text-xs opacity-75">主角姓名</span>
                    <input
                      type="text"
                      value={charName}
                      onChange={(e) => setCharName(e.target.value)}
                      placeholder="例如：林砚"
                      className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-3 py-1.5 text-xs outline-none focus:border-[var(--arc-focus)]"
                    />
                  </label>
                  <label className="block">
                    <span className="text-xs opacity-75">特质（逗号分隔）</span>
                    <input
                      type="text"
                      value={charTraits}
                      onChange={(e) => setCharTraits(e.target.value)}
                      placeholder="钟表匠学徒, 左腕铜印"
                      className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-3 py-1.5 text-xs outline-none focus:border-[var(--arc-focus)]"
                    />
                  </label>
                </div>
                <label className="block">
                  <span className="text-xs opacity-75">角色备注</span>
                  <input
                    type="text"
                    value={charNotes}
                    onChange={(e) => setCharNotes(e.target.value)}
                    placeholder="人物出身、目标与当前处境"
                    className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-3 py-1.5 text-xs outline-none focus:border-[var(--arc-focus)]"
                  />
                </label>
              </div>

              <div className="arc-surface-subtle space-y-3 p-4">
                <p className="text-xs font-semibold tracking-wide uppercase opacity-65">
                  2. 核心书规 / 世界设定（可选）
                </p>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                  <label className="block">
                    <span className="text-xs opacity-75">设定 ID</span>
                    <input
                      type="text"
                      pattern="^[a-z][a-z0-9_-]{0,63}$"
                      value={settingId}
                      onChange={(e) => setSettingId(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-3 py-1.5 font-mono text-xs outline-none focus:border-[var(--arc-focus)]"
                    />
                  </label>
                  <label className="block md:col-span-2">
                    <span className="text-xs opacity-75">设定标题</span>
                    <input
                      type="text"
                      value={settingTitle}
                      onChange={(e) => setSettingTitle(e.target.value)}
                      placeholder="例如：沉钟潮汐律"
                      className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-3 py-1.5 text-xs outline-none focus:border-[var(--arc-focus)]"
                    />
                  </label>
                </div>
                <label className="block">
                  <span className="text-xs opacity-75">硬规则正文</span>
                  <textarea
                    rows={2}
                    value={settingBody}
                    onChange={(e) => setSettingBody(e.target.value)}
                    placeholder="例如：每逢朔望大潮子时，海底青铜钟自鸣三声，机械表停摆 90 秒"
                    className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] p-2.5 text-xs leading-6 outline-none focus:border-[var(--arc-focus)]"
                  />
                </label>
              </div>

              <div className="arc-surface-subtle space-y-3 p-4">
                <p className="text-xs font-semibold tracking-wide uppercase opacity-65">
                  3. 开篇伏笔（可选）
                </p>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                  <label className="block">
                    <span className="text-xs opacity-75">伏笔 ID</span>
                    <input
                      type="text"
                      pattern="^[a-z][a-z0-9_-]{0,63}$"
                      value={hookId}
                      onChange={(e) => setHookId(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-3 py-1.5 font-mono text-xs outline-none focus:border-[var(--arc-focus)]"
                    />
                  </label>
                  <label className="block md:col-span-2">
                    <span className="text-xs opacity-75">伏笔内容</span>
                    <input
                      type="text"
                      value={hookDesc}
                      onChange={(e) => setHookDesc(e.target.value)}
                      placeholder="例如：防波堤缝隙拾得刻有七字的锈钥匙"
                      className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-3 py-1.5 text-xs outline-none focus:border-[var(--arc-focus)]"
                    />
                  </label>
                </div>
              </div>
            </div>
          )}

          <div className="flex items-center justify-end gap-3 border-t border-[var(--arc-border)] pt-4">
            <button
              type="submit"
              disabled={submitting || !title.trim()}
              className="arc-glass-pill-active inline-flex items-center gap-1.5 rounded-full px-5 py-2 text-xs font-semibold transition hover:opacity-90 disabled:opacity-45"
            >
              <PlusIcon className="h-3.5 w-3.5" />
              {submitting ? "创建中…" : "创建书目并进入工作台"}
            </button>
          </div>
        </form>

        <aside className="arc-surface-card space-y-4 p-5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold tracking-tight">R2 AI 分段建书管线</h3>
            <span className="rounded-full border border-amber-500/40 bg-amber-500/12 px-2.5 py-0.5 text-[11px] font-medium text-amber-800 dark:text-amber-200">
              待引擎契约
            </span>
          </div>
          <p className="text-xs leading-relaxed opacity-75">
            按 R2 计划，AI 分段建书将由引擎长任务（`jobs.startFoundation`）驱动，每段结果均以待审提案交付作者确认。当前引擎侧尚未开放 R2 `jobs.*` 契约，暂不启用自动生成。
          </p>
          <ol className="space-y-2">
            {FOUNDATION_STAGES.map((stage) => (
              <li key={stage.step} className="arc-surface-subtle flex items-start gap-2.5 px-3.5 py-2.5 text-xs">
                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-[var(--arc-border-strong)] font-mono text-[10px] font-semibold">
                  {stage.step}
                </span>
                <div>
                  <p className="font-semibold">{stage.name}</p>
                  <p className="mt-0.5 opacity-70">{stage.desc}</p>
                </div>
              </li>
            ))}
          </ol>
          <button
            type="button"
            disabled
            className="w-full cursor-not-allowed rounded-full border border-[var(--arc-border-strong)] px-4 py-2 text-xs font-medium opacity-50"
          >
            启动 AI 分段建书（等待 jobs.startFoundation 契约）
          </button>
        </aside>
      </div>
    </section>
  );
}
