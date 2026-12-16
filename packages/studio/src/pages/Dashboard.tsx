import { fetchJson, useApi, postApi } from "../hooks/use-api";
import { useCallback, useEffect, useMemo, useState, useRef } from "react";
import { useServiceStore } from "../store/service";
import { useNewSSEMessages, type SSEMessage } from "../hooks/use-sse";
import type { Theme } from "../hooks/use-theme";
import type { TFunction } from "../hooks/use-i18n";
import { deriveActiveBookIds, shouldRefetchBookCollections } from "../hooks/use-book-activity";
import { tr } from "../lib/app-language";
import { ConfirmDialog } from "../components/ConfirmDialog";
import {
  approveArcProposal,
  fetchArcModelStatus,
  fetchArcWorkbenchBundle,
  formatArcErrorForAuthor,
  rejectArcProposal,
  resolveModelBannerState,
  resumeArcChapter,
  undoArcProposal,
  writeNextArcChapter,
  type ArcModelStatus,
  type ArcWorkbenchBundle,
  type AuthorFacingArcError,
  type CoreProposalStatus,
} from "../lib/arc-api";
import {
  deriveArcPollIntervalMs,
  mergeArcBundleRefresh,
} from "../lib/arc-polling";
import {
  subscribeArcEvents,
  type ArcSSEStatus,
} from "../lib/arc-sse";
import {
  PIPELINE_STAGES,
  classifyTruthFile,
  deriveAuditEmptyState,
  extractRealAuditItems,
  mapArcAuditsToItems,
  mapArcPipelineToItems,
  mapArcProposalsToItems,
  mapArcTruthToItems,
  mapChaptersToPipeline,
  resolveDisplayedChapterCount,
  type AuditSeverity,
  type PipelineStage,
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
  AlertTriangle,
  MoreVertical,
  Flame,
  Trash2,
  Settings,
  Download,
  FileText,
  Users,
  Bookmark,
  History,
  Lock,
  ShieldAlert,
  Check,
  X,
  RotateCcw,
  ArrowRight,
  Layers,
  Sparkles,
  Scale,
  RefreshCw,
  Loader2,
  Play,
  ShieldCheck,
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
  { id: "secret", labelZh: "秘密", labelEn: "Secrets" },
  { id: "hook", labelZh: "伏笔", labelEn: "Hooks" },
  { id: "timeline", labelZh: "时间线", labelEn: "Timeline" },
];

function TruthCategoryIcon({ category }: { readonly category: TruthCategory }) {
  switch (category) {
    case "character":
      return <Users size={14} className="shrink-0 text-muted-foreground" />;
    case "setting":
      return <FileText size={14} className="shrink-0 text-muted-foreground" />;
    case "secret":
      return <Lock size={14} className="shrink-0 text-muted-foreground" />;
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
        label: tr("阻断 · 高", "Blocker"),
        className: "border-destructive/30 bg-destructive/10 text-destructive",
      };
    case "medium":
      return {
        label: tr("重要 · 中", "Major"),
        className: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
      };
    case "low":
      return {
        label: tr("提示 · 低", "Minor"),
        className: "border-border bg-secondary text-muted-foreground",
      };
  }
}

function stageLabel(stage: PipelineStage): string {
  const found = PIPELINE_STAGES.find((s) => s.id === stage);
  return found ? tr(found.labelZh, found.labelEn) : stage;
}

function proposalStatusBadge(status: CoreProposalStatus): { label: string; className: string } {
  switch (status) {
    case "awaiting_author":
      return {
        label: tr("待作者决策", "Awaiting Author"),
        className: "border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300",
      };
    case "confirmed":
      return {
        label: tr("已确认待落盘", "Confirmed"),
        className: "border-primary/35 bg-primary/10 text-primary",
      };
    case "committed":
      return {
        label: tr("已落盘", "Committed"),
        className: "border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
      };
    case "rejected":
      return {
        label: tr("已拒绝", "Rejected"),
        className: "border-destructive/30 bg-destructive/10 text-destructive",
      };
    case "reverted":
      return {
        label: tr("已撤销", "Reverted"),
        className: "border-border bg-secondary text-muted-foreground",
      };
    case "audited":
      return {
        label: tr("已审计", "Audited"),
        className: "border-border bg-secondary text-foreground",
      };
    case "draft":
      return {
        label: tr("草稿中", "Draft"),
        className: "border-border bg-secondary text-muted-foreground",
      };
  }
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

  // Arc API state
  const [arcBundle, setArcBundle] = useState<ArcWorkbenchBundle | null>(null);
  const [arcLoading, setArcLoading] = useState(false);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<AuthorFacingArcError | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [overrideConfirm, setOverrideConfirm] = useState<{
    readonly proposalId: string;
    readonly codes: ReadonlyArray<string>;
  } | null>(null);
  const [isDocumentVisible, setIsDocumentVisible] = useState<boolean>(() =>
    typeof document === "undefined" ? true : document.visibilityState !== "hidden",
  );
  const [arcSseStatus, setArcSseStatus] = useState<ArcSSEStatus>("disconnected");
  const [arcModelStatus, setArcModelStatus] = useState<ArcModelStatus | null>(null);
  const errorBannerRef = useRef<HTMLDivElement>(null);
  const arcRequestSeqRef = useRef(0);
  const prevVisibleRef = useRef(isDocumentVisible);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const onVisibilityChange = () => {
      setIsDocumentVisible(document.visibilityState !== "hidden");
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, []);

  useEffect(() => {
    if (actionError) {
      errorBannerRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [actionError]);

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

  // Pull Arc contract endpoints for the active book (flicker-free & race-safe)
  const refreshArcBundle = useCallback(
    async (bookId: string | null, options?: { readonly silent?: boolean; readonly reset?: boolean }) => {
      const seq = ++arcRequestSeqRef.current;
      if (!bookId) {
        setArcBundle(null);
        setArcLoading(false);
        return;
      }
      if (options?.reset) {
        setArcBundle(null);
      }
      if (!options?.silent) {
        setArcLoading(true);
      }
      const next = await fetchArcWorkbenchBundle(bookId);
      if (seq !== arcRequestSeqRef.current) return;
      setArcBundle((prev) => (options?.reset ? next : mergeArcBundleRefresh(prev, next)));
      if (!options?.silent) {
        setArcLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    setActionError(null);
    setActionNotice(null);
    setOverrideConfirm(null);
    void refreshArcBundle(activeBookId, { reset: true });
  }, [activeBookId, refreshArcBundle]);

  // Subscribe to Arc SSE status-change stream; automatically falls back to polling on disconnect
  useEffect(() => {
    if (!activeBookId || !isDocumentVisible) {
      setArcSseStatus("disconnected");
      return;
    }
    return subscribeArcEvents({
      activeBookId,
      onStatusChange: setArcSseStatus,
      onEvent: () => {
        void refreshArcBundle(activeBookId, { silent: true });
      },
    });
  }, [activeBookId, isDocumentVisible, refreshArcBundle]);

  const pollIntervalMs = useMemo(
    () =>
      deriveArcPollIntervalMs({
        hasActiveBook: Boolean(activeBookId),
        isDocumentVisible,
        bundle: arcBundle,
        sseConnected: arcSseStatus === "connected",
      }),
    [activeBookId, isDocumentVisible, arcBundle, arcSseStatus],
  );

  useEffect(() => {
    if (!activeBookId || pollIntervalMs === null) return;
    const timer = window.setInterval(() => {
      void refreshArcBundle(activeBookId, { silent: true });
    }, pollIntervalMs);
    return () => window.clearInterval(timer);
  }, [activeBookId, pollIntervalMs, refreshArcBundle]);

  // Immediately refresh once when returning to a visible tab with active work
  useEffect(() => {
    const wasHidden = !prevVisibleRef.current;
    prevVisibleRef.current = isDocumentVisible;
    if (wasHidden && isDocumentVisible && activeBookId && pollIntervalMs !== null) {
      void refreshArcBundle(activeBookId, { silent: true });
    }
  }, [isDocumentVisible, activeBookId, pollIntervalMs, refreshArcBundle]);

  // Existing InkOS endpoints as real-file fallback when Arc API is not yet mounted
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
    void fetchArcModelStatus().then(setArcModelStatus);
  }, [fetchServices]);
  const hasServices = serviceStoreServices.some((s) => s.connected);
  const modelBanner = useMemo(
    () => resolveModelBannerState({ hasServices, arcModelStatus }),
    [hasServices, arcModelStatus],
  );

  const logEvents = sse.messages.filter((m) => m.event === "log").slice(-8);
  const progressEvent = sse.messages.filter((m) => m.event === "llm:progress").slice(-1)[0];

  useNewSSEMessages(sse.messages, (recent) => {
    const hasArcEvent =
      recent.event === "arc:job:updated" ||
      recent.event === "arc:proposal:updated" ||
      recent.event === "arc:truth:updated";
    if (shouldRefetchBookCollections(recent) || hasArcEvent) {
      refetch();
      worksQuery.refetch();
      if (activeBookId) {
        bookDetailQuery.refetch();
        truthQuery.refetch();
        void refreshArcBundle(activeBookId, { silent: true });
      }
    }
  });

  const isArcLive = arcBundle?.mode === "live";

  // 1. Truth Files (Arc structured truth first → legacy InkOS truth files → explicit empty state)
  const allTruthItems = useMemo(() => {
    if (arcBundle?.truth?.truth) {
      return mapArcTruthToItems(arcBundle.truth.truth);
    }
    const raw = truthQuery.data?.files ?? [];
    return raw
      .map(classifyTruthFile)
      .filter((item): item is NonNullable<typeof item> => item !== null);
  }, [arcBundle, truthQuery.data]);

  const filteredTruthItems = useMemo(
    () => (truthFilter === "all" ? allTruthItems : allTruthItems.filter((item) => item.category === truthFilter)),
    [allTruthItems, truthFilter],
  );

  // 2. Chapter Pipeline (Arc pipeline first → legacy chapters derived → explicit empty state)
  const pipelineItems = useMemo(() => {
    if (arcBundle?.pipeline) {
      return mapArcPipelineToItems(arcBundle.pipeline.chapters);
    }
    return mapChaptersToPipeline(bookDetailQuery.data?.chapters ?? [], isWritingActiveBook);
  }, [arcBundle, bookDetailQuery.data, isWritingActiveBook]);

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

  // 3. Audit Findings (Arc audits first → legacy observations → explicit empty state)
  const auditItems = useMemo(() => {
    if (arcBundle?.audits) {
      return mapArcAuditsToItems(arcBundle.audits.reports);
    }
    return extractRealAuditItems(bookDetailQuery.data?.chapters ?? []);
  }, [arcBundle, bookDetailQuery.data]);

  const auditEmptyState = useMemo(
    () =>
      deriveAuditEmptyState({
        isArcLive,
        reports: arcBundle?.audits?.reports,
        pipelineChapters: arcBundle?.pipeline?.chapters,
      }),
    [isArcLive, arcBundle],
  );

  // 4. Author Confirmation Proposals (Arc proposals only → explicit empty state)
  const proposals = useMemo(() => {
    if (arcBundle?.proposals) {
      return mapArcProposalsToItems(arcBundle.proposals.proposals);
    }
    return [];
  }, [arcBundle]);

  const pendingProposalCount = proposals.filter((p) => p.status === "awaiting_author").length;

  // ── Real Author Proposal Actions (approve / reject / undo / resume) ──

  const handleApprove = async (proposalId: string, overrideIssueCodes?: ReadonlyArray<string>) => {
    if (!activeBookId) return;
    setActionError(null);
    setActionNotice(null);
    setActionBusyId(proposalId);
    try {
      const res = await approveArcProposal(activeBookId, proposalId, {
        autoCommit: true,
        ...(overrideIssueCodes && overrideIssueCodes.length > 0 ? { overrideIssueCodes } : {}),
      });
      setOverrideConfirm(null);
      setActionNotice(
        tr(
          `提案 ${res.proposal.id} 已确认${res.proposal.status === "committed" ? `并落盘（r${res.truthRevision ?? ""}）` : ""}。`,
          `Proposal ${res.proposal.id} approved${res.proposal.status === "committed" ? ` and committed (r${res.truthRevision ?? ""})` : ""}.`,
        ),
      );
      await refreshArcBundle(activeBookId, { silent: true });
    } catch (e) {
      const formatted = formatArcErrorForAuthor(e);
      setActionError(formatted);
      if (formatted.code === "ARC_UNRESOLVED_CONFLICTS" && formatted.blockingCodes?.length) {
        setOverrideConfirm({ proposalId, codes: formatted.blockingCodes });
      }
    } finally {
      setActionBusyId(null);
    }
  };

  const handleReject = async (proposalId: string) => {
    if (!activeBookId) return;
    setActionError(null);
    setActionNotice(null);
    setActionBusyId(proposalId);
    try {
      await rejectArcProposal(activeBookId, proposalId, {});
      setOverrideConfirm(null);
      setActionNotice(tr(`提案 ${proposalId} 已拒绝。`, `Proposal ${proposalId} rejected.`));
      await refreshArcBundle(activeBookId, { silent: true });
    } catch (e) {
      setActionError(formatArcErrorForAuthor(e));
    } finally {
      setActionBusyId(null);
    }
  };

  const handleUndo = async (proposalId: string) => {
    if (!activeBookId) return;
    setActionError(null);
    setActionNotice(null);
    setActionBusyId(proposalId);
    try {
      const res = await undoArcProposal(activeBookId, proposalId);
      setActionNotice(
        tr(
          `提案 ${res.proposal.id} 已撤销回滚至真相版本 r${res.truthRevision ?? ""}。`,
          `Proposal ${res.proposal.id} reverted to truth revision r${res.truthRevision ?? ""}.`,
        ),
      );
      await refreshArcBundle(activeBookId, { silent: true });
    } catch (e) {
      // Never swallow errors like 409 ARC_HUMAN_EDITED or ARC_REVERT_NOT_LATEST
      setActionError(formatArcErrorForAuthor(e));
    } finally {
      setActionBusyId(null);
    }
  };

  const handleResumeHalted = async (chapter: number, currentTokens?: number) => {
    if (!activeBookId) return;
    setActionError(null);
    setActionNotice(null);
    const key = `resume:${chapter}`;
    setActionBusyId(key);
    try {
      const nextCap = Math.max(80_000, Math.ceil(((currentTokens ?? 50_000) * 1.6) / 10_000) * 10_000);
      await resumeArcChapter(activeBookId, chapter, {
        resumeHalted: true,
        budget: { maxTokens: nextCap },
      });
      setActionNotice(
        tr(
          `第 ${chapter} 章已提高预算上限至 ${nextCap.toLocaleString()} tokens 并续跑。`,
          `Chapter ${chapter} resumed with budget cap ${nextCap.toLocaleString()} tokens.`,
        ),
      );
      await refreshArcBundle(activeBookId, { silent: true });
    } catch (e) {
      setActionError(formatArcErrorForAuthor(e));
    } finally {
      setActionBusyId(null);
    }
  };

  const handleArcWriteNext = async () => {
    if (!activeBookId) return;
    setActionError(null);
    setActionNotice(null);
    const key = `arc-write:${activeBookId}`;
    setActionBusyId(key);
    try {
      const res = await writeNextArcChapter(activeBookId);
      const chNum = res.job?.chapter ?? res.chapter;
      if (res.proposal?.status === "awaiting_author" || res.job?.status === "awaiting_author") {
        setActionNotice(
          tr(
            `${chNum ? `第 ${chNum} 章` : "新章节"}提案已生成（未落盘），请在下方「确认提案」区审阅并确认或拒绝。`,
            `${chNum ? `Chapter ${chNum}` : "New chapter"} proposal is ready (not committed yet). Review and approve or reject below.`,
          ),
        );
      } else if (res.job?.status === "halted" || res.status === "halted") {
        setActionNotice(
          tr(
            `${chNum ? `第 ${chNum} 章` : "新章节"}已暂停（预算熔断），请在管线区提高预算后继续。`,
            `${chNum ? `Chapter ${chNum}` : "New chapter"} halted by budget cap. Raise budget in the pipeline panel to resume.`,
          ),
        );
      } else {
        setActionNotice(
          tr(
            `${chNum ? `第 ${chNum} 章` : "新章节"}已进入 Arc 提案管线，工作台将自动同步进度。`,
            `${chNum ? `Chapter ${chNum}` : "New chapter"} started in the Arc proposal pipeline; progress will auto-sync.`,
          ),
        );
      }
      await refreshArcBundle(activeBookId, { silent: true });
    } catch (e) {
      setActionError(formatArcErrorForAuthor(e));
    } finally {
      setActionBusyId(null);
    }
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

  const dataSourceBadge = !activeBook
    ? {
        label: tr("空状态 · 尚无书籍", "Empty · No Books Yet"),
        className: "border-border bg-secondary text-muted-foreground",
      }
    : arcLoading && !arcBundle
      ? {
          label: tr("同步 Arc 数据中…", "Syncing Arc Data…"),
          className: "border-border bg-secondary text-muted-foreground",
        }
      : isArcLive
        ? {
            label: tr(
              `Arc 真数据 · r${arcBundle.truth?.truth.revision ?? arcBundle.pipeline?.truthRevision ?? 0}`,
              `Arc Live · r${arcBundle.truth?.truth.revision ?? arcBundle.pipeline?.truthRevision ?? 0}`,
            ),
            className: "border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
          }
        : arcBundle?.mode === "uninitialized"
          ? {
              label: tr("未初始化 Arc 真相", "Arc Truth Not Initialized"),
              className: "border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300",
            }
          : arcBundle?.mode === "backend_unavailable"
            ? {
                label: tr("Arc 后端接口待接入（404）", "Arc Backend Pending (404)"),
                className: "border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300",
              }
            : {
                label: tr("Arc 接口异常", "Arc API Error"),
                className: "border-destructive/30 bg-destructive/10 text-destructive",
              };

  return (
    <div className="space-y-6">
      {/* Model config / subscription backend status banner */}
      {modelBanner.kind === "subscription_ready" && (
        <div
          data-testid="arc-subscription-model-banner"
          className="arc-surface-card rounded-[18px] px-4 py-3 flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 size={15} />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-sm font-medium text-foreground">
                <span>{tr("套餐模型已就绪", "Subscription Model Ready")}</span>
                <span className="font-mono text-[11px] rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-emerald-700 dark:text-emerald-300">
                  {modelBanner.backend}
                  {modelBanner.model ? ` · ${modelBanner.model}` : ""}
                  {modelBanner.effort ? ` (${modelBanner.effort})` : ""}
                </span>
              </div>
              <div className="text-xs text-muted-foreground">
                {modelBanner.version
                  ? tr(`已检测到本地 CLI（${modelBanner.version}），可直接运行 Arc 写章与续跑。`, `Local CLI detected (${modelBanner.version}); ready for Arc chapter runs.`)
                  : tr("已检测到本地套餐 CLI，可直接运行 Arc 写章与续跑。", "Local subscription CLI is reachable and ready for Arc runs.")}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={nav.toServices}
            className="rounded-full border border-border bg-card text-muted-foreground hover:text-foreground px-3.5 py-1.5 text-xs font-medium transition-colors shrink-0"
          >
            {tr("模型配置", "Model Config")}
          </button>
        </div>
      )}
      {modelBanner.kind === "unconfigured" && (
        <div
          data-testid="arc-unconfigured-model-banner"
          className="arc-surface-card rounded-[18px] px-4 py-3.5 flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-secondary text-foreground">
              <Sparkles size={15} />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-medium text-foreground">
                {tr("尚未配置 AI 模型服务", "No AI model provider configured yet")}
              </div>
              <div className="text-xs text-muted-foreground">
                {modelBanner.note ??
                  tr("配置好至少一个模型服务商后即可驱动草稿与连续性审计。", "Configure at least one provider to run drafting and continuity audits.")}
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

      {/* Explicit Author-Facing Error Alert (e.g. 409 ARC_HUMAN_EDITED, 422 ARC_UNRESOLVED_CONFLICTS) */}
      {(actionError || arcBundle?.error) && (
        <div
          ref={errorBannerRef}
          role="alert"
          data-testid="arc-error-banner"
          className="scroll-mt-20 rounded-[18px] border border-destructive/40 bg-destructive/10 px-4 py-3.5 flex items-start justify-between gap-3"
        >
          <div className="flex items-start gap-3 min-w-0">
            <AlertTriangle size={18} className="text-destructive shrink-0 mt-0.5" />
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-destructive">
                  {(actionError ?? arcBundle?.error)!.title}
                </span>
                <span className="font-mono text-[11px] rounded-full border border-destructive/30 bg-background/70 px-2 py-0.5 text-destructive">
                  {(actionError ?? arcBundle?.error)!.code}
                </span>
              </div>
              <p className="text-xs text-foreground/85 leading-relaxed">
                {(actionError ?? arcBundle?.error)!.detail}
              </p>
              {(actionError ?? arcBundle?.error)!.action === "open_services" && (
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={nav.toServices}
                    className="inline-flex items-center gap-1.5 rounded-full bg-foreground text-background px-3 py-1 text-xs font-medium hover:opacity-90 transition-opacity"
                  >
                    <Settings size={12} />
                    <span>{tr("前往模型配置", "Open Model Config")}</span>
                  </button>
                </div>
              )}
            </div>
          </div>
          {actionError && (
            <button
              type="button"
              onClick={() => setActionError(null)}
              aria-label={tr("关闭错误提示", "Dismiss error")}
              className="p-1 rounded-full text-muted-foreground hover:text-foreground transition-colors shrink-0"
            >
              <X size={15} />
            </button>
          )}
        </div>
      )}

      {/* Action Success Notice */}
      {actionNotice && (
        <div
          role="status"
          data-testid="arc-notice-banner"
          className="rounded-[18px] border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 flex items-center justify-between gap-3 text-xs text-emerald-800 dark:text-emerald-200"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 size={15} className="shrink-0" />
            <span>{actionNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionNotice(null)}
            aria-label={tr("关闭提示", "Dismiss notice")}
            className="p-1 rounded-full hover:bg-emerald-500/15 transition-colors"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* Workbench Hero & Book Switcher */}
      <section className="flex flex-col gap-4 border-b border-border/60 pb-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-serif text-3xl sm:text-4xl font-medium tracking-tight text-foreground">
                {activeBook ? activeBook.title : tr("Arc 作者工作台", "Arc Author Workbench")}
              </h1>
              <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${dataSourceBadge.className}`}>
                {dataSourceBadge.label}
              </span>
              {activeBook && arcSseStatus === "connected" && (
                <span
                  data-testid="arc-sse-live-badge"
                  aria-live="polite"
                  className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                  <span>{tr("SSE 实时同步", "SSE Live Sync")}</span>
                </span>
              )}
              {pollIntervalMs !== null && (
                <span
                  data-testid="arc-auto-poll-badge"
                  aria-live="polite"
                  className="inline-flex items-center gap-1.5 rounded-full border border-border bg-secondary/70 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-amber-500 animate-pulse" />
                  <span>
                    {tr(
                      `断线回退 · ${pollIntervalMs / 1000}s 轮询`,
                      `Fallback · ${pollIntervalMs / 1000}s poll`,
                    )}
                  </span>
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
              <>
                <button
                  type="button"
                  onClick={() => void refreshArcBundle(activeBookId)}
                  aria-label={tr("刷新 Arc 数据", "Refresh Arc data")}
                  className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card text-foreground px-3 py-2 text-xs font-medium hover:bg-secondary transition-colors"
                >
                  <RefreshCw size={13} className={arcLoading ? "animate-spin" : ""} />
                  <span>{tr("刷新", "Refresh")}</span>
                </button>
                <button
                  type="button"
                  data-testid="arc-write-next-btn"
                  disabled={actionBusyId === `arc-write:${activeBook.id}`}
                  onClick={() => void handleArcWriteNext()}
                  title={tr(
                    "走 Arc 管线：大纲 → 草稿 → 审计 → 修订 → 待作者确认（确认前绝不落盘）",
                    "Arc pipeline: Outline → Draft → Audit → Revise → Await Author (never commits before approval)",
                  )}
                  className="inline-flex items-center gap-1.5 rounded-full bg-primary text-primary-foreground px-4 py-2 text-xs font-semibold hover:opacity-90 transition-opacity disabled:opacity-50"
                >
                  {actionBusyId === `arc-write:${activeBook.id}` ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <ShieldCheck size={14} />
                  )}
                  <span>
                    {actionBusyId === `arc-write:${activeBook.id}`
                      ? tr("Arc 起草中…", "Arc Drafting…")
                      : tr("用 Arc 写下一章（提案确认）", "Write Next with Arc (Proposal Gate)")}
                  </span>
                </button>
                <button
                  type="button"
                  data-testid="upstream-write-next-btn"
                  disabled={isWritingActiveBook}
                  onClick={async () => {
                    try {
                      await postApi(`/books/${activeBook.id}/write-next`);
                    } catch (e) {
                      setActionError(formatArcErrorForAuthor(e));
                    }
                  }}
                  title={tr(
                    "上游 InkOS 直接写章模式：生成后直接落盘，不经 Arc 提案确认关卡",
                    "Upstream InkOS direct write: persists immediately without the Arc proposal gate",
                  )}
                  className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card text-foreground px-3.5 py-2 text-xs font-medium hover:bg-secondary transition-colors disabled:opacity-50"
                >
                  <Zap size={13} />
                  <span>{isWritingActiveBook ? t("dash.writing") : tr("直接写下一章（上游）", "Direct Write (Upstream)")}</span>
                </button>
              </>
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

        {/* Book switcher strip when books exist */}
        {books.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-muted-foreground mr-1">{tr("当前书目：", "Active Book:")}</span>
            {books.map((book) => {
              const selected = book.id === activeBookId;
              const chCount = resolveDisplayedChapterCount({
                bookId: book.id,
                activeBookId,
                upstreamCount: book.chaptersWritten,
                arcPipelineChapters: arcBundle?.pipeline?.chapters,
              });
              return (
                <button
                  key={book.id}
                  type="button"
                  onClick={() => setSelectedBookId(book.id)}
                  aria-pressed={selected}
                  title={tr(chCount.detailLabelZh, chCount.detailLabelEn)}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors border ${
                    selected
                      ? "bg-foreground text-background border-foreground"
                      : "bg-card text-muted-foreground border-border hover:text-foreground"
                  }`}
                >
                  <BookOpen size={12} />
                  <span className="max-w-[180px] truncate">{book.title}</span>
                  <span className="opacity-75">({tr(chCount.badgeTextZh, chCount.badgeTextEn)})</span>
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
            {arcBundle?.pipeline
              ? tr(`实时管线 · ${pipelineItems.length} 章`, `Live Pipeline · ${pipelineItems.length} ch`)
              : pipelineItems.length > 0
                ? tr("基于已有章节推演（Arc 管线接口未挂载）", "Derived from Chapters (Arc Pipeline Pending)")
                : tr("暂无章节管线数据", "No Pipeline Data")}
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

        {/* Recent Chapters in Pipeline OR Explicit Empty State */}
        {pipelineItems.length > 0 ? (
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4 pt-1">
            {pipelineItems.slice(-4).map((ch) => {
              const isHalted = ch.jobStatus === "halted" || ch.budgetExceeded === true;
              const isResuming = actionBusyId === `resume:${ch.number}`;
              return (
                <div
                  key={ch.number}
                  className={`rounded-[14px] border p-3.5 space-y-2 ${
                    isHalted ? "border-destructive/40 bg-destructive/5" : "border-border/80 bg-background/60"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs text-muted-foreground">
                      CH.{String(ch.number).padStart(2, "0")}
                    </span>
                    <div className="flex items-center gap-1">
                      {isHalted && (
                        <span className="inline-flex items-center rounded-full border border-destructive/35 bg-destructive/15 px-2 py-0.5 text-[10px] font-semibold text-destructive">
                          {tr("预算熔断", "Halted")}
                        </span>
                      )}
                      <span className="inline-flex items-center rounded-full border border-border bg-card px-2 py-0.5 text-[11px] font-medium text-foreground">
                        {stageLabel(ch.stage)}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={!activeBook || !nav.toChapter}
                    onClick={() => {
                      if (activeBook && nav.toChapter) nav.toChapter(activeBook.id, ch.number);
                    }}
                    className="text-sm font-medium text-foreground hover:text-primary transition-colors truncate block text-left w-full"
                  >
                    {ch.title}
                  </button>
                  <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                    <span className="tabular-nums">{ch.wordCount.toLocaleString()} {t("book.words")}</span>
                    {ch.observationCount > 0 && (
                      <span className={ch.blockingCount > 0 ? "text-destructive font-medium" : "text-amber-700 dark:text-amber-300 font-medium"}>
                        {ch.observationCount} {tr("条审计", "findings")}
                      </span>
                    )}
                  </div>
                  {isHalted && (
                    <div className="pt-1.5 border-t border-destructive/20 space-y-1.5">
                      {ch.lastError && (
                        <p className="text-[11px] text-destructive/90 line-clamp-2">{ch.lastError.message}</p>
                      )}
                      <button
                        type="button"
                        disabled={isResuming}
                        onClick={() => void handleResumeHalted(ch.number, ch.totalTokens)}
                        className="inline-flex items-center gap-1 rounded-full bg-destructive text-destructive-foreground px-2.5 py-1 text-[11px] font-medium hover:opacity-90 disabled:opacity-50"
                      >
                        {isResuming ? <Loader2 size={11} className="animate-spin" /> : <Play size={11} />}
                        <span>{tr("提高预算并续跑", "Raise Budget & Resume")}</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="rounded-[14px] border border-dashed border-border p-6 text-center space-y-2">
            <p className="text-sm font-medium text-foreground">
              {activeBook
                ? tr("当前书目尚无章节管线记录", "No chapter pipeline runs for this book yet")
                : tr("尚未创建书籍，暂无章节管线状态", "No books yet — chapter pipeline is empty")}
            </p>
            <p className="text-xs text-muted-foreground">
              {activeBook
                ? tr("点击右上角「写下一章」或通过 CLI 运行 `inkos arc` 启动章节管线。", "Start a chapter run to populate the 6-stage pipeline.")
                : tr("先新建一本书籍，所有章节的大纲、草稿、审计、修订、确认与落盘将在此实时追踪。", "Create a book first to track every chapter across all 6 stages.")}
            </p>
          </div>
        )}
      </section>

      {/* Middle 2-column grid: Truth Files + Audit Findings */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* First-class #2: Truth Files */}
        <section aria-labelledby="arc-truth-heading" className="arc-surface-card rounded-[20px] p-5 lg:col-span-7 flex flex-col gap-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 id="arc-truth-heading" className="font-sans text-base font-semibold text-foreground tracking-normal">
                {tr("真相文件", "Truth Files")}
              </h2>
              <p className="text-xs text-muted-foreground mt-0.5">
                {tr("角色 · 设定 · 秘密 · 伏笔 · 时间线（唯一事实来源）", "Characters · Canon · Secrets · Hooks · Timeline")}
              </p>
            </div>
            <span className="inline-flex items-center rounded-full border border-border bg-secondary/70 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground">
              {arcBundle?.truth
                ? tr(`结构化真相 r${arcBundle.truth.truth.revision} (${allTruthItems.length})`, `Structured Truth r${arcBundle.truth.truth.revision} (${allTruthItems.length})`)
                : allTruthItems.length > 0
                  ? tr(`Markdown 真相文件 (${allTruthItems.length})`, `Markdown Truth Files (${allTruthItems.length})`)
                  : tr("暂无真相记录", "Empty")}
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

          {/* Truth File Cards OR Explicit Empty State */}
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
                  <span className="text-[11px] font-mono text-muted-foreground shrink-0">{item.metaLabel}</span>
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed line-clamp-2">{item.summary}</p>
                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <span className="font-mono text-[11px] text-muted-foreground/80 truncate">{item.filePath}</span>
                  {activeBook && nav.toTruth && !item.filePath.startsWith("arc/truth/") && (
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
              <div className="rounded-[14px] border border-dashed border-border p-6 text-center space-y-1.5">
                <div className="text-sm font-medium text-foreground">
                  {allTruthItems.length === 0
                    ? tr("当前尚无真相文件数据", "No truth records yet")
                    : tr("该分类下暂无真相条目", "No truth records in this category")}
                </div>
                <p className="text-xs text-muted-foreground">
                  {!activeBook
                    ? tr("创建书籍并初始化真相后，角色、设定、秘密、伏笔与时间线会展示在此处。", "Create a book and seed its truth to inspect facts here.")
                    : arcBundle?.mode === "uninitialized"
                      ? tr("该书尚未初始化 arc/truth/story_truth.json。", "This book has not initialized arc/truth/story_truth.json yet.")
                      : tr("切换其他分类查看已有真相条目。", "Switch category tabs to view existing truth entries.")}
                </p>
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
              {auditItems.length > 0
                ? arcBundle?.audits
                  ? tr(`实时审计 (${auditItems.length})`, `Live Audits (${auditItems.length})`)
                  : tr(`章节观察 (${auditItems.length})`, `Observations (${auditItems.length})`)
                : tr(auditEmptyState.badgeZh, auditEmptyState.badgeEn)}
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
                  <div className="text-sm font-medium text-foreground font-mono">{item.title}</div>
                  <p className="text-xs text-muted-foreground leading-relaxed">{item.detail}</p>
                  {item.quote && (
                    <blockquote className="rounded-lg border-l-2 border-border bg-card px-2.5 py-1.5 text-[11px] text-foreground/85">
                      {item.line !== undefined ? `L${item.line}: ` : ""}「{item.quote}」
                    </blockquote>
                  )}
                  <div className="font-mono text-[11px] text-muted-foreground/80 truncate pt-0.5">
                    {tr("依据：", "Truth ref: ")} {item.sourceTruthFile}
                  </div>
                </div>
              );
            })}
            {auditItems.length === 0 && (
              <div
                data-testid={`audit-empty-${auditEmptyState.kind}`}
                className="rounded-[14px] border border-dashed border-border p-6 text-center space-y-1.5"
              >
                <div className="text-sm font-medium text-foreground">
                  {tr(auditEmptyState.titleZh, auditEmptyState.titleEn)}
                </div>
                <p className="text-xs text-muted-foreground">
                  {tr(auditEmptyState.detailZh, auditEmptyState.detailEn)}
                </p>
              </div>
            )}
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
                {tr("所有真相变更与章节修订须经作者确认后才可落盘；落盘后若人工编辑章节将保护阻断撤销", "Truth & chapter changes commit only on author approval; manual edits protect against revert")}
              </p>
            </div>
          </div>
          <span className="inline-flex items-center rounded-full border border-border bg-secondary/70 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground">
            {arcBundle?.proposals
              ? tr(`共 ${proposals.length} 条提案`, `${proposals.length} proposals`)
              : tr("等待接入提案数据", "No Proposals Yet")}
          </span>
        </div>

        {proposals.length > 0 ? (
          <div className="grid gap-3 lg:grid-cols-3">
            {proposals.map((prop) => {
              const badge = proposalStatusBadge(prop.status);
              const isBusy = actionBusyId === prop.id;
              const showingOverride = overrideConfirm?.proposalId === prop.id;
              const revertBlockedReason =
                prop.status === "committed" && !prop.revertEligibility.canRevert
                  ? prop.revertEligibility.reason === "human_edited"
                    ? tr("章节已人工编辑，保护阻断撤销", "Edited manually — revert protected")
                    : prop.revertEligibility.reason === "not_latest"
                      ? tr("非最新落盘，请先撤销后续章节", "Not latest commit")
                      : tr("当前不可撤销", "Cannot revert")
                  : null;

              return (
                <div
                  key={prop.id}
                  data-testid={`proposal-card-${prop.id}`}
                  className="rounded-[16px] border border-border bg-background/60 p-4 flex flex-col justify-between gap-3"
                >
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${badge.className}`}>
                        {badge.label}
                      </span>
                      <span className="font-mono text-[11px] text-muted-foreground">{prop.chapterRef}</span>
                    </div>

                    <div>
                      <h3 className="font-sans text-sm font-semibold text-foreground">{prop.title}</h3>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                        <span>r{prop.baseRevision}</span>
                        {prop.wordCount !== undefined && <span>{prop.wordCount.toLocaleString()} {t("book.words")}</span>}
                        {prop.isStale && (
                          <span className="text-destructive font-medium">{tr("版本已过期", "Stale")}</span>
                        )}
                        {prop.blockingCodes.length > 0 && (
                          <span className="text-destructive font-medium">
                            {prop.blockingCodes.length} {tr("项阻断冲突", "blocking")}
                          </span>
                        )}
                      </div>
                    </div>

                    {prop.diffItems.length > 0 && (
                      <div className="space-y-1.5 rounded-[12px] border border-border/70 bg-card p-2.5 text-xs font-mono">
                        {prop.diffItems.slice(0, 3).map((d, idx) => (
                          <div key={`${d.op}-${idx}`} className="space-y-0.5">
                            <div className="text-[10.5px] text-muted-foreground">{d.op} · {d.targetId || d.targetKind}</div>
                            <div className="text-muted-foreground line-through decoration-destructive/50 truncate">- {d.before}</div>
                            <div className="text-foreground truncate">+ {d.after}</div>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Blocking issue override confirmation prompt */}
                    {showingOverride && (
                      <div className="rounded-[12px] border border-amber-500/40 bg-amber-500/10 p-3 space-y-2 text-xs">
                        <div className="font-semibold text-amber-900 dark:text-amber-200">
                          {tr("确认豁免以下阻断审计冲突？", "Override blocking audit conflicts?")}
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {overrideConfirm.codes.map((code) => (
                            <span key={code} className="font-mono rounded-full bg-background/80 border border-amber-500/30 px-2 py-0.5 text-[11px]">
                              {code}
                            </span>
                          ))}
                        </div>
                        <div className="flex items-center gap-2 pt-1">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleApprove(prop.id, overrideConfirm.codes)}
                            className="rounded-full bg-foreground text-background px-3 py-1 text-[11px] font-medium hover:opacity-90 disabled:opacity-50"
                          >
                            {tr("豁免并确认落盘", "Override & Commit")}
                          </button>
                          <button
                            type="button"
                            onClick={() => setOverrideConfirm(null)}
                            className="rounded-full border border-border bg-card px-2.5 py-1 text-[11px] text-muted-foreground hover:text-foreground"
                          >
                            {tr("取消", "Cancel")}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="pt-2 border-t border-border/60 flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-[11px] text-muted-foreground truncate">{prop.targetFile}</span>

                    {prop.status === "awaiting_author" && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleReject(prop.id)}
                          className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-2.5 py-1 text-xs font-medium text-muted-foreground hover:text-destructive hover:border-destructive/40 transition-colors disabled:opacity-50"
                        >
                          <X size={13} />
                          <span>{tr("拒绝", "Reject")}</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            if (prop.blockingCodes.length > 0 && !showingOverride) {
                              setOverrideConfirm({ proposalId: prop.id, codes: prop.blockingCodes });
                            } else {
                              void handleApprove(prop.id);
                            }
                          }}
                          className="inline-flex items-center gap-1 rounded-full bg-foreground text-background px-3 py-1 text-xs font-medium hover:opacity-90 transition-opacity disabled:opacity-50"
                        >
                          {isBusy ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
                          <span>{tr("确认", "Approve")}</span>
                        </button>
                      </div>
                    )}

                    {prop.status === "committed" && (
                      <div className="flex items-center gap-2 shrink-0">
                        {revertBlockedReason && (
                          <span className="text-[11px] text-amber-700 dark:text-amber-300">{revertBlockedReason}</span>
                        )}
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleUndo(prop.id)}
                          className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-2.5 py-1 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors disabled:opacity-50"
                        >
                          {isBusy ? <Loader2 size={12} className="animate-spin" /> : <RotateCcw size={12} />}
                          <span>{tr("撤销", "Undo")}</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="rounded-[14px] border border-dashed border-border p-6 text-center space-y-1.5">
            <div className="text-sm font-medium text-foreground">
              {!activeBook
                ? tr("尚无书籍与待确认提案", "No books or proposals yet")
                : arcBundle?.mode === "backend_unavailable"
                  ? tr("Arc 后端提案接口尚未挂载（404）", "Arc proposal API endpoints are not mounted yet (404)")
                  : tr("当前没有待确认或已落盘的提案", "No proposals for this book yet")}
            </div>
            <p className="text-xs text-muted-foreground">
              {!activeBook
                ? tr("创建书籍并完成章节起草与审计后，需要作者决策的提案将自动出现在此队列。", "Proposals waiting for author approval will appear here after drafting and audit.")
                : arcBundle?.mode === "backend_unavailable"
                  ? tr("前端已按 docs/arc/STUDIO_API_CONTRACT.md 就绪，待后端合并后将自动展示真实提案与确认/拒绝/撤销操作。", "Frontend is wired per STUDIO_API_CONTRACT.md and will display live proposals once backend routes merge.")
                  : tr("当 Agent 生成章节草稿并通过/挂起审计后，提案会进入此决策队列。", "Proposals enter this queue once a chapter draft finishes audit.")}
            </p>
          </div>
        )}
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
              const chCount = resolveDisplayedChapterCount({
                bookId: book.id,
                activeBookId,
                upstreamCount: book.chaptersWritten,
                arcPipelineChapters: arcBundle?.pipeline?.chapters,
              });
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
                          {tr(chCount.detailLabelZh, chCount.detailLabelEn)}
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
