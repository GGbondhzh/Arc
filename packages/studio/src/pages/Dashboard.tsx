import { fetchJson, useApi, postApi } from "../hooks/use-api";
import { useEffect, useMemo, useState, useRef } from "react";
import { useServiceStore } from "../store/service";
import { useNewSSEMessages, type SSEMessage } from "../hooks/use-sse";
import type { Theme } from "../hooks/use-theme";
import type { TFunction } from "../hooks/use-i18n";
import { deriveActiveBookIds, shouldRefetchBookCollections } from "../hooks/use-book-activity";
import { tr } from "../lib/app-language";
import { ConfirmDialog } from "../components/ConfirmDialog";
import {
  PIPELINE_STAGES,
  SAMPLE_AUDIT_ITEMS,
  SAMPLE_CHAPTER_PIPELINE,
  SAMPLE_PROPOSALS,
  SAMPLE_TRUTH_ITEMS,
  classifyTruthFile,
  extractRealAuditItems,
  mapChaptersToPipeline,
  type AuditSeverity,
  type PipelineStage,
  type ProposalDecision,
  type RawChapterMeta,
  type RawTruthFile,
  type TruthCategory,
} from "../components/workbench/ArcWorkbenchData";
import {
  Plus,
  BookOpen,
  BarChart2,
  Zap,
  Clock,
  CheckCircle2,
  AlertCircle,
  MoreVertical,
  Flame,
  Trash2,
  Settings,
  Download,
  FileText,
  Users,
  Bookmark,
  History,
  ShieldAlert,
  Check,
  X,
  RotateCcw,
  ArrowRight,
  Layers,
  Sparkles,
  Scale,
} from "lucide-react";

interface BookSummary {
  readonly id: string;
  readonly title: string;
  readonly genre: string;
  readonly status: string;
  readonly chaptersWritten: number;
  readonly language?: string;
  readonly fanficMode?: string;
}

interface Nav {
  toBook: (id: string) => void;
  toBookSettings: (id: string) => void;
  toAnalytics: (id: string) => void;
  toBookCreate: () => void;
  toWork: (id: string) => void;
  toServices: () => void;
  toTruth?: (bookId: string) => void;
  toChapter?: (bookId: string, chapterNumber: number) => void;
}

function BookMenu({ bookId, bookTitle, nav, t, onDelete, onOpenChange }: {
  readonly bookId: string;
  readonly bookTitle: string;
  readonly nav: Nav;
  readonly t: TFunction;
  readonly onDelete: () => void;
  readonly onOpenChange?: (open: boolean) => void;
}) {
  const [open, setOpenRaw] = useState(false);
  const setOpen = (next: boolean) => {
    setOpenRaw(next);
    onOpenChange?.(next);
  };
  const [confirmDelete, setConfirmDelete] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [open]);

  const handleDelete = async () => {
    setConfirmDelete(false);
    setOpen(false);
    await fetchJson(`/books/${bookId}`, { method: "DELETE" });
    onDelete();
  };

  return (
    <div ref={menuRef} className="relative">
      <button
        type="button"
        aria-label={tr("更多书籍操作", "More book actions")}
        onClick={() => setOpen(!open)}
        className="p-2.5 rounded-full text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors cursor-pointer"
      >
        <MoreVertical size={16} />
      </button>
      {open && (
        <div className="absolute right-0 top-full mt-1 w-44 bg-card border border-border rounded-[16px] shadow-lg py-1 z-50 fade-in">
          <button
            type="button"
            onClick={() => { setOpen(false); nav.toBookSettings(bookId); }}
            className="w-full flex items-center gap-2.5 px-3.5 py-2 text-sm text-foreground hover:bg-secondary/60 transition-colors cursor-pointer"
          >
            <Settings size={14} className="text-muted-foreground" />
            {t("book.settings")}
          </button>
          <a
            href={`/api/v1/books/${bookId}/export?format=txt`}
            download
            onClick={() => setOpen(false)}
            className="w-full flex items-center gap-2.5 px-3.5 py-2 text-sm text-foreground hover:bg-secondary/60 transition-colors cursor-pointer"
          >
            <Download size={14} className="text-muted-foreground" />
            {t("book.export")}
          </a>
          <div className="border-t border-border/60 my-1" />
          <button
            type="button"
            onClick={() => { setOpen(false); setConfirmDelete(true); }}
            className="w-full flex items-center gap-2.5 px-3.5 py-2 text-sm text-destructive hover:bg-destructive/10 transition-colors cursor-pointer"
          >
            <Trash2 size={14} />
            {t("book.deleteBook")}
          </button>
        </div>
      )}
      <ConfirmDialog
        open={confirmDelete}
        title={t("book.deleteBook")}
        message={`${t("book.confirmDelete")}\n\n"${bookTitle}"`}
        confirmLabel={t("common.delete")}
        cancelLabel={t("common.cancel")}
        variant="danger"
        onConfirm={handleDelete}
        onCancel={() => setConfirmDelete(false)}
      />
    </div>
  );
}

const TRUTH_TABS: ReadonlyArray<{
  readonly id: "all" | TruthCategory;
  readonly labelZh: string;
  readonly labelEn: string;
}> = [
  { id: "all", labelZh: "全部", labelEn: "All" },
  { id: "character", labelZh: "角色", labelEn: "Characters" },
  { id: "setting", labelZh: "设定", labelEn: "Canon" },
  { id: "hook", labelZh: "伏笔", labelEn: "Hooks" },
  { id: "timeline", labelZh: "时间线", labelEn: "Timeline" },
];

function TruthCategoryIcon({ category }: { readonly category: TruthCategory }) {
  switch (category) {
    case "character":
      return <Users size={14} className="shrink-0 text-muted-foreground" />;
    case "setting":
      return <FileText size={14} className="shrink-0 text-muted-foreground" />;
    case "hook":
      return <Bookmark size={14} className="shrink-0 text-muted-foreground" />;
    case "timeline":
      return <History size={14} className="shrink-0 text-muted-foreground" />;
  }
}

function severityBadge(severity: AuditSeverity): { label: string; className: string } {
  switch (severity) {
    case "high":
      return {
        label: tr("高优先级", "High"),
        className: "border-destructive/30 bg-destructive/10 text-destructive",
      };
    case "medium":
      return {
        label: tr("中优先级", "Medium"),
        className: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
      };
    case "low":
      return {
        label: tr("提示", "Low"),
        className: "border-border bg-secondary text-muted-foreground",
      };
  }
}

function stageLabel(stage: PipelineStage): string {
  const found = PIPELINE_STAGES.find((s) => s.id === stage);
  return found ? tr(found.labelZh, found.labelEn) : stage;
}

export function Dashboard({
  nav,
  sse,
  t,
  onOpenAbout,
}: {
  nav: Nav;
  sse: { messages: ReadonlyArray<SSEMessage> };
  theme: Theme;
  t: TFunction;
  onOpenAbout?: () => void;
}) {
  const [menuOpenBookId, setMenuOpenBookId] = useState<string | null>(null);
  const [selectedBookId, setSelectedBookId] = useState<string | null>(null);
  const [truthFilter, setTruthFilter] = useState<"all" | TruthCategory>("all");
  const [proposalDecisions, setProposalDecisions] = useState<Record<string, ProposalDecision>>({});

  const { data, loading, error, refetch } = useApi<{ books: ReadonlyArray<BookSummary> }>("/books");
  const worksQuery = useApi<{
    works: ReadonlyArray<{
      readonly id: string;
      readonly title: string;
      readonly profileId: string;
      readonly status: string;
      readonly artifactCount: number;
    }>;
  }>("/works");

  const books = data?.books ?? [];
  const otherWorks = (worksQuery.data?.works ?? []).filter((work) => work.profileId !== "longform-novel");

  const activeBookId = useMemo(() => {
    if (books.length === 0) return null;
    if (selectedBookId && books.some((b) => b.id === selectedBookId)) return selectedBookId;
    return books[0].id;
  }, [books, selectedBookId]);

  const activeBook = useMemo(
    () => books.find((b) => b.id === activeBookId) ?? null,
    [books, activeBookId],
  );

  // Pull real book detail (chapters + observations) and real truth files when a book exists
  const bookDetailQuery = useApi<{
    chapters: ReadonlyArray<RawChapterMeta>;
    nextChapter: number;
  }>(activeBookId ? `/books/${activeBookId}` : "");

  const truthQuery = useApi<{
    files: ReadonlyArray<RawTruthFile>;
  }>(activeBookId ? `/books/${activeBookId}/truth` : "");

  const writingBooks = useMemo(() => deriveActiveBookIds(sse.messages), [sse.messages]);
  const isWritingActiveBook = activeBookId ? writingBooks.has(activeBookId) : false;

  const serviceStoreServices = useServiceStore((s) => s.services);
  const fetchServices = useServiceStore((s) => s.fetchServices);
  useEffect(() => {
    void fetchServices();
  }, [fetchServices]);
  const hasServices = serviceStoreServices.some((s) => s.connected);

  const logEvents = sse.messages.filter((m) => m.event === "log").slice(-8);
  const progressEvent = sse.messages.filter((m) => m.event === "llm:progress").slice(-1)[0];

  useNewSSEMessages(sse.messages, (recent) => {
    if (shouldRefetchBookCollections(recent)) {
      refetch();
      worksQuery.refetch();
      if (activeBookId) {
        bookDetailQuery.refetch();
        truthQuery.refetch();
      }
    }
  });

  // 1. Truth Files (real first, sample fallback clearly labeled)
  const realTruthItems = useMemo(() => {
    const raw = truthQuery.data?.files ?? [];
    return raw
      .map(classifyTruthFile)
      .filter((item): item is NonNullable<typeof item> => item !== null);
  }, [truthQuery.data]);

  const usingSampleTruth = realTruthItems.length === 0;
  const allTruthItems = usingSampleTruth ? SAMPLE_TRUTH_ITEMS : realTruthItems;
  const filteredTruthItems = useMemo(
    () => (truthFilter === "all" ? allTruthItems : allTruthItems.filter((item) => item.category === truthFilter)),
    [allTruthItems, truthFilter],
  );

  // 2. Chapter Pipeline (real chapters mapped first, sample fallback clearly labeled)
  const realPipelineItems = useMemo(
    () => mapChaptersToPipeline(bookDetailQuery.data?.chapters ?? [], isWritingActiveBook),
    [bookDetailQuery.data, isWritingActiveBook],
  );
  const usingSamplePipeline = realPipelineItems.length === 0;
  const pipelineItems = usingSamplePipeline ? SAMPLE_CHAPTER_PIPELINE : realPipelineItems;

  const stageCounts = useMemo(() => {
    const counts: Record<PipelineStage, number> = {
      outline: 0,
      draft: 0,
      audit: 0,
      revise: 0,
      confirm: 0,
      commit: 0,
    };
    for (const ch of pipelineItems) {
      counts[ch.stage] += 1;
    }
    return counts;
  }, [pipelineItems]);

  // 3. Audit Results (real observations first, sample fallback clearly labeled)
  const realAuditItems = useMemo(
    () => extractRealAuditItems(bookDetailQuery.data?.chapters ?? []),
    [bookDetailQuery.data],
  );
  const usingSampleAudit = realAuditItems.length === 0;
  const auditItems = usingSampleAudit ? SAMPLE_AUDIT_ITEMS : realAuditItems;

  // 4. Author Confirmation Proposals (backend proposal endpoint not wired yet -> explicit preview)
  const proposals = SAMPLE_PROPOSALS;
  const pendingProposalCount = proposals.filter((p) => (proposalDecisions[p.id] ?? "pending") === "pending").length;

  const setDecision = (id: string, decision: ProposalDecision) => {
    setProposalDecisions((prev) => ({ ...prev, [id]: decision }));
  };

  if (loading || worksQuery.loading) {
    return (
      <div className="flex flex-col items-center justify-center py-32 space-y-4">
        <div className="w-8 h-8 border-2 border-primary/20 border-t-primary rounded-full animate-spin" />
        <span className="text-sm text-muted-foreground animate-pulse">
          {tr("正在加载 Arc 工作台…", "Loading Arc Workbench…")}
        </span>
      </div>
    );
  }

  if (error || worksQuery.error) {
    return (
      <div className="flex flex-col items-center justify-center py-20 bg-destructive/5 border border-destructive/20 rounded-[20px]">
        <AlertCircle className="text-destructive mb-4" size={32} />
        <h2 className="text-lg font-semibold text-destructive">{tr("加载工作台失败", "Failed to load workbench")}</h2>
        <p className="text-sm text-muted-foreground mt-1">{error ?? worksQuery.error}</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Model config reminder */}
      {!hasServices && (
        <div className="arc-surface-card rounded-[18px] px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-secondary text-foreground">
              <Sparkles size={15} />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-medium text-foreground">
                {tr("尚未配置 AI 模型服务", "No AI model provider configured yet")}
              </div>
              <div className="text-xs text-muted-foreground">
                {tr("配置好至少一个模型服务商后即可驱动草稿与连续性审计。", "Configure at least one provider to run drafting and continuity audits.")}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={nav.toServices}
            className="rounded-full bg-foreground text-background px-4 py-1.5 text-xs font-medium hover:opacity-90 transition-opacity shrink-0"
          >
            {tr("前往配置", "Configure")}
          </button>
        </div>
      )}

      {/* Workbench Hero & Book Switcher */}
      <section className="flex flex-col gap-4 border-b border-border/60 pb-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-serif text-3xl sm:text-4xl font-medium tracking-tight text-foreground not-italic">
                {activeBook ? activeBook.title : tr("Arc 作者工作台", "Arc Author Workbench")}
              </h1>
              {!activeBook && (
                <span className="inline-flex items-center rounded-full border border-amber-500/35 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-medium text-amber-800 dark:text-amber-300">
                  {tr("示例预览模式 · 尚无书籍", "Sample Preview · No Books Yet")}
                </span>
              )}
            </div>
            <p className="text-sm text-muted-foreground">
              {tr(
                "真相文件拥有事实 · Agent 拥有推理 · 作者拥有最终决策",
                "Truth files own facts · Agents own reasoning · Authors own final decisions",
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {activeBook && (
              <button
                type="button"
                disabled={isWritingActiveBook}
                onClick={async () => {
                  try {
                    await postApi(`/books/${activeBook.id}/write-next`);
                  } catch (e) {
                    alert(e instanceof Error ? e.message : "Write failed");
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-full bg-primary text-primary-foreground px-4 py-2 text-xs font-semibold hover:opacity-90 transition-opacity disabled:opacity-50"
              >
                <Zap size={14} />
                <span>{isWritingActiveBook ? t("dash.writing") : t("dash.writeNext")}</span>
              </button>
            )}
            <button
              type="button"
              onClick={nav.toBookCreate}
              className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card text-foreground px-4 py-2 text-xs font-medium hover:bg-secondary transition-colors"
            >
              <Plus size={14} />
              <span>{t("nav.newBook")}</span>
            </button>
          </div>
        </div>

        {/* Book switcher strip when multiple books exist */}
        {books.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-muted-foreground mr-1">{tr("当前书目：", "Active Book:")}</span>
            {books.map((book) => {
              const selected = book.id === activeBookId;
              return (
                <button
                  key={book.id}
                  type="button"
                  onClick={() => setSelectedBookId(book.id)}
                  aria-pressed={selected}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors border ${
                    selected
                      ? "bg-foreground text-background border-foreground"
                      : "bg-card text-muted-foreground border-border hover:text-foreground"
                  }`}
                >
                  <BookOpen size={12} />
                  <span className="max-w-[180px] truncate">{book.title}</span>
                  <span className="opacity-70">({book.chaptersWritten})</span>
                </button>
              );
            })}
            {activeBook && nav.toTruth && (
              <button
                type="button"
                onClick={() => nav.toTruth?.(activeBook.id)}
                className="ml-auto inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors"
              >
                <span>{tr("打开完整真相文件编辑器", "Open Truth Editor")}</span>
                <ArrowRight size={13} />
              </button>
            )}
          </div>
        )}
      </section>

      {/* First-class #1: Chapter Pipeline (大纲 → 草稿 → 审计 → 修订 → 确认 → 落盘) */}
      <section aria-labelledby="arc-pipeline-heading" className="arc-surface-card rounded-[20px] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <Layers size={18} className="text-foreground shrink-0" />
            <div>
              <h2 id="arc-pipeline-heading" className="font-sans text-base font-semibold text-foreground tracking-normal">
                {tr("章节管线状态", "Chapter Pipeline")}
              </h2>
              <p className="text-xs text-muted-foreground">
                {tr("大纲 → 草稿 → 审计 → 修订 → 确认 → 落盘", "Outline → Draft → Audit → Revise → Confirm → Commit")}
              </p>
            </div>
          </div>
          <span className="inline-flex items-center rounded-full border border-border bg-secondary/70 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground">
            {usingSamplePipeline
              ? tr("示例占位数据 · 待创建章节", "Sample Data · No Chapters Yet")
              : tr("基于真实章节推演 · 细粒度状态机待后端接入", "Derived from Real Chapters · Stage API Pending")}
          </span>
        </div>

        {/* 6-Stage Track */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          {PIPELINE_STAGES.map((stage, idx) => {
            const count = stageCounts[stage.id];
            const isAuthorGate = stage.id === "confirm";
            return (
              <div
                key={stage.id}
                className={`rounded-[14px] border p-3 flex flex-col justify-between gap-2 ${
                  count > 0
                    ? isAuthorGate
                      ? "border-primary/45 bg-primary/5"
                      : "border-border bg-secondary/45"
                    : "border-border/60 bg-background/50"
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] font-mono text-muted-foreground">0{idx + 1}</span>
                  <span className="text-[10px] text-muted-foreground truncate">
                    {tr(stage.ownerZh, stage.ownerEn)}
                  </span>
                </div>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-sm font-semibold text-foreground">
                    {tr(stage.labelZh, stage.labelEn)}
                  </span>
                  <span className={`font-mono text-base font-semibold tabular-nums ${count > 0 ? "text-foreground" : "text-muted-foreground/50"}`}>
                    {count}
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        {/* Recent Chapters in Pipeline */}
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4 pt-1">
          {pipelineItems.slice(-4).map((ch) => (
            <button
              key={`${ch.isSample ? "sample" : "real"}-${ch.number}`}
              type="button"
              disabled={ch.isSample || !activeBook || !nav.toChapter}
              onClick={() => {
                if (!ch.isSample && activeBook && nav.toChapter) {
                  nav.toChapter(activeBook.id, ch.number);
                }
              }}
              className="rounded-[14px] border border-border/80 bg-background/60 px-3.5 py-2.5 text-left transition-colors hover:border-foreground/30 disabled:cursor-default disabled:hover:border-border/80"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-xs text-muted-foreground">
                  CH.{String(ch.number).padStart(2, "0")}
                </span>
                <span className="inline-flex items-center rounded-full border border-border bg-card px-2 py-0.5 text-[11px] font-medium text-foreground">
                  {stageLabel(ch.stage)}
                </span>
              </div>
              <div className="mt-1.5 text-sm font-medium text-foreground truncate">{ch.title}</div>
              <div className="mt-1 flex items-center justify-between text-[11px] text-muted-foreground">
                <span className="tabular-nums">{ch.wordCount.toLocaleString()} {t("book.words")}</span>
                {ch.observationCount > 0 && (
                  <span className="text-amber-700 dark:text-amber-300 font-medium">
                    {ch.observationCount} {tr("条审计", "findings")}
                  </span>
                )}
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* Middle 2-column grid: Truth Files + Audit Findings */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* First-class #2: Truth Files (角色 / 设定 / 伏笔 / 时间线) */}
        <section aria-labelledby="arc-truth-heading" className="arc-surface-card rounded-[20px] p-5 lg:col-span-7 flex flex-col gap-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 id="arc-truth-heading" className="font-sans text-base font-semibold text-foreground tracking-normal">
                {tr("真相文件", "Truth Files")}
              </h2>
              <p className="text-xs text-muted-foreground mt-0.5">
                {tr("角色 · 设定 · 伏笔 · 时间线（唯一事实来源）", "Characters · Canon · Hooks · Timeline (Source of Truth)")}
              </p>
            </div>
            <span className="inline-flex items-center rounded-full border border-border bg-secondary/70 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground">
              {usingSampleTruth
                ? tr("示例占位数据", "Sample Data")
                : tr(`已接入真实真相文件 (${realTruthItems.length})`, `Live Truth Files (${realTruthItems.length})`)}
            </span>
          </div>

          {/* Category Filter Pills */}
          <div role="tablist" aria-label={tr("真相文件分类", "Truth categories")} className="flex flex-wrap gap-1.5">
            {TRUTH_TABS.map((tab) => {
              const active = truthFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTruthFilter(tab.id)}
                  className={`rounded-full px-3 py-1 text-xs font-medium transition-colors border ${
                    active
                      ? "bg-foreground text-background border-foreground"
                      : "bg-background text-muted-foreground border-border hover:text-foreground"
                  }`}
                >
                  {tr(tab.labelZh, tab.labelEn)}
                </button>
              );
            })}
          </div>

          {/* Truth File Cards (Standard opaque cards, never glass) */}
          <div className="space-y-2.5 flex-1">
            {filteredTruthItems.map((item) => (
              <div
                key={item.id}
                className="rounded-[14px] border border-border/80 bg-background/60 p-3.5 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <TruthCategoryIcon category={item.category} />
                    <span className="text-sm font-medium text-foreground truncate">{item.title}</span>
                  </div>
                  <span className="text-[11px] font-mono text-muted-foreground shrink-0">{item.sizeLabel}</span>
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed line-clamp-2">{item.summary}</p>
                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <span className="font-mono text-[11px] text-muted-foreground/80 truncate">{item.filePath}</span>
                  {!item.isSample && activeBook && nav.toTruth && (
                    <button
                      type="button"
                      onClick={() => nav.toTruth?.(activeBook.id)}
                      className="text-xs font-medium text-foreground hover:underline shrink-0"
                    >
                      {tr("检视 / 编辑", "Inspect / Edit")}
                    </button>
                  )}
                </div>
              </div>
            ))}
            {filteredTruthItems.length === 0 && (
              <div className="rounded-[14px] border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
                {tr("该分类下暂无真相文件。", "No truth files in this category yet.")}
              </div>
            )}
          </div>
        </section>

        {/* First-class #3: Audit Findings */}
        <section aria-labelledby="arc-audit-heading" className="arc-surface-card rounded-[20px] p-5 lg:col-span-5 flex flex-col gap-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldAlert size={17} className="text-foreground shrink-0" />
              <div>
                <h2 id="arc-audit-heading" className="font-sans text-base font-semibold text-foreground tracking-normal">
                  {tr("审计结果", "Audit Findings")}
                </h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {tr("Agent 连续性与设定核验", "Agent continuity & canon checks")}
                </p>
              </div>
            </div>
            <span className="inline-flex items-center rounded-full border border-border bg-secondary/70 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground">
              {usingSampleAudit
                ? tr("示例数据 · 待接入核心审计接口", "Sample · Audit API Pending")
                : tr(`实时观察 (${realAuditItems.length})`, `Live (${realAuditItems.length})`)}
            </span>
          </div>

          <div className="space-y-2.5 flex-1">
            {auditItems.map((item) => {
              const badge = severityBadge(item.severity);
              return (
                <div
                  key={item.id}
                  className="rounded-[14px] border border-border/80 bg-background/60 p-3.5 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10.5px] font-medium ${badge.className}`}>
                      {badge.label}
                    </span>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      CH.{String(item.chapterNumber).padStart(2, "0")} · {tr(item.categoryZh, item.categoryEn)}
                    </span>
                  </div>
                  <div className="text-sm font-medium text-foreground">{item.title}</div>
                  <p className="text-xs text-muted-foreground leading-relaxed">{item.detail}</p>
                  <div className="font-mono text-[11px] text-muted-foreground/80 truncate pt-0.5">
                    {tr("依据：", "Truth ref: ")} {item.sourceTruthFile}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      {/* First-class #4: Author Confirmation Proposals (确认 / 拒绝 / 撤销) */}
      <section aria-labelledby="arc-proposals-heading" className="arc-surface-card rounded-[20px] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <CheckCircle2 size={18} className="text-foreground shrink-0" />
            <div>
              <h2 id="arc-proposals-heading" className="font-sans text-base font-semibold text-foreground tracking-normal">
                {tr("确认提案", "Author Proposals")}
                <span className="ml-2 inline-flex items-center rounded-full bg-secondary px-2 py-0.5 text-xs font-mono text-foreground">
                  {pendingProposalCount} {tr("待决策", "pending")}
                </span>
              </h2>
              <p className="text-xs text-muted-foreground mt-0.5">
                {tr("所有真相变更与章节修订须经作者确认后才可落盘", "Truth updates and chapter revisions commit only after author decision")}
              </p>
            </div>
          </div>
          <span className="inline-flex items-center rounded-full border border-amber-500/35 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-medium text-amber-800 dark:text-amber-300">
            {tr("示例交互预览 · 待接入核心提案确认接口", "Interactive Preview · Proposal API Pending")}
          </span>
        </div>

        <div className="grid gap-3 lg:grid-cols-3">
          {proposals.map((prop) => {
            const decision = proposalDecisions[prop.id] ?? "pending";
            return (
              <div
                key={prop.id}
                className="rounded-[16px] border border-border bg-background/60 p-4 flex flex-col justify-between gap-3"
              >
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center rounded-full border border-border bg-card px-2.5 py-0.5 text-[11px] font-medium text-foreground">
                      {tr(prop.targetTypeZh, prop.targetTypeEn)}
                    </span>
                    <span className="font-mono text-[11px] text-muted-foreground">{prop.chapterRef}</span>
                  </div>

                  <div>
                    <h3 className="font-sans text-sm font-semibold text-foreground">{prop.title}</h3>
                    <p className="text-xs text-muted-foreground mt-1 leading-relaxed">{prop.reason}</p>
                  </div>

                  <div className="space-y-1.5 rounded-[12px] border border-border/70 bg-card p-2.5 text-xs font-mono">
                    <div className="text-muted-foreground line-through decoration-destructive/50">
                      - {prop.beforeSnippet}
                    </div>
                    <div className="text-foreground">
                      + {prop.afterSnippet}
                    </div>
                  </div>
                </div>

                <div className="pt-2 border-t border-border/60 flex items-center justify-between gap-2">
                  <span className="font-mono text-[11px] text-muted-foreground truncate">{prop.targetFile}</span>
                  {decision === "pending" ? (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setDecision(prop.id, "rejected")}
                        className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-2.5 py-1 text-xs font-medium text-muted-foreground hover:text-destructive hover:border-destructive/40 transition-colors"
                      >
                        <X size={13} />
                        <span>{tr("拒绝", "Reject")}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setDecision(prop.id, "approved")}
                        className="inline-flex items-center gap-1 rounded-full bg-foreground text-background px-3 py-1 text-xs font-medium hover:opacity-90 transition-opacity"
                      >
                        <Check size={13} />
                        <span>{tr("确认", "Approve")}</span>
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                          decision === "approved"
                            ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                            : "bg-destructive/15 text-destructive"
                        }`}
                      >
                        {decision === "approved" ? tr("已确认", "Approved") : tr("已拒绝", "Rejected")}
                      </span>
                      <button
                        type="button"
                        onClick={() => setDecision(prop.id, "pending")}
                        className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-2.5 py-1 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
                      >
                        <RotateCcw size={12} />
                        <span>{tr("撤销", "Undo")}</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Bookshelf Management (Real Books from Backend) */}
      {books.length > 0 && (
        <section aria-labelledby="arc-books-heading" className="space-y-3 pt-2">
          <div className="flex items-center justify-between">
            <h2 id="arc-books-heading" className="font-sans text-base font-semibold text-foreground tracking-normal">
              {t("dash.title")} ({books.length})
            </h2>
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            {books.map((book) => {
              const isWriting = writingBooks.has(book.id);
              return (
                <div
                  key={book.id}
                  className={`arc-surface-card relative rounded-[18px] p-5 ${menuOpenBookId === book.id ? "z-40" : ""}`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-2">
                      <button
                        type="button"
                        onClick={() => nav.toBook(book.id)}
                        className="font-serif text-xl font-medium text-foreground hover:text-primary transition-colors text-left truncate block"
                      >
                        {book.title}
                      </button>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                        <span className="rounded-full bg-secondary px-2 py-0.5 uppercase tracking-wider font-medium">
                          {book.genre}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Clock size={12} />
                          {book.chaptersWritten} {t("dash.chapters")}
                        </span>
                        <span>{book.status}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => nav.toAnalytics(book.id)}
                        aria-label={t("dash.stats")}
                        title={t("dash.stats")}
                        className="p-2 rounded-full border border-border bg-background text-muted-foreground hover:text-foreground transition-colors"
                      >
                        <BarChart2 size={15} />
                      </button>
                      <BookMenu
                        bookId={book.id}
                        bookTitle={book.title}
                        nav={nav}
                        t={t}
                        onDelete={() => refetch()}
                        onOpenChange={(isOpen) => setMenuOpenBookId(isOpen ? book.id : null)}
                      />
                    </div>
                  </div>
                  {isWriting && (
                    <div className="mt-3 text-xs font-medium text-primary flex items-center gap-1.5">
                      <Flame size={13} className="animate-pulse" />
                      <span>{t("dash.writing")}</span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Other Works */}
      {otherWorks.length > 0 && (
        <section className="space-y-3">
          <h2 className="font-sans text-base font-semibold text-foreground tracking-normal">
            {tr("其他创作", "Other Creative Works")}
          </h2>
          <div className="grid gap-3 sm:grid-cols-2">
            {otherWorks.map((work) => (
              <button
                key={work.id}
                type="button"
                onClick={() => nav.toWork(work.id)}
                className="arc-surface-card rounded-[16px] p-4 text-left"
              >
                <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-primary">
                  {work.profileId}
                </div>
                <div className="mt-1.5 truncate text-base font-semibold text-foreground">{work.title}</div>
                <div className="mt-2 text-xs text-muted-foreground">
                  {work.artifactCount} artifacts · {work.status}
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Real-time Writing Progress Panel (SSE) */}
      {writingBooks.size > 0 && logEvents.length > 0 && (
        <section className="arc-surface-card rounded-[20px] p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <Flame size={16} className="text-primary animate-pulse" />
              <h3 className="font-sans text-sm font-semibold text-foreground">
                {tr("实时写作流", "Live Generation Stream")}
              </h3>
            </div>
            {progressEvent && (
              <div className="flex items-center gap-3 text-xs font-mono text-muted-foreground">
                <span>{Math.round(((progressEvent.data as { elapsedMs?: number })?.elapsedMs ?? 0) / 1000)}s</span>
                <span>{((progressEvent.data as { totalChars?: number })?.totalChars ?? 0).toLocaleString()} chars</span>
              </div>
            )}
          </div>
          <div className="space-y-1.5 font-mono text-xs bg-secondary/50 p-4 rounded-[12px] border border-border max-h-[180px] overflow-y-auto">
            {logEvents.map((msg, i) => {
              const d = msg.data as { tag?: string; message?: string };
              return (
                <div key={i} className="flex gap-2.5 leading-relaxed">
                  <span className="text-primary font-semibold shrink-0">[{d.tag}]</span>
                  <span className="text-muted-foreground">{d.message}</span>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Upstream Attribution Footer */}
      <footer className="pt-4 border-t border-border/50 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <div className="flex items-center gap-2">
          <Scale size={13} />
          <span>
            {tr(
              "Arc Studio · 基于 InkOS（AGPL-3.0-only）二次开发，保留上游署名与开源许可",
              "Arc Studio · Derived from InkOS (AGPL-3.0-only) with upstream attribution preserved",
            )}
          </span>
        </div>
        {onOpenAbout && (
          <button
            type="button"
            onClick={onOpenAbout}
            className="text-foreground/80 hover:text-foreground underline underline-offset-4 transition-colors"
          >
            {tr("关于与许可声明", "About & License")}
          </button>
        )}
      </footer>
    </div>
  );
}
