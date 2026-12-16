import { useMemo, useState } from "react";
import type { Change, ProposalContent, ProposalStatus } from "../../shared/domain.ts";
import type { Entity } from "../../shared/ipc.ts";
import {
  KIND_LABEL,
  PROPOSAL_STATUS_LABEL,
  SOURCE_KIND_LABEL,
  formatBodyPreview,
  type ChapterListItem,
  type CommitItem,
  type JobDetail,
  type JobItem,
  type ProposalDetail,
  type ProposalSummary,
} from "../lib/arc-client.ts";
import { PlusIcon, UndoIcon } from "./ArcIcons.tsx";
import { JobPipelineStrip } from "./JobPipelineStrip.tsx";

interface ProposalPanelProps {
  bookTitle: string;
  currentRevision: number;
  proposals: ProposalSummary[];
  commits: CommitItem[];
  entities: Entity[];
  chapters: ChapterListItem[];
  jobs: JobItem[];
  selectedJobId: string;
  selectedJobDetail: JobDetail | null;
  loadingJobDetail: boolean;
  selectedProposalId: string;
  selectedDetail: ProposalDetail | null;
  loadingDetail: boolean;
  onSelectJob: (jobId: string) => void;
  onStartChapter: (instruction: string, targetChars: number) => Promise<void>;
  onResumeJob: (jobId: string, acknowledgeUnknown?: boolean) => Promise<void>;
  onStopJob: (jobId: string) => Promise<void>;
  onDiscardJob: (jobId: string) => Promise<void>;
  onSelectProposal: (id: string) => void;
  onCreateProposal: (content: ProposalContent) => Promise<boolean>;
  onConfirm: (proposalId: string, contentHash: string, acknowledgeStale?: boolean) => Promise<void>;
  onReject: (proposalId: string, reason: string) => Promise<void>;
  onRefresh: (proposalId: string) => Promise<void>;
  onUndo: (revision: number) => Promise<void>;
}

type StatusFilter = "all" | "pending" | "committed" | "closed";
type SimpleKind = "character" | "setting" | "secret" | "hook" | "event";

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
  bookTitle,
  currentRevision,
  proposals,
  commits,
  entities,
  chapters,
  jobs,
  selectedJobId,
  selectedJobDetail,
  loadingJobDetail,
  selectedProposalId,
  selectedDetail,
  loadingDetail,
  onSelectJob,
  onStartChapter,
  onResumeJob,
  onStopJob,
  onDiscardJob,
  onSelectProposal,
  onCreateProposal,
  onConfirm,
  onReject,
  onRefresh,
  onUndo,
}: ProposalPanelProps) {
  const [filter, setFilter] = useState<StatusFilter>("all");
  const [rejectReason, setRejectReason] = useState("");
  const [busyAction, setBusyAction] = useState<string | null>(null);

  // Manual proposal creator state
  const [showCreate, setShowCreate] = useState(false);
  const [propTitle, setPropTitle] = useState("");
  const [entityKind, setEntityKind] = useState<SimpleKind>("character");
  const [entityId, setEntityId] = useState("");
  const [fieldA, setFieldA] = useState("");
  const [fieldB, setFieldB] = useState("");
  const [fieldC, setFieldC] = useState("");
  const [quote, setQuote] = useState("");
  const [includeChapter, setIncludeChapter] = useState(false);
  const [chapterNum, setChapterNum] = useState("1");
  const [chapterTitle, setChapterTitle] = useState("");
  const [chapterText, setChapterText] = useState("");
  const [creating, setCreating] = useState(false);

  const filtered = useMemo(() => {
    return proposals.filter((p) => {
      if (filter === "pending") return p.status === "awaiting_author";
      if (filter === "committed") return p.status === "committed";
      if (filter === "closed") return p.status === "rejected" || p.status === "reverted" || p.status === "stale";
      return true;
    });
  }, [proposals, filter]);

  const pendingCount = proposals.filter((p) => p.status === "awaiting_author").length;
  const committedCount = proposals.filter((p) => p.status === "committed").length;

  async function handleCreateSubmit(e: React.FormEvent) {
    e.preventDefault();
    const id = entityId.trim();
    if (!propTitle.trim() || !id) return;

    const existing = entities.find((item) => item.kind === entityKind && item.id === id);
    const expectVersion = existing ? existing.version : 0;

    let change: Change;
    const baseQuote = quote.trim() ? { quote: quote.trim() } : {};
    switch (entityKind) {
      case "character":
        change = {
          kind: "character",
          id,
          expectVersion,
          body: {
            name: fieldA.trim(),
            traits: fieldB
              .split(/[,，、]/)
              .map((s) => s.trim())
              .filter(Boolean),
            notes: fieldC.trim(),
          },
          ...baseQuote,
        };
        break;
      case "setting":
        change = {
          kind: "setting",
          id,
          expectVersion,
          body: {
            title: fieldA.trim(),
            body: fieldB.trim(),
            keywords: fieldC
              .split(/[,，、]/)
              .map((s) => s.trim())
              .filter(Boolean),
          },
          ...baseQuote,
        };
        break;
      case "secret":
        change = {
          kind: "secret",
          id,
          expectVersion,
          body: { description: fieldA.trim() },
          ...baseQuote,
        };
        break;
      case "hook":
        change = {
          kind: "hook",
          id,
          expectVersion,
          body: {
            description: fieldA.trim(),
            status: "open",
            plantedChapter: Math.max(0, Number(fieldB) || 1),
            dueByChapter: fieldC.trim() ? Math.max(0, Number(fieldC) || 1) : null,
            note: "",
          },
          ...baseQuote,
        };
        break;
      case "event":
        change = {
          kind: "event",
          id,
          expectVersion,
          body: {
            day: Number(fieldB) || 1,
            chapter: Math.max(0, Number(fieldC) || 1),
            description: fieldA.trim(),
            flashback: false,
          },
          ...baseQuote,
        };
        break;
    }

    let chapter: ProposalContent["chapter"] = null;
    if (includeChapter && chapterTitle.trim() && chapterText.trim()) {
      const num = Math.max(1, Number(chapterNum) || 1);
      const existingCh = chapters.find((c) => c.number === num);
      chapter = {
        number: num,
        title: chapterTitle.trim(),
        text: chapterText,
        baseRev: existingCh ? existingCh.rev : 0,
      };
    }

    setCreating(true);
    try {
      const ok = await onCreateProposal({
        title: propTitle.trim(),
        changes: [change],
        chapter,
      });
      if (ok) {
        setPropTitle("");
        setEntityId("");
        setFieldA("");
        setFieldB("");
        setFieldC("");
        setQuote("");
        setIncludeChapter(false);
        setChapterTitle("");
        setChapterText("");
        setShowCreate(false);
      }
    } finally {
      setCreating(false);
    }
  }

  async function runAction(key: string, fn: () => Promise<void>) {
    setBusyAction(key);
    try {
      await fn();
    } finally {
      setBusyAction(null);
    }
  }

  return (
    <section aria-label="提案工作台与提交记录" className="space-y-4">
      <JobPipelineStrip
        jobs={jobs}
        selectedJobId={selectedJobId}
        selectedJobDetail={selectedJobDetail}
        loadingJobDetail={loadingJobDetail}
        hasOpenProposal={pendingCount > 0}
        onSelectJob={onSelectJob}
        onStartChapter={onStartChapter}
        onResumeJob={onResumeJob}
        onStopJob={onStopJob}
        onDiscardJob={onDiscardJob}
        onOpenProposal={onSelectProposal}
      />
      <div className="arc-surface-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-medium tracking-wide uppercase opacity-60">
              作者确认闸门 · 《{bookTitle}》 · 当前基线 r{currentRevision}
            </p>
            <h2 className="mt-1 text-xl font-semibold tracking-tight">
              提案审阅、确认落盘与安全撤销
            </h2>
            <p className="mt-1 text-sm opacity-75">
              新建提案仅停留在「待作者确认」，不会改动真相库；确认时绑定内容哈希原子写入。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowCreate((v) => !v)}
              className="arc-glass-pill-active inline-flex items-center gap-1 rounded-full px-3.5 py-1.5 text-xs font-semibold transition hover:opacity-90"
            >
              <PlusIcon className="h-3.5 w-3.5" />
              手工新建提案
            </button>
            <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="提案状态筛选">
              {(
                [
                  ["all", `全部 (${proposals.length})`],
                  ["pending", `待确认 (${pendingCount})`],
                  ["committed", `已落盘 (${committedCount})`],
                  ["closed", "已结束 / 过期"],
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

        {showCreate && (
          <form
            onSubmit={handleCreateSubmit}
            aria-label="手工新建提案表单"
            className="arc-surface-subtle mt-4 space-y-3.5 p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-semibold">手工新建提案（验证后停在待作者确认）</p>
              <span className="text-[11px] opacity-65">
                已有实体 ID 会自动匹配当前 version；新实体 expectVersion=0
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <label className="block md:col-span-2">
                <span className="text-xs font-medium opacity-75">提案标题</span>
                <input
                  type="text"
                  required
                  value={propTitle}
                  onChange={(e) => setPropTitle(e.target.value)}
                  placeholder="例如：第 1 章建档：林砚出场"
                  className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-3 py-2 text-sm outline-none focus:border-[var(--arc-focus)]"
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium opacity-75">事实类型</span>
                <select
                  value={entityKind}
                  onChange={(e) => setEntityKind(e.target.value as SimpleKind)}
                  className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-3 py-2 text-sm"
                >
                  {(["character", "setting", "secret", "hook", "event"] as const).map((k) => (
                    <option key={k} value={k}>
                      {KIND_LABEL[k]}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <label className="block">
                <span className="text-xs font-medium opacity-75">实体 ID（小写字母开头）</span>
                <input
                  type="text"
                  required
                  pattern="^[a-z][a-z0-9_-]{0,63}$"
                  value={entityId}
                  onChange={(e) => setEntityId(e.target.value)}
                  placeholder="例如：lin_yan"
                  className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-3 py-2 font-mono text-sm outline-none focus:border-[var(--arc-focus)]"
                />
              </label>

              {entityKind === "character" && (
                <>
                  <label className="block">
                    <span className="text-xs font-medium opacity-75">角色名</span>
                    <input
                      type="text"
                      required
                      value={fieldA}
                      onChange={(e) => setFieldA(e.target.value)}
                      placeholder="林砚"
                      className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-3 py-2 text-sm outline-none focus:border-[var(--arc-focus)]"
                    />
                  </label>
                  <label className="block">
                    <span className="text-xs font-medium opacity-75">特质（逗号分隔）</span>
                    <input
                      type="text"
                      value={fieldB}
                      onChange={(e) => setFieldB(e.target.value)}
                      placeholder="钟表匠学徒, 左腕铜印"
                      className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-3 py-2 text-sm outline-none focus:border-[var(--arc-focus)]"
                    />
                  </label>
                  <label className="block md:col-span-3">
                    <span className="text-xs font-medium opacity-75">备注</span>
                    <input
                      type="text"
                      value={fieldC}
                      onChange={(e) => setFieldC(e.target.value)}
                      placeholder="角色背景与当前状态说明"
                      className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-3 py-2 text-sm outline-none focus:border-[var(--arc-focus)]"
                    />
                  </label>
                </>
              )}

              {entityKind === "setting" && (
                <>
                  <label className="block">
                    <span className="text-xs font-medium opacity-75">设定标题</span>
                    <input
                      type="text"
                      required
                      value={fieldA}
                      onChange={(e) => setFieldA(e.target.value)}
                      placeholder="沉钟潮汐律"
                      className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-3 py-2 text-sm outline-none focus:border-[var(--arc-focus)]"
                    />
                  </label>
                  <label className="block">
                    <span className="text-xs font-medium opacity-75">关键词（逗号分隔）</span>
                    <input
                      type="text"
                      value={fieldC}
                      onChange={(e) => setFieldC(e.target.value)}
                      placeholder="朔望大潮, 青铜钟"
                      className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-3 py-2 text-sm outline-none focus:border-[var(--arc-focus)]"
                    />
                  </label>
                  <label className="block md:col-span-3">
                    <span className="text-xs font-medium opacity-75">设定正文</span>
                    <input
                      type="text"
                      required
                      value={fieldB}
                      onChange={(e) => setFieldB(e.target.value)}
                      placeholder="每逢朔望大潮子时，海底青铜钟自鸣三声"
                      className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-3 py-2 text-sm outline-none focus:border-[var(--arc-focus)]"
                    />
                  </label>
                </>
              )}

              {entityKind === "secret" && (
                <label className="block md:col-span-2">
                  <span className="text-xs font-medium opacity-75">秘密描述</span>
                  <input
                    type="text"
                    required
                    value={fieldA}
                    onChange={(e) => setFieldA(e.target.value)}
                    placeholder="白鹭号第三页舱单记录了一具无铭文钟胚"
                    className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-3 py-2 text-sm outline-none focus:border-[var(--arc-focus)]"
                  />
                </label>
              )}

              {entityKind === "hook" && (
                <>
                  <label className="block">
                    <span className="text-xs font-medium opacity-75">伏笔描述</span>
                    <input
                      type="text"
                      required
                      value={fieldA}
                      onChange={(e) => setFieldA(e.target.value)}
                      placeholder="防波堤缝隙拾得刻有七字的铜钥匙"
                      className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-3 py-2 text-sm outline-none focus:border-[var(--arc-focus)]"
                    />
                  </label>
                  <label className="block">
                    <span className="text-xs font-medium opacity-75">埋设章节号</span>
                    <input
                      type="number"
                      min={0}
                      value={fieldB}
                      onChange={(e) => setFieldB(e.target.value)}
                      placeholder="1"
                      className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-3 py-2 text-sm outline-none focus:border-[var(--arc-focus)]"
                    />
                  </label>
                </>
              )}

              {entityKind === "event" && (
                <>
                  <label className="block">
                    <span className="text-xs font-medium opacity-75">事件描述</span>
                    <input
                      type="text"
                      required
                      value={fieldA}
                      onChange={(e) => setFieldA(e.target.value)}
                      placeholder="望月子时沉钟三鸣"
                      className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-3 py-2 text-sm outline-none focus:border-[var(--arc-focus)]"
                    />
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block">
                      <span className="text-xs font-medium opacity-75">第几天</span>
                      <input
                        type="number"
                        value={fieldB}
                        onChange={(e) => setFieldB(e.target.value)}
                        placeholder="1"
                        className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-3 py-2 text-sm outline-none focus:border-[var(--arc-focus)]"
                      />
                    </label>
                    <label className="block">
                      <span className="text-xs font-medium opacity-75">章节号</span>
                      <input
                        type="number"
                        min={0}
                        value={fieldC}
                        onChange={(e) => setFieldC(e.target.value)}
                        placeholder="1"
                        className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-3 py-2 text-sm outline-none focus:border-[var(--arc-focus)]"
                      />
                    </label>
                  </div>
                </>
              )}
            </div>

            <label className="block">
              <span className="text-xs font-medium opacity-75">原文摘录（可选）</span>
              <input
                type="text"
                value={quote}
                onChange={(e) => setQuote(e.target.value)}
                placeholder="支撑此条事实变更的原文句子"
                className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-3 py-2 text-sm outline-none focus:border-[var(--arc-focus)]"
              />
            </label>

            <label className="flex cursor-pointer items-center gap-2 text-xs font-medium">
              <input
                type="checkbox"
                checked={includeChapter}
                onChange={(e) => setIncludeChapter(e.target.checked)}
                className="h-4 w-4 rounded"
              />
              <span>附带章节正文草稿</span>
            </label>

            {includeChapter && (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
                <label className="block">
                  <span className="text-xs font-medium opacity-75">章节号</span>
                  <input
                    type="number"
                    required
                    min={1}
                    value={chapterNum}
                    onChange={(e) => setChapterNum(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-3 py-2 text-sm outline-none focus:border-[var(--arc-focus)]"
                  />
                </label>
                <label className="block md:col-span-3">
                  <span className="text-xs font-medium opacity-75">章节标题</span>
                  <input
                    type="text"
                    required
                    value={chapterTitle}
                    onChange={(e) => setChapterTitle(e.target.value)}
                    placeholder="第一章 雾港钟声"
                    className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-3 py-2 text-sm outline-none focus:border-[var(--arc-focus)]"
                  />
                </label>
                <label className="block md:col-span-4">
                  <span className="text-xs font-medium opacity-75">章节正文</span>
                  <textarea
                    rows={4}
                    required
                    value={chapterText}
                    onChange={(e) => setChapterText(e.target.value)}
                    placeholder="输入章节正文内容…"
                    className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] p-3 text-sm leading-6 outline-none focus:border-[var(--arc-focus)]"
                  />
                </label>
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="rounded-full border border-[var(--arc-border-strong)] px-3.5 py-1.5 text-xs font-medium hover:bg-[var(--arc-accent-soft)]"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={creating}
                className="arc-glass-pill-active rounded-full px-4 py-1.5 text-xs font-semibold transition hover:opacity-90 disabled:opacity-45"
              >
                {creating ? "创建中…" : "创建待审提案"}
              </button>
            </div>
          </form>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,21rem)_minmax(0,1fr)]">
        <div className="space-y-4">
          <div className="arc-surface-card p-3">
            <h3 className="px-2 pb-2 text-xs font-semibold tracking-wide uppercase opacity-60">
              提案列表（{filtered.length}）
            </h3>
            {filtered.length === 0 ? (
              <p className="p-6 text-center text-sm opacity-65">
                {proposals.length === 0
                  ? "暂无提案。点击上方「手工新建提案」即可创建第一条待审提案。"
                  : "当前筛选下没有提案。"}
              </p>
            ) : (
              <ul className="space-y-1.5" aria-label="提案列表">
                {filtered.map((item) => {
                  const isSelected = selectedProposalId === item.id;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => onSelectProposal(item.id)}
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
                            {item.chapter !== null ? `Ch.${item.chapter} · ` : ""}base r{item.baseRevision}
                          </span>
                        </div>
                        <p className="mt-1.5 text-sm font-semibold leading-snug">{item.title}</p>
                        <p className="mt-1 text-[11px] opacity-70">
                          {item.changes} 处事实变更 · {item.kind === "undo" ? "撤销提交" : "内容提案"}
                        </p>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="arc-surface-card p-4">
            <h3 className="text-xs font-semibold tracking-wide uppercase opacity-60">
              提交记录与撤销（{commits.length}）
            </h3>
            {commits.length === 0 ? (
              <p className="mt-3 text-xs opacity-65">尚未有任何已落盘的提交。</p>
            ) : (
              <ul className="mt-2.5 space-y-2" aria-label="提交记录列表">
                {commits.map((c) => (
                  <li key={c.revision} className="arc-surface-subtle p-3 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-semibold">
                        r{c.revision} · {c.kind === "undo" ? "撤销" : "提交"}
                      </span>
                      <span className={`rounded-full border px-2 py-0.2 text-[10px] ${statusTone(c.status)}`}>
                        {PROPOSAL_STATUS_LABEL[c.status]}
                      </span>
                    </div>
                    <p className="mt-1 font-medium">{c.title}</p>
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <span className="font-mono text-[10px] opacity-60">{c.createdAt}</span>
                      {c.undoable && (
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => void runAction(`undo-${c.revision}`, () => onUndo(c.revision))}
                          className="inline-flex items-center gap-1 rounded-full border border-rose-500/40 bg-rose-500/10 px-2.5 py-1 text-[11px] font-semibold text-rose-700 transition hover:bg-rose-500/20 disabled:opacity-45 dark:text-rose-300"
                        >
                          <UndoIcon className="h-3 w-3" />
                          {busyAction === `undo-${c.revision}` ? "撤销中…" : "撤销此次提交"}
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <div className="arc-surface-card p-6">
          {loadingDetail ? (
            <p className="py-12 text-center text-sm opacity-65">正在从引擎读取提案详情与内容哈希…</p>
          ) : !selectedDetail ? (
            <p className="py-12 text-center text-sm opacity-65">请选择左侧提案查看全部变更与内容哈希。</p>
          ) : (
            <div className="space-y-6">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--arc-border)] pb-4">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${statusTone(selectedDetail.summary.status)}`}
                    >
                      {PROPOSAL_STATUS_LABEL[selectedDetail.summary.status]}
                    </span>
                    <span className="font-mono text-xs opacity-60">{selectedDetail.summary.id}</span>
                    <span className="font-mono text-xs opacity-60">
                      base r{selectedDetail.summary.baseRevision}
                    </span>
                  </div>
                  <h3 className="text-xl font-semibold tracking-tight">{selectedDetail.summary.title}</h3>
                  {selectedDetail.summary.reason && (
                    <p className="text-xs opacity-75">备注：{selectedDetail.summary.reason}</p>
                  )}
                </div>
                <div className="text-right font-mono text-[11px] opacity-65">
                  <p title={selectedDetail.contentHash}>
                    sha256: {selectedDetail.contentHash.slice(0, 16)}…
                  </p>
                  <p className="mt-0.5">{selectedDetail.summary.createdAt}</p>
                </div>
              </div>

              <div>
                <h4 className="text-xs font-semibold tracking-wide uppercase opacity-60">
                  全部事实变更对比（{selectedDetail.diff.length} 项）
                </h4>
                {selectedDetail.diff.length === 0 ? (
                  <p className="mt-2 text-xs opacity-65">本提案不包含事实实体变更。</p>
                ) : (
                  <div className="mt-2.5 space-y-3">
                    {selectedDetail.diff.map((d, idx) => (
                      <div key={`${d.kind}:${d.id}:${idx}`} className="arc-surface-subtle p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="rounded border border-[var(--arc-border-strong)] px-2 py-0.5 text-[11px] font-medium">
                              {KIND_LABEL[d.kind]}
                            </span>
                            <span className="font-mono text-xs font-semibold">{d.id}</span>
                          </div>
                          <span className="font-mono text-[11px] opacity-65">
                            {d.before === null ? "新增" : d.after === null ? "删除" : "更新"}
                          </span>
                        </div>
                        <div className="mt-3 grid grid-cols-1 gap-2.5 md:grid-cols-2">
                          <div className="rounded-xl border border-rose-500/20 bg-rose-500/6 p-3 text-xs">
                            <p className="font-semibold text-rose-700 dark:text-rose-300">变更前</p>
                            <pre className="mt-1 overflow-x-auto font-mono text-[11px] leading-5 whitespace-pre-wrap">
                              {formatBodyPreview(d.before)}
                            </pre>
                          </div>
                          <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/8 p-3 text-xs">
                            <p className="font-semibold text-emerald-700 dark:text-emerald-300">变更后</p>
                            <pre className="mt-1 overflow-x-auto font-mono text-[11px] leading-5 whitespace-pre-wrap">
                              {formatBodyPreview(d.after)}
                            </pre>
                          </div>
                        </div>
                        {d.quote && (
                          <p className="mt-2.5 border-l-2 border-[var(--arc-border-strong)] pl-3 text-xs opacity-80">
                            摘录：{d.quote}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {selectedDetail.content.chapter && (
                <div>
                  <h4 className="text-xs font-semibold tracking-wide uppercase opacity-60">
                    附带章节正文（第 {selectedDetail.content.chapter.number} 章 ·{" "}
                    {selectedDetail.content.chapter.title}）
                  </h4>
                  {selectedDetail.chapterBefore !== null ? (
                    <div className="mt-2.5 grid grid-cols-1 gap-3 md:grid-cols-2">
                      <div className="rounded-xl border border-rose-500/20 bg-rose-500/6 p-4 text-xs leading-6 whitespace-pre-wrap">
                        <p className="mb-1.5 font-semibold text-rose-700 dark:text-rose-300">原有正文</p>
                        {selectedDetail.chapterBefore}
                      </div>
                      <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/8 p-4 text-xs leading-6 whitespace-pre-wrap">
                        <p className="mb-1.5 font-semibold text-emerald-700 dark:text-emerald-300">提案正文</p>
                        {selectedDetail.content.chapter.text ?? "（移除该章）"}
                      </div>
                    </div>
                  ) : (
                    <div className="arc-surface-subtle mt-2.5 p-4 text-xs leading-7 whitespace-pre-wrap">
                      {selectedDetail.content.chapter.text ?? "（移除该章）"}
                    </div>
                  )}
                </div>
              )}

              {selectedDetail.evidence && (
                <div className="space-y-3 rounded-2xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface-subtle)] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-semibold tracking-wide uppercase opacity-75">
                      任务依据与引用校验（任务 {selectedDetail.evidence.jobId}）
                    </h4>
                    <span className="font-mono text-[11px] opacity-65">
                      引用 {selectedDetail.evidence.citations.length} · 缺口{" "}
                      {selectedDetail.evidence.gaps.length} · 问题{" "}
                      {selectedDetail.evidence.issues.length}
                    </span>
                  </div>

                  {selectedDetail.evidence.citations.length > 0 && (
                    <ul className="space-y-1.5 text-xs">
                      {selectedDetail.evidence.citations.map((c, idx) => (
                        <li
                          key={`${c.source}:${c.id}:${idx}`}
                          className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 ${
                            c.stale
                              ? "border-rose-500/45 bg-rose-500/10 text-rose-800 dark:text-rose-200"
                              : "border-[var(--arc-border)] bg-[var(--arc-surface)]"
                          }`}
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="rounded border border-current/25 px-1.5 py-0.2 text-[10px]">
                              {SOURCE_KIND_LABEL[c.source] ?? c.source}
                            </span>
                            <span className="font-medium">{c.label}</span>
                            <span className="font-mono text-[10px] opacity-70">v{c.version}</span>
                          </div>
                          {c.stale ? (
                            <span className="font-semibold text-rose-700 dark:text-rose-300">
                              引用已过期
                            </span>
                          ) : (
                            <span className="font-mono text-[10px] opacity-60">
                              {c.hash.slice(0, 10)}…
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}

                  {selectedDetail.evidence.gaps.length > 0 && (
                    <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs">
                      <p className="font-semibold text-amber-800 dark:text-amber-200">资料缺口</p>
                      <ul className="mt-1 list-disc space-y-0.5 pl-4">
                        {selectedDetail.evidence.gaps.map((g, i) => (
                          <li key={i}>{g}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {selectedDetail.evidence.issues.length > 0 && (
                    <div className="rounded-xl border border-amber-500/35 bg-amber-500/8 p-3 text-xs">
                      <p className="font-semibold text-amber-800 dark:text-amber-200">遗留问题</p>
                      <ul className="mt-1 space-y-1">
                        {selectedDetail.evidence.issues.map((iss, i) => (
                          <li key={i}>
                            <span className="font-mono text-[10px]">[{iss.code}]</span> {iss.message}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--arc-border)] pt-4">
                {selectedDetail.summary.status === "awaiting_author" ? (
                  <>
                    <input
                      type="text"
                      value={rejectReason}
                      onChange={(e) => setRejectReason(e.target.value)}
                      placeholder="可选：填写驳回原因…"
                      aria-label="驳回原因"
                      className="min-w-[14rem] flex-1 rounded-full border border-[var(--arc-border-strong)] bg-[var(--arc-surface-subtle)] px-4 py-2 text-xs outline-none focus:border-[var(--arc-focus)]"
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() =>
                          void runAction("reject", async () => {
                            await onReject(selectedDetail.summary.id, rejectReason.trim());
                            setRejectReason("");
                          })
                        }
                        className="rounded-full border border-[var(--arc-border-strong)] px-4 py-2 text-xs font-semibold transition hover:bg-[var(--arc-accent-soft)] disabled:opacity-45"
                      >
                        {busyAction === "reject" ? "驳回中…" : "驳回提案"}
                      </button>
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() =>
                          void runAction("confirm", () =>
                            onConfirm(selectedDetail.summary.id, selectedDetail.contentHash),
                          )
                        }
                        className="arc-glass-pill-active rounded-full px-5 py-2 text-xs font-semibold transition hover:opacity-90 disabled:opacity-45"
                      >
                        {busyAction === "confirm" ? "写入中…" : "确认并写入真相库"}
                      </button>
                    </div>
                  </>
                ) : selectedDetail.summary.status === "stale" ? (
                  <>
                    <p className="text-xs opacity-75">
                      该提案基线已落后于当前真相库，可尝试基于最新真相重新生成。
                    </p>
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() =>
                        void runAction("refresh", () => onRefresh(selectedDetail.summary.id))
                      }
                      className="arc-glass-pill-active rounded-full px-4 py-2 text-xs font-semibold transition hover:opacity-90 disabled:opacity-45"
                    >
                      {busyAction === "refresh" ? "刷新中…" : "基于当前真相刷新提案"}
                    </button>
                  </>
                ) : (
                  <p className="text-xs opacity-70">
                    该提案当前状态为「{PROPOSAL_STATUS_LABEL[selectedDetail.summary.status]}」。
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
