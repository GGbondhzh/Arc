import { useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  DEFAULT_SETTINGS,
  type ApiProvider,
  type EvalGroup,
  type Kind,
  type Language,
  type PreferenceRule,
  type ProposalContent,
  type Score,
  type Settings,
  type StageChoice,
} from "../shared/domain.ts";
import type { ArcApi, Entity, Input, Method, Output } from "../shared/ipc.ts";
import {
  ArcLogo,
  ChapterIcon,
  EvalIcon,
  JudgeIcon,
  MenuIcon,
  MoonIcon,
  PlusIcon,
  PreferenceIcon,
  ProposalIcon,
  ShieldIcon,
  SunIcon,
  TraceIcon,
  TruthIcon,
} from "./components/ArcIcons.tsx";
import { ChaptersPanel } from "./components/ChaptersPanel.tsx";
import { EvalPanel } from "./components/EvalPanel.tsx";
import { JudgePanel } from "./components/JudgePanel.tsx";
import { NewBookPanel } from "./components/NewBookPanel.tsx";
import { ProposalPanel } from "./components/ProposalPanel.tsx";
import { SettingsPanel } from "./components/SettingsPanel.tsx";
import { TracePanel } from "./components/TracePanel.tsx";
import { TruthPanel } from "./components/TruthPanel.tsx";
import {
  API_PROVIDER_LABEL,
  formatArcError,
  formatCny,
  type AffectedChapter,
  type Book,
  type ChapterDetail,
  type ChapterListItem,
  type CommitItem,
  type EngineStatus,
  type EvalCasesResponse,
  type EvalDetail,
  type EvalRun,
  type FactHistoryItem,
  type FormattedError,
  type JobDetail,
  type JobItem,
  type JudgeSample,
  type JudgeSamplesResponse,
  type KeyStatus,
  type KeyTestResult,
  type PreferenceItem,
  type ProposalDetail,
  type ProposalSummary,
  type ReferenceDetail,
  type ReferenceItem,
  type TuningVersion,
} from "./lib/arc-client.ts";
import "./main.css";

declare global {
  interface Window {
    arc: ArcApi;
  }
}

type ActiveView = "proposals" | "new-book" | "chapters" | "truth" | "trace" | "eval" | "judge" | "settings";

interface SuccessBanner {
  tone: "success";
  title: string;
  detail: string;
}

type FeedbackBanner = SuccessBanner | ({ tone: "error" } & FormattedError);

function getInitialDark(): boolean {
  if (typeof window === "undefined") return false;
  const params = new URLSearchParams(window.location.search);
  if (params.get("theme") === "dark") return true;
  if (params.get("theme") === "light") return false;
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
}

function getInitialView(): ActiveView {
  if (typeof window === "undefined") return "proposals";
  const tab = new URLSearchParams(window.location.search).get("tab");
  if (
    tab === "truth" ||
    tab === "chapters" ||
    tab === "new-book" ||
    tab === "trace" ||
    tab === "eval" ||
    tab === "judge" ||
    tab === "settings" ||
    tab === "proposals"
  ) {
    return tab;
  }
  return "proposals";
}

function App() {
  const [activeView, setActiveView] = useState<ActiveView>(getInitialView);
  const [dark, setDark] = useState<boolean>(getInitialDark);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [feedback, setFeedback] = useState<FeedbackBanner | null>(null);
  const [overrideReason, setOverrideReason] = useState("");

  const [engineStatus, setEngineStatus] = useState<EngineStatus | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [keyStatus, setKeyStatus] = useState<KeyStatus>({ deepseek: false, gemini: false });
  const [keyTestResults, setKeyTestResults] = useState<Partial<Record<ApiProvider, KeyTestResult>>>({});
  const [books, setBooks] = useState<Book[]>([]);
  const [activeBookId, setActiveBookId] = useState<string>("");
  const [newBookTitle, setNewBookTitle] = useState("");
  const [creatingBook, setCreatingBook] = useState(false);

  const [entities, setEntities] = useState<Entity[]>([]);
  const [viewingRevision, setViewingRevision] = useState<number>(0);
  const [revisionPinned, setRevisionPinned] = useState(false);
  const [references, setReferences] = useState<ReferenceItem[]>([]);

  const [jobs, setJobs] = useState<JobItem[]>([]);
  const [selectedJobId, setSelectedJobId] = useState<string>("");
  const [selectedJobDetail, setSelectedJobDetail] = useState<JobDetail | null>(null);
  const [loadingJobDetail, setLoadingJobDetail] = useState(false);

  const [proposals, setProposals] = useState<ProposalSummary[]>([]);
  const [selectedProposalId, setSelectedProposalId] = useState<string>("");
  const [selectedProposalDetail, setSelectedProposalDetail] = useState<ProposalDetail | null>(null);
  const [loadingProposalDetail, setLoadingProposalDetail] = useState(false);

  const [commits, setCommits] = useState<CommitItem[]>([]);

  const [chapters, setChapters] = useState<ChapterListItem[]>([]);
  const [affectedChapters, setAffectedChapters] = useState<AffectedChapter[]>([]);
  const [selectedChapterNum, setSelectedChapterNum] = useState<number | null>(null);
  const [selectedChapterDetail, setSelectedChapterDetail] = useState<ChapterDetail | null>(null);
  const [loadingChapterDetail, setLoadingChapterDetail] = useState(false);

  const [preferences, setPreferences] = useState<PreferenceItem[]>([]);

  // R4: Eval, Tuning (RSI), and Judge Calibration state
  const [evalCases, setEvalCases] = useState<EvalCasesResponse | null>(null);
  const [evalRuns, setEvalRuns] = useState<EvalRun[]>([]);
  const [selectedEvalRunId, setSelectedEvalRunId] = useState<number | null>(null);
  const [selectedEvalDetail, setSelectedEvalDetail] = useState<EvalDetail | null>(null);
  const [loadingEvalDetail, setLoadingEvalDetail] = useState(false);
  const [tuningVersions, setTuningVersions] = useState<TuningVersion[]>([]);
  const [judgeData, setJudgeData] = useState<JudgeSamplesResponse | null>(null);

  const bridge = typeof window !== "undefined" ? (window as { arc?: ArcApi }).arc : undefined;
  const activeBook = books.find((b) => b.id === activeBookId) ?? null;

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [activeView]);

  const callEngine = useCallback(
    async <M extends Method>(method: M, input: Input<M>): Promise<Output<M> | null> => {
      if (!bridge?.request) {
        setFeedback({
          tone: "error",
          code: "BRIDGE_UNAVAILABLE",
          title: "未检测到 Electron 引擎通道",
          detail: "请在 Arc Next 桌面应用中打开以连接本地 SQLite 引擎。",
        });
        return null;
      }
      const res = await bridge.request(method, input);
      if (res.ok) return res.value;
      const formatted = formatArcError(res.error);
      setFeedback({ tone: "error", ...formatted });
      return null;
    },
    [bridge],
  );

  const loadEngineStatus = useCallback(async () => {
    const status = await callEngine("engine.status", {});
    if (status) setEngineStatus(status);
  }, [callEngine]);

  const loadSettings = useCallback(async () => {
    const s = await callEngine("settings.get", {});
    if (s) setSettings(s);
  }, [callEngine]);

  const loadKeyStatus = useCallback(async () => {
    const k = await callEngine("keys.status", {});
    if (k) setKeyStatus(k);
  }, [callEngine]);

  const loadBooks = useCallback(async () => {
    const list = await callEngine("books.list", {});
    if (!list) return;
    setBooks(list);
    setActiveBookId((prev) => (prev && list.some((b) => b.id === prev) ? prev : (list[0]?.id ?? "")));
  }, [callEngine]);

  const loadPreferences = useCallback(async () => {
    const list = await callEngine("preferences.list", {});
    if (list) setPreferences(list);
  }, [callEngine]);

  const loadEvalCases = useCallback(async () => {
    const res = await callEngine("evals.cases", {});
    if (res) setEvalCases(res);
  }, [callEngine]);

  const loadEvalAndTuning = useCallback(async () => {
    const [runsList, tunings, judge] = await Promise.all([
      callEngine("evals.list", {}),
      callEngine("tuning.list", {}),
      callEngine("judge.samples", {}),
    ]);
    if (runsList) {
      setEvalRuns(runsList);
      setSelectedEvalRunId((prev) =>
        prev !== null && runsList.some((r) => r.id === prev) ? prev : (runsList[0]?.id ?? null),
      );
    }
    if (tunings) setTuningVersions(tunings);
    if (judge) setJudgeData(judge);
  }, [callEngine]);

  const loadEvalDetail = useCallback(
    async (id: number | null) => {
      if (id === null) {
        setSelectedEvalDetail(null);
        return;
      }
      setLoadingEvalDetail(true);
      try {
        const detail = await callEngine("evals.get", { id });
        if (detail) setSelectedEvalDetail(detail);
      } finally {
        setLoadingEvalDetail(false);
      }
    },
    [callEngine],
  );

  const loadFacts = useCallback(
    async (bookId: string, revision?: number) => {
      if (!bookId) {
        setEntities([]);
        setViewingRevision(0);
        return;
      }
      const input = revision !== undefined ? { bookId, revision } : { bookId };
      const res = await callEngine("facts.list", input);
      if (res) {
        setEntities(res.entities);
        setViewingRevision(res.revision);
      }
    },
    [callEngine],
  );

  const loadReferences = useCallback(
    async (bookId: string) => {
      if (!bookId) {
        setReferences([]);
        return;
      }
      const list = await callEngine("references.list", { bookId });
      if (list) setReferences(list);
    },
    [callEngine],
  );

  const loadJobs = useCallback(
    async (bookId: string) => {
      if (!bookId) {
        setJobs([]);
        setSelectedJobId("");
        setSelectedJobDetail(null);
        return;
      }
      const list = await callEngine("jobs.list", { bookId });
      if (list) {
        setJobs(list);
        setSelectedJobId((prev) => (prev && list.some((j) => j.id === prev) ? prev : (list[0]?.id ?? "")));
      }
    },
    [callEngine],
  );

  const loadJobDetail = useCallback(
    async (jobId: string) => {
      if (!jobId) {
        setSelectedJobDetail(null);
        return;
      }
      setLoadingJobDetail(true);
      try {
        const detail = await callEngine("jobs.get", { jobId });
        if (detail) setSelectedJobDetail(detail);
      } finally {
        setLoadingJobDetail(false);
      }
    },
    [callEngine],
  );

  const loadProposalsAndCommits = useCallback(
    async (bookId: string) => {
      if (!bookId) {
        setProposals([]);
        setCommits([]);
        setSelectedProposalId("");
        setSelectedProposalDetail(null);
        return;
      }
      const [pList, cList] = await Promise.all([
        callEngine("proposals.list", { bookId }),
        callEngine("commits.list", { bookId }),
      ]);
      if (pList) {
        setProposals(pList);
        setSelectedProposalId((prev) => {
          const awaiting = pList.find((p) => p.status === "awaiting_author");
          const current = pList.find((p) => p.id === prev);
          if (current && current.status === "awaiting_author") return current.id;
          if (awaiting) return awaiting.id;
          return current ? current.id : (pList[0]?.id ?? "");
        });
      }
      if (cList) setCommits(cList);
    },
    [callEngine],
  );

  const loadProposalDetail = useCallback(
    async (proposalId: string) => {
      if (!proposalId) {
        setSelectedProposalDetail(null);
        return;
      }
      setLoadingProposalDetail(true);
      try {
        const detail = await callEngine("proposals.get", { proposalId });
        if (detail) setSelectedProposalDetail(detail);
      } finally {
        setLoadingProposalDetail(false);
      }
    },
    [callEngine],
  );

  const loadChapters = useCallback(
    async (bookId: string) => {
      if (!bookId) {
        setChapters([]);
        setAffectedChapters([]);
        setSelectedChapterNum(null);
        setSelectedChapterDetail(null);
        return;
      }
      const [list, affected] = await Promise.all([
        callEngine("chapters.list", { bookId }),
        callEngine("chapters.affected", { bookId }),
      ]);
      if (list) {
        setChapters(list);
        setSelectedChapterNum((prev) =>
          prev !== null && list.some((c) => c.number === prev) ? prev : (list[0]?.number ?? null),
        );
      }
      if (affected) setAffectedChapters(affected);
    },
    [callEngine],
  );

  const loadChapterDetail = useCallback(
    async (bookId: string, num: number | null) => {
      if (!bookId || num === null) {
        setSelectedChapterDetail(null);
        return;
      }
      setLoadingChapterDetail(true);
      try {
        const detail = await callEngine("chapters.get", { bookId, number: num });
        if (detail) setSelectedChapterDetail(detail);
      } finally {
        setLoadingChapterDetail(false);
      }
    },
    [callEngine],
  );

  const reloadBookData = useCallback(
    async (bookId: string) => {
      await Promise.all([
        loadBooks(),
        loadFacts(bookId),
        loadReferences(bookId),
        loadJobs(bookId),
        loadProposalsAndCommits(bookId),
        loadChapters(bookId),
      ]);
    },
    [loadBooks, loadFacts, loadReferences, loadJobs, loadProposalsAndCommits, loadChapters],
  );

  // Initial load
  useEffect(() => {
    void loadEngineStatus();
    void loadSettings();
    void loadKeyStatus();
    void loadBooks();
    void loadPreferences();
    void loadEvalCases();
    void loadEvalAndTuning();
  }, [loadEngineStatus, loadSettings, loadKeyStatus, loadBooks, loadPreferences, loadEvalCases, loadEvalAndTuning]);

  // Load selected eval run detail
  useEffect(() => {
    void loadEvalDetail(selectedEvalRunId);
  }, [selectedEvalRunId, loadEvalDetail]);

  // Reload per-book views when active book changes
  useEffect(() => {
    setRevisionPinned(false);
    if (!activeBookId) {
      setEntities([]);
      setReferences([]);
      setJobs([]);
      setSelectedJobId("");
      setSelectedJobDetail(null);
      setProposals([]);
      setCommits([]);
      setChapters([]);
      setAffectedChapters([]);
      setSelectedProposalId("");
      setSelectedProposalDetail(null);
      setSelectedChapterNum(null);
      setSelectedChapterDetail(null);
      return;
    }
    void loadFacts(activeBookId);
    void loadReferences(activeBookId);
    void loadJobs(activeBookId);
    void loadProposalsAndCommits(activeBookId);
    void loadChapters(activeBookId);
  }, [activeBookId, loadFacts, loadReferences, loadJobs, loadProposalsAndCommits, loadChapters]);

  // Load selected job detail
  useEffect(() => {
    void loadJobDetail(selectedJobId);
  }, [selectedJobId, loadJobDetail]);

  // Load selected proposal detail
  useEffect(() => {
    void loadProposalDetail(selectedProposalId);
  }, [selectedProposalId, loadProposalDetail]);

  // Load selected chapter detail
  useEffect(() => {
    if (!activeBookId || selectedChapterNum === null) {
      setSelectedChapterDetail(null);
      return;
    }
    void loadChapterDetail(activeBookId, selectedChapterNum);
  }, [activeBookId, selectedChapterNum, loadChapterDetail]);

  // Subscribe to ALL 9 real engine onChange topics
  useEffect(() => {
    if (!bridge?.onChange) return;
    return bridge.onChange((event) => {
      if (event.topic === "engine") void loadEngineStatus();
      if (event.topic === "settings") void loadSettings();
      if (event.topic === "keys") void loadKeyStatus();
      if (event.topic === "books") void loadBooks();
      if (event.topic === "preferences") void loadPreferences();
      if (event.topic === "evals") {
        void loadEvalAndTuning();
        void loadEngineStatus();
        if (selectedEvalRunId !== null) void loadEvalDetail(selectedEvalRunId);
      }
      if (activeBookId && (!event.bookId || event.bookId === activeBookId)) {
        if (event.topic === "facts" && !revisionPinned) void loadFacts(activeBookId);
        if (event.topic === "references") void loadReferences(activeBookId);
        if (event.topic === "jobs") {
          void loadJobs(activeBookId);
          void loadEngineStatus();
          if (selectedJobId) void loadJobDetail(selectedJobId);
        }
        if (event.topic === "proposals") {
          void loadProposalsAndCommits(activeBookId);
          if (selectedProposalId) void loadProposalDetail(selectedProposalId);
        }
        if (event.topic === "chapters") {
          void loadChapters(activeBookId);
          if (selectedChapterNum !== null) void loadChapterDetail(activeBookId, selectedChapterNum);
        }
      }
    });
  }, [
    bridge,
    activeBookId,
    revisionPinned,
    selectedJobId,
    selectedProposalId,
    selectedChapterNum,
    selectedEvalRunId,
    loadEngineStatus,
    loadSettings,
    loadKeyStatus,
    loadBooks,
    loadPreferences,
    loadEvalAndTuning,
    loadEvalDetail,
    loadFacts,
    loadReferences,
    loadJobs,
    loadJobDetail,
    loadProposalsAndCommits,
    loadProposalDetail,
    loadChapters,
    loadChapterDetail,
  ]);

  async function handleCreateBook(e: React.FormEvent) {
    e.preventDefault();
    const title = newBookTitle.trim();
    if (!title) return;
    setCreatingBook(true);
    try {
      const created = await callEngine("books.create", { title });
      if (created) {
        setNewBookTitle("");
        await loadBooks();
        setActiveBookId(created.id);
        setFeedback({
          tone: "success",
          title: `已创建书目《${created.title}》`,
          detail: `当前修订号 r${created.revision}，已写入本地数据库。`,
        });
      }
    } finally {
      setCreatingBook(false);
    }
  }

  async function handleStartFoundationBook(
    title: string,
    premise: string,
    chaptersCount: number,
  ): Promise<boolean> {
    const created = await callEngine("books.create", { title });
    if (!created) return false;
    await loadBooks();
    setActiveBookId(created.id);

    const job = await callEngine("jobs.start", {
      bookId: created.id,
      spec: { kind: "foundation", premise, chapters: chaptersCount },
    });
    if (!job) return false;

    await loadJobs(created.id);
    setSelectedJobId(job.id);
    setActiveView("proposals");
    setFeedback({
      tone: "success",
      title: `已创建《${created.title}》并启动建书任务`,
      detail: "引擎正在生成框架、角色与伏笔，完成后将以待审提案呈现在工作台。",
    });
    return true;
  }

  async function handleCreateBookWithFoundation(
    title: string,
    foundationProposal: ProposalContent | null,
  ): Promise<boolean> {
    const created = await callEngine("books.create", { title });
    if (!created) return false;
    await loadBooks();
    setActiveBookId(created.id);

    if (foundationProposal) {
      const prop = await callEngine("proposals.create", {
        bookId: created.id,
        content: foundationProposal,
      });
      if (prop) {
        await loadProposalsAndCommits(created.id);
        setSelectedProposalId(prop.id);
        setActiveView("proposals");
        setFeedback({
          tone: "success",
          title: `已创建书目《${created.title}》并生成建书初始提案`,
          detail: `初始设定包含 ${prop.changes} 项事实变更，正停留在工作台待你确认写入真相库。`,
        });
        return true;
      }
    }

    setActiveView("proposals");
    setFeedback({
      tone: "success",
      title: `已创建书目《${created.title}》`,
      detail: `当前修订号 r${created.revision}，已写入本地数据库。`,
    });
    return true;
  }

  async function handleStartChapterJob(
    instruction: string,
    targetChars: number,
    language?: Language,
  ) {
    if (!activeBookId) return;
    const spec =
      language !== undefined
        ? { kind: "chapter" as const, instruction, targetChars, language }
        : { kind: "chapter" as const, instruction, targetChars };
    const job = await callEngine("jobs.start", {
      bookId: activeBookId,
      spec,
    });
    if (job) {
      await loadJobs(activeBookId);
      setSelectedJobId(job.id);
      setFeedback({
        tone: "success",
        title: `已启动写第 ${job.chapter ?? "下一"} 章任务`,
        detail: "步骤进度与模型调用 Trace 将通过实时事件自动更新。",
      });
    }
  }

  async function handleResumeJob(jobId: string, acknowledgeUnknown?: boolean) {
    if (!activeBookId) return;
    const input =
      acknowledgeUnknown !== undefined ? { jobId, acknowledgeUnknown } : { jobId };
    const job = await callEngine("jobs.resume", input);
    if (job) {
      await loadJobs(activeBookId);
      await loadJobDetail(jobId);
      setFeedback({
        tone: "success",
        title: "已继续执行任务",
        detail: "已完成的步骤产物自动复用，不会重复计费。",
      });
    }
  }

  async function handleStopJob(jobId: string) {
    if (!activeBookId) return;
    const job = await callEngine("jobs.stop", { jobId });
    if (job) {
      await loadJobs(activeBookId);
      await loadJobDetail(jobId);
      setFeedback({
        tone: "success",
        title: "已请求停止任务",
        detail: "停止后可随时点击「继续任务」从断点续跑。",
      });
    }
  }

  async function handleDiscardJob(jobId: string) {
    if (!activeBookId) return;
    const job = await callEngine("jobs.discard", { jobId });
    if (job) {
      await loadJobs(activeBookId);
      await loadJobDetail(jobId);
      setFeedback({
        tone: "success",
        title: "已放弃该任务",
        detail: "真相库未受任何影响，你现在可以启动新任务。",
      });
    }
  }

  async function handleCreateProposal(content: ProposalContent): Promise<boolean> {
    if (!activeBookId) return false;
    const created = await callEngine("proposals.create", { bookId: activeBookId, content });
    if (!created) return false;
    await loadProposalsAndCommits(activeBookId);
    setSelectedProposalId(created.id);
    setFeedback({
      tone: "success",
      title: `已创建待审提案「${created.title}」`,
      detail: "提案已通过结构校验并停留在待作者确认状态，真相库尚未发生修改。",
    });
    return true;
  }

  async function handleConfirmProposal(
    proposalId: string,
    contentHash: string,
    acknowledgeStale?: boolean,
    overrideReasonText?: string,
  ) {
    if (!bridge?.request || !activeBookId) return;
    const input: {
      proposalId: string;
      contentHash: string;
      acknowledgeStale?: boolean;
      overrideReason?: string;
    } = { proposalId, contentHash };
    if (acknowledgeStale !== undefined) input.acknowledgeStale = acknowledgeStale;
    if (overrideReasonText?.trim()) input.overrideReason = overrideReasonText.trim();
    const res = await bridge.request("proposals.confirm", input);
    if (res.ok) {
      setOverrideReason("");
      await reloadBookData(activeBookId);
      await loadProposalDetail(proposalId);
      setFeedback({
        tone: "success",
        title: res.value.repeated
          ? `提案已确认（幂等重复，r${res.value.revision}）`
          : `提案已确认并写入真相库（r${res.value.revision}）`,
        detail: "事实版本与章节已通过数据库事务原子提交。",
      });
      return;
    }
    const formatted = formatArcError(res.error);
    if (formatted.staleCitations) {
      formatted.staleProposal = { proposalId, contentHash };
    }
    if (formatted.blockingIssues) {
      formatted.blockingProposal = { proposalId, contentHash };
    }
    setFeedback({ tone: "error", ...formatted });
    if (
      res.error.code === "HASH_MISMATCH" ||
      res.error.code === "STALE" ||
      res.error.code === "ENGINE_RESTARTED"
    ) {
      await reloadBookData(activeBookId);
      await loadProposalDetail(proposalId);
    }
  }

  async function handleRejectProposal(proposalId: string, reason: string) {
    if (!activeBookId) return;
    const rejected = await callEngine("proposals.reject", { proposalId, reason });
    if (rejected) {
      await loadProposalsAndCommits(activeBookId);
      await loadProposalDetail(proposalId);
      setFeedback({
        tone: "success",
        title: `已驳回提案「${rejected.title}」`,
        detail: "真相库未发生任何修改。",
      });
    }
  }

  async function handleRefreshProposal(proposalId: string) {
    if (!activeBookId) return;
    const refreshed = await callEngine("proposals.refresh", { proposalId });
    if (refreshed) {
      await loadProposalsAndCommits(activeBookId);
      setSelectedProposalId(refreshed.id);
      setFeedback({
        tone: "success",
        title: `已基于最新真相刷新提案「${refreshed.title}」`,
        detail: `新提案基线为 r${refreshed.baseRevision}，请重看后再确认。`,
      });
    }
  }

  async function handleUndoCommit(revision: number) {
    if (!bridge?.request || !activeBookId) return;
    const res = await bridge.request("commits.undo", { bookId: activeBookId, revision });
    if (res.ok) {
      await reloadBookData(activeBookId);
      setFeedback({
        tone: "success",
        title: `已安全撤销 r${revision}（新修订号 r${res.value.revision}）`,
        detail: "已追加反向提交，历史记录完整保留。",
      });
      return;
    }
    const formatted = formatArcError(res.error);
    setFeedback({ tone: "error", ...formatted });
    if (res.error.code === "ENGINE_RESTARTED" || res.error.code === "NOT_LATEST") {
      await reloadBookData(activeBookId);
    }
  }

  async function handleSaveChapterEdit(
    number: number,
    baseRev: number,
    title: string,
    text: string,
  ): Promise<boolean> {
    if (!bridge?.request || !activeBookId) return false;
    const res = await bridge.request("chapters.edit", {
      bookId: activeBookId,
      number,
      baseRev,
      title,
      text,
    });
    if (res.ok) {
      await loadChapters(activeBookId);
      await loadChapterDetail(activeBookId, number);
      await loadPreferences();
      setFeedback({
        tone: "success",
        title: `已保存第 ${number} 章作者修改（rev ${res.value.rev}）`,
        detail: "修改已直接写入数据库，并自动受到防撤销覆盖保护。",
      });
      return true;
    }
    const formatted = formatArcError(res.error);
    setFeedback({ tone: "error", ...formatted });
    if (res.error.code === "STALE") {
      await loadChapterDetail(activeBookId, number);
    }
    return false;
  }

  async function handleSaveSettings(next: Settings): Promise<boolean> {
    const saved = await callEngine("settings.set", next);
    if (!saved) return false;
    setSettings(saved);
    setFeedback({
      tone: "success",
      title: "运行设置已保存",
      detail: `语言：${saved.language === "en-zh" ? "英文设定直出中文" : "中文直写"}；正文 ${saved.stages.draft.backend}/${saved.stages.draft.effort}，核验 ${saved.stages.review.backend}/${saved.stages.review.effort}；API 上限 ¥${saved.api.jobCny}/章 · ¥${saved.api.dayCny}/天。`,
    });
    return true;
  }

  async function handleSaveKey(provider: ApiProvider, key: string): Promise<boolean> {
    const status = await callEngine("keys.set", { provider, key });
    if (!status) return false;
    setKeyStatus(status);
    setKeyTestResults((prev) => {
      const next = { ...prev };
      delete next[provider];
      return next;
    });
    setFeedback({
      tone: "success",
      title: `已保存 ${API_PROVIDER_LABEL[provider]} API Key`,
      detail: "已通过 macOS 钥匙串加密保存在本机，界面不回显明文；可点击「检测连接」验证可用性。",
    });
    return true;
  }

  async function handleRemoveKey(provider: ApiProvider): Promise<boolean> {
    const status = await callEngine("keys.remove", { provider });
    if (!status) return false;
    setKeyStatus(status);
    setKeyTestResults((prev) => {
      const next = { ...prev };
      delete next[provider];
      return next;
    });
    setFeedback({
      tone: "success",
      title: `已清除 ${API_PROVIDER_LABEL[provider]} API Key`,
      detail: "已从本机钥匙串移除；已选该后端的阶段不会自动切回套餐。",
    });
    return true;
  }

  async function handleTestKey(provider: ApiProvider): Promise<KeyTestResult | null> {
    const res = await callEngine("keys.test", { provider });
    if (!res) return null;
    setKeyTestResults((prev) => ({ ...prev, [provider]: res }));
    await loadEngineStatus();
    return res;
  }

  async function handleDecidePreference(id: number, decision: "confirm" | "reject") {
    const updated = await callEngine("preferences.decide", { id, decision });
    if (updated) {
      await loadPreferences();
      setFeedback({
        tone: "success",
        title: decision === "confirm" ? "作者偏好已确认生效" : "已驳回该偏好候选",
        detail: "仅更新跨书作者偏好，单书故事真相不受影响。",
      });
    }
  }

  async function handleAddPreference(rule: PreferenceRule): Promise<boolean> {
    const created = await callEngine("preferences.add", { rule });
    if (!created) return false;
    await loadPreferences();
    setFeedback({
      tone: "success",
      title: "作者偏好规则已生效",
      detail: "已写入跨书偏好库，后续写作将遵循该规则。",
    });
    return true;
  }

  const handleLoadFactHistory = useCallback(
    async (kind: Kind, id: string): Promise<FactHistoryItem[]> => {
      if (!activeBookId) return [];
      const rows = await callEngine("facts.history", { bookId: activeBookId, kind, id });
      return rows ?? [];
    },
    [activeBookId, callEngine],
  );

  const handleLoadReference = useCallback(
    async (id: string): Promise<ReferenceDetail | null> => {
      return callEngine("references.get", { id });
    },
    [callEngine],
  );

  async function handleSaveReference(input: {
    id?: string;
    bookId: string | null;
    title: string;
    text: string;
  }): Promise<boolean> {
    const saved = await callEngine("references.save", input);
    if (!saved) return false;
    if (activeBookId) await loadReferences(activeBookId);
    setFeedback({
      tone: "success",
      title: `已保存参考资料「${saved.title}」（v${saved.version}）`,
      detail: "参考资料仅作为模型只读引用，不会写入硬事实表。",
    });
    return true;
  }

  async function handleRemoveReference(id: string): Promise<boolean> {
    const res = await callEngine("references.remove", { id });
    if (!res) return false;
    if (activeBookId) await loadReferences(activeBookId);
    setFeedback({
      tone: "success",
      title: "已删除参考资料",
      detail: "后续任务将不再引用该资料。",
    });
    return true;
  }

  // R4: Eval / RSI / Replay / Judge handlers
  async function handleStartEval(groups: EvalGroup[], rounds: number, choice: StageChoice) {
    const run = await callEngine("evals.run", { groups, rounds, choice });
    if (run) {
      await loadEvalAndTuning();
      setSelectedEvalRunId(run.id);
      setFeedback({
        tone: "success",
        title: `已启动评测 #${run.id}`,
        detail: `${choice.backend}/${choice.effort}，共 ${groups.length} 组 × ${rounds} 轮。`,
      });
    }
  }

  async function handleStopEval() {
    const res = await callEngine("evals.stop", {});
    if (res) {
      await loadEvalAndTuning();
      setFeedback({
        tone: "success",
        title: "已请求停止评测",
        detail: "当前步骤结束后将停止。",
      });
    }
  }

  async function handleStartImprove(baselineRunId: number) {
    const run = await callEngine("evals.improve", { baselineRunId });
    if (run) {
      await loadEvalAndTuning();
      setSelectedEvalRunId(run.id);
      setFeedback({
        tone: "success",
        title: `已启动自改进（RSI）任务 #${run.id}`,
        detail: `基于基线 #${baselineRunId} 提一处补丁并重跑四组验证。`,
      });
    }
  }

  async function handleReplayChapter(chapterNumber: number) {
    if (!activeBookId) return;
    const run = await callEngine("evals.replay", {
      bookId: activeBookId,
      chapter: chapterNumber,
      choice: { backend: "deepseek-flash", effort: "low" },
    });
    if (run) {
      await loadEvalAndTuning();
      setSelectedEvalRunId(run.id);
      setActiveView("eval");
      setFeedback({
        tone: "success",
        title: `已启动第 ${chapterNumber} 章抽取复测 #${run.id}`,
        detail: "使用 deepseek-flash/low 重新登记事实，不改动原书。",
      });
    }
  }

  async function handleDecideTuning(id: number, decision: "approve" | "reject") {
    const updated = await callEngine("tuning.decide", { id, decision });
    if (updated) {
      await loadEvalAndTuning();
      setFeedback({
        tone: "success",
        title: decision === "approve" ? `调教版本 v${id} 已批准生效` : `已驳回调教版本 v${id}`,
        detail: decision === "approve" ? "新启动或续跑的任务将使用此版本。" : "当前生效版本保持不变。",
      });
    }
  }

  async function handleRollbackTuning(id: number) {
    const updated = await callEngine("tuning.rollback", { id });
    if (updated) {
      await loadEvalAndTuning();
      setFeedback({
        tone: "success",
        title: `已回滚至调教版本 v${id}`,
        detail: "后续任务将恢复使用该历史调教配置。",
      });
    }
  }

  const handleLoadJudgeText = useCallback(
    async (id: number): Promise<string | null> => {
      const res = await callEngine("judge.text", { id });
      return res?.text ?? null;
    },
    [callEngine],
  );

  const handleLoadChapterForSample = useCallback(
    async (chapterNum: number): Promise<ChapterDetail | null> => {
      if (!activeBookId) return null;
      return callEngine("chapters.get", { bookId: activeBookId, number: chapterNum });
    },
    [activeBookId, callEngine],
  );

  async function handleAddJudgeSample(input: {
    title: string;
    text: string;
    writer: JudgeSample["writer"];
  }): Promise<boolean> {
    const added = await callEngine("judge.add", input);
    if (!added) return false;
    await loadEvalAndTuning();
    setFeedback({
      tone: "success",
      title: `已添加校准样本「${added.title}」`,
      detail: "请先阅读正文并给出你的 0 / 1 / 2 分。",
    });
    return true;
  }

  async function handleLabelJudgeSample(id: number, score: Score) {
    const updated = await callEngine("judge.label", { id, score });
    if (updated) {
      await loadEvalAndTuning();
      setFeedback({
        tone: "success",
        title: `已记录你的评分：${score} 分`,
        detail: updated.judged ? "现已解锁 Judge 总分与问题清单对比。" : "已保存作者标注。",
      });
    }
  }

  async function handleRunJudge(choice: StageChoice) {
    const run = await callEngine("judge.run", { choice });
    if (run) {
      await loadEvalAndTuning();
      setFeedback({
        tone: "success",
        title: `已启动 Judge 校准评分 #${run.id}`,
        detail: `使用 ${choice.backend}/${choice.effort} 为非同家已标注样本打分。`,
      });
    }
  }

  function handleOpenTrace(jobId: string) {
    setSelectedJobId(jobId);
    setActiveView("trace");
  }

  function handleSelectRevision(rev: number) {
    if (!activeBookId || !activeBook) return;
    setRevisionPinned(rev !== activeBook.revision);
    void loadFacts(activeBookId, rev);
  }

  const pendingProposals = proposals.filter((p) => p.status === "awaiting_author").length;
  const candidatePreferences = preferences.filter((p) => p.status === "candidate").length;

  const navItems: Array<{
    id: ActiveView;
    label: string;
    badge?: number;
    icon: typeof ProposalIcon;
  }> = [
    { id: "proposals", label: "工作台", badge: pendingProposals, icon: ProposalIcon },
    { id: "new-book", label: "新建书", icon: PlusIcon },
    { id: "chapters", label: "章节", badge: chapters.length, icon: ChapterIcon },
    { id: "truth", label: "真相", badge: entities.length, icon: TruthIcon },
    { id: "trace", label: "Trace", badge: jobs.length, icon: TraceIcon },
    { id: "eval", label: "评测", badge: evalRuns.length, icon: EvalIcon },
    { id: "judge", label: "Judge", badge: judgeData?.samples.length ?? 0, icon: JudgeIcon },
    { id: "settings", label: "设置", badge: candidatePreferences, icon: PreferenceIcon },
  ];

  const sidebarContent = (
    <div className="flex h-full flex-col gap-4">
      <div className="flex items-center gap-3 px-1">
        <ArcLogo className="h-9 w-9 shrink-0" />
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <h1 className="truncate text-base font-semibold tracking-tight">Arc Next</h1>
            <span className="rounded-full border border-[var(--arc-border-strong)] px-1.5 py-0.2 text-[10px] font-medium opacity-75">
              R4
            </span>
          </div>
          <p className="truncate text-xs opacity-65">
            {activeBook ? `《${activeBook.title}》 · r${activeBook.revision}` : "尚未创建书目"}
          </p>
        </div>
      </div>

      {/* Book Switcher & Quick Create */}
      <div className="space-y-2 rounded-2xl border border-[var(--arc-border)] bg-[var(--arc-surface)]/75 p-2.5">
        {books.length > 0 && (
          <label className="block">
            <span className="sr-only">切换当前书目</span>
            <select
              aria-label="切换书目"
              value={activeBookId}
              onChange={(e) => setActiveBookId(e.target.value)}
              className="w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-2.5 py-1.5 text-xs font-medium"
            >
              {books.map((b) => (
                <option key={b.id} value={b.id}>
                  《{b.title}》 (r{b.revision})
                </option>
              ))}
            </select>
          </label>
        )}
        <form onSubmit={handleCreateBook} className="flex gap-1.5">
          <input
            type="text"
            value={newBookTitle}
            onChange={(e) => setNewBookTitle(e.target.value)}
            placeholder="快速建空书…"
            aria-label="新建书目名称"
            className="min-w-0 flex-1 rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-2.5 py-1.5 text-xs outline-none focus:border-[var(--arc-focus)]"
          />
          <button
            type="submit"
            disabled={creatingBook || !newBookTitle.trim()}
            aria-label="新建书目"
            className="arc-glass-pill-active inline-flex shrink-0 items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-semibold disabled:opacity-45"
          >
            <PlusIcon className="h-3.5 w-3.5" />
            <span>建书</span>
          </button>
        </form>
      </div>

      <nav aria-label="主导航" className="space-y-1">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-current={active ? "page" : undefined}
              onClick={() => {
                setActiveView(item.id);
                setMobileNavOpen(false);
              }}
              className={`flex w-full items-center justify-between rounded-2xl px-3.5 py-2.5 text-sm font-medium transition ${
                active ? "arc-glass-pill-active" : "hover:bg-[var(--arc-accent-soft)]"
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Icon className="h-4 w-4" />
                <span>{item.label}</span>
              </span>
              {item.badge !== undefined && (
                <span
                  className={`rounded-full px-2 py-0.5 font-mono text-[11px] ${
                    active ? "bg-white/20 text-current dark:bg-black/15" : "bg-[var(--arc-accent-soft)] opacity-80"
                  }`}
                >
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="mt-auto space-y-3">
        <div className="rounded-2xl border border-[var(--arc-border)] bg-[var(--arc-surface)]/80 p-3.5 text-xs">
          <div className="flex items-center gap-1.5 font-semibold">
            <ShieldIcon className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
            <span>引擎状态</span>
          </div>
          {engineStatus ? (
            <dl data-testid="status" className="mt-2 space-y-1.5">
              <div className="flex justify-between gap-2">
                <dt className="opacity-65">未确认写入</dt>
                <dd className="font-medium">
                  {engineStatus.guardsActive ? "数据库已拦截" : "⚠ 未拦截"}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="opacity-65">内置 Skill</dt>
                <dd className="font-mono">{engineStatus.skills} 个</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="opacity-65">SQLite</dt>
                <dd className="font-mono">{engineStatus.sqlite}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="shrink-0 opacity-65">累计额度</dt>
                <dd className="text-right font-mono">
                  {engineStatus.quota.used.toLocaleString()} / {engineStatus.quota.cap.toLocaleString()}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="shrink-0 opacity-65">今日已用</dt>
                <dd className="text-right font-mono">
                  {engineStatus.quota.today.toLocaleString()} /{" "}
                  {(settings?.limits.day ?? 600_000).toLocaleString()}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="shrink-0 opacity-65">API 今日</dt>
                <dd className="text-right font-mono">
                  {formatCny(engineStatus.apiSpend.todayCny)} / ¥{(settings?.api.dayCny ?? 20).toFixed(2)}
                </dd>
              </div>
            </dl>
          ) : (
            <p data-testid="status" className="mt-2 leading-relaxed opacity-70">
              正在连接本地引擎…
            </p>
          )}
        </div>

        <p className="px-1 text-[11px] leading-relaxed opacity-55">
          AGPL-3.0-only · 写作 Skill 来自 InkOS（Narcooo）
        </p>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen px-4 py-4 md:px-6 md:py-5">
      <div className="mx-auto flex max-w-[1440px] gap-5">
        <aside className="arc-glass-regular sticky top-5 hidden h-[calc(100vh-2.5rem)] w-64 shrink-0 rounded-[24px] p-4 lg:block">
          {sidebarContent}
        </aside>

        {mobileNavOpen && (
          <div className="fixed inset-0 z-50 flex lg:hidden">
            <button
              type="button"
              aria-label="关闭导航抽屉"
              onClick={() => setMobileNavOpen(false)}
              className="fixed inset-0 bg-black/35"
            />
            <aside className="arc-glass-regular relative z-10 m-3 w-72 rounded-[24px] p-4">
              {sidebarContent}
            </aside>
          </div>
        )}

        <div className="flex min-w-0 flex-1 flex-col gap-4">
          <header className="arc-glass-capsule sticky top-4 z-30 flex items-center justify-between gap-3 px-3 py-2 md:px-4">
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label="打开导航菜单"
                onClick={() => setMobileNavOpen(true)}
                className="rounded-full p-2 hover:bg-[var(--arc-accent-soft)] lg:hidden"
              >
                <MenuIcon className="h-4 w-4" />
              </button>
              <div className="flex items-center gap-1 rounded-full p-0.5" role="tablist" aria-label="快捷切换视图">
                {navItems.map((item) => {
                  const active = activeView === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setActiveView(item.id)}
                      className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                        active ? "arc-glass-pill-active" : "opacity-80 hover:bg-[var(--arc-accent-soft)]"
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center gap-2">
              {engineStatus?.scripted && (
                <span className="rounded-full border border-amber-500/45 bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-800 dark:text-amber-200">
                  脚本模型 · 非真实写作
                </span>
              )}
              {activeBook && (
                <span className="hidden rounded-full border border-[var(--arc-border-strong)] px-2.5 py-1 font-mono text-[11px] opacity-80 sm:inline-block">
                  《{activeBook.title}》 r{activeBook.revision}
                </span>
              )}
              <button
                type="button"
                aria-label={dark ? "切换到亮色主题" : "切换到暗色主题"}
                aria-pressed={dark}
                onClick={() => setDark((d) => !d)}
                className="inline-flex items-center gap-1.5 rounded-full border border-[var(--arc-border-strong)] px-3 py-1.5 text-xs font-medium transition hover:bg-[var(--arc-accent-soft)]"
              >
                {dark ? <SunIcon className="h-3.5 w-3.5" /> : <MoonIcon className="h-3.5 w-3.5" />}
                <span className="hidden sm:inline">{dark ? "亮色" : "暗色"}</span>
              </button>
            </div>
          </header>

          {/* Scripted mode notice */}
          {engineStatus?.scripted && (
            <div
              role="status"
              className="arc-surface-card border-amber-500/45 bg-amber-500/10 px-5 py-3 text-xs text-amber-900 dark:text-amber-200"
            >
              <strong>脚本模型，不是真实写作</strong>：当前以 <code className="font-mono">ARC_NEXT_SCRIPTED=1</code> 启动，建书与写章均由内置脚本驱动，不消耗真实模型额度。
            </div>
          )}

          {/* Startup consistency problems banner */}
          {engineStatus && engineStatus.problems.length > 0 && (
            <div
              role="alert"
              className="arc-surface-card border-rose-500/55 bg-rose-500/10 px-5 py-4 text-sm"
            >
              <p className="font-semibold text-rose-700 dark:text-rose-300">
                启动一致性检查发现 {engineStatus.problems.length} 项异常，已停止写入保护数据
              </p>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-xs">
                {engineStatus.problems.map((p, i) => (
                  <li key={i}>{p}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Feedback / HUMAN_EDITED / STALE Citations Banner */}
          {feedback && (
            <div
              role={feedback.tone === "error" ? "alert" : "status"}
              className={`arc-surface-card space-y-3 px-4 py-3.5 text-sm ${
                feedback.tone === "error"
                  ? "border-rose-500/45 bg-rose-500/8"
                  : "border-emerald-500/40 bg-emerald-500/8"
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p
                    className={`font-semibold ${
                      feedback.tone === "error"
                        ? "text-rose-700 dark:text-rose-300"
                        : "text-emerald-800 dark:text-emerald-200"
                    }`}
                  >
                    {feedback.tone === "error" ? `[${feedback.code}] ` : ""}
                    {feedback.title}
                  </p>
                  <p className="mt-0.5 text-xs opacity-85">{feedback.detail}</p>
                  {feedback.tone === "error" && feedback.problems && (
                    <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-xs opacity-85">
                      {feedback.problems.map((p, i) => (
                        <li key={i}>{p}</li>
                      ))}
                    </ul>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setFeedback(null)}
                  className="rounded-full border border-[var(--arc-border-strong)] px-2.5 py-1 text-xs font-medium hover:bg-[var(--arc-accent-soft)]"
                >
                  关闭
                </button>
              </div>

              {/* Rule 3 (R1): HUMAN_EDITED side-by-side comparison, NO force override */}
              {feedback.tone === "error" && feedback.humanEdited && (
                <div className="grid grid-cols-1 gap-3 border-t border-rose-500/20 pt-3 md:grid-cols-2">
                  <div className="rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] p-3 text-xs leading-6 whitespace-pre-wrap">
                    <p className="mb-1 font-semibold opacity-75">提案提交时的正文（committed）</p>
                    {feedback.humanEdited.committed}
                  </div>
                  <div className="rounded-xl border border-amber-500/40 bg-[var(--arc-surface)] p-3 text-xs leading-6 whitespace-pre-wrap">
                    <p className="mb-1 font-semibold text-amber-800 dark:text-amber-200">
                      你当前手改后的正文（current · 已保留）
                    </p>
                    {feedback.humanEdited.current}
                  </div>
                </div>
              )}

              {/* Rule 4 (R2): STALE with details.citations -> let author choose 仍然确认 */}
              {feedback.tone === "error" && feedback.staleCitations && feedback.staleProposal && (
                <div className="space-y-2.5 border-t border-rose-500/20 pt-3 text-xs">
                  <p className="font-semibold text-rose-700 dark:text-rose-300">
                    以下引用的依据在起草后已变动：
                  </p>
                  <ul className="list-disc space-y-0.5 pl-5 opacity-90">
                    {feedback.staleCitations.map((c, idx) => (
                      <li key={idx}>
                        {c.label}
                        {c.usedVersion !== undefined && c.currentVersion !== undefined
                          ? `（v${c.usedVersion} → v${c.currentVersion}）`
                          : ""}
                      </li>
                    ))}
                  </ul>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        void handleConfirmProposal(
                          feedback.staleProposal!.proposalId,
                          feedback.staleProposal!.contentHash,
                          true,
                        )
                      }
                      className="arc-glass-pill-active rounded-full px-4 py-1.5 text-xs font-semibold"
                    >
                      仍然确认（接受过期引用）
                    </button>
                    <span className="opacity-70">或驳回本提案后重新生成该章。</span>
                  </div>
                </div>
              )}
              {/* R3: CONFLICT with blocking issues -> require written overrideReason */}
              {feedback.tone === "error" && feedback.blockingIssues && feedback.blockingProposal && (
                <div className="space-y-2.5 border-t border-rose-500/20 pt-3 text-xs">
                  <p className="font-semibold text-rose-700 dark:text-rose-300">
                    阻断级规则未通过（须填写放行理由，并随提案留档）：
                  </p>
                  <ul className="list-disc space-y-1 pl-5 opacity-90">
                    {feedback.blockingIssues.map((iss, idx) => (
                      <li key={idx}>
                        <span className="font-mono text-[10px]">[{iss.code}]</span> {iss.message}
                        {iss.fact ? `（依据：${iss.fact}）` : ""}
                      </li>
                    ))}
                  </ul>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={overrideReason}
                      onChange={(e) => setOverrideReason(e.target.value)}
                      placeholder="填写作者放行理由（1–500 字）…"
                      aria-label="阻断放行理由"
                      className="min-w-[14rem] flex-1 rounded-full border border-rose-500/40 bg-[var(--arc-surface)] px-3.5 py-1.5 text-xs outline-none focus:border-[var(--arc-focus)]"
                    />
                    <button
                      type="button"
                      disabled={!overrideReason.trim()}
                      onClick={() =>
                        void handleConfirmProposal(
                          feedback.blockingProposal!.proposalId,
                          feedback.blockingProposal!.contentHash,
                          undefined,
                          overrideReason.trim(),
                        )
                      }
                      className="arc-glass-pill-active rounded-full px-4 py-1.5 text-xs font-semibold disabled:opacity-45"
                    >
                      附原因放行并确认
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          <main className="min-w-0 flex-1 pb-8">
            {activeView === "new-book" ? (
              <NewBookPanel
                scripted={Boolean(engineStatus?.scripted)}
                onStartFoundationBook={handleStartFoundationBook}
                onCreateBookWithFoundation={handleCreateBookWithFoundation}
              />
            ) : activeView === "eval" ? (
              <EvalPanel
                casesInfo={evalCases}
                runs={evalRuns}
                selectedRunId={selectedEvalRunId}
                selectedRunDetail={selectedEvalDetail}
                loadingRunDetail={loadingEvalDetail}
                tuningVersions={tuningVersions}
                keyStatus={keyStatus}
                onSelectRun={setSelectedEvalRunId}
                onStartEval={handleStartEval}
                onStopEval={handleStopEval}
                onStartImprove={handleStartImprove}
                onDecideTuning={handleDecideTuning}
                onRollbackTuning={handleRollbackTuning}
              />
            ) : activeView === "judge" ? (
              <JudgePanel
                data={judgeData}
                chapters={chapters}
                loadSampleText={handleLoadJudgeText}
                loadChapterForSample={handleLoadChapterForSample}
                onAddSample={handleAddJudgeSample}
                onLabelSample={handleLabelJudgeSample}
                onRunJudge={handleRunJudge}
              />
            ) : activeView === "settings" ? (
              <SettingsPanel
                engineStatus={engineStatus}
                settings={settings}
                keyStatus={keyStatus}
                keyTestResults={keyTestResults}
                preferences={preferences}
                onSaveSettings={handleSaveSettings}
                onSaveKey={handleSaveKey}
                onRemoveKey={handleRemoveKey}
                onTestKey={handleTestKey}
                onDecidePreference={handleDecidePreference}
                onAddPreference={handleAddPreference}
              />
            ) : !activeBook ? (
              <section className="arc-surface-card p-10 text-center">
                <h2 className="text-xl font-semibold tracking-tight">开始你的第一本书</h2>
                <p className="mt-2 text-sm opacity-75">
                  前往「新建书」启动建书任务，或在左侧快速创建空书目，即可体验建书 → 写章 → 核验 → 确认落盘全闭环。
                </p>
                <div className="mt-6 flex justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => setActiveView("new-book")}
                    className="arc-glass-pill-active rounded-full px-5 py-2 text-sm font-semibold"
                  >
                    前往新建书
                  </button>
                </div>
              </section>
            ) : (
              <>
                {activeView === "proposals" && (
                  <ProposalPanel
                    bookTitle={activeBook.title}
                    currentRevision={activeBook.revision}
                    proposals={proposals}
                    commits={commits}
                    entities={entities}
                    chapters={chapters}
                    jobs={jobs}
                    selectedJobId={selectedJobId}
                    selectedJobDetail={selectedJobDetail}
                    loadingJobDetail={loadingJobDetail}
                    selectedProposalId={selectedProposalId}
                    selectedDetail={selectedProposalDetail}
                    loadingDetail={loadingProposalDetail}
                    defaultLanguage={settings?.language ?? DEFAULT_SETTINGS.language}
                    onSelectJob={setSelectedJobId}
                    onStartChapter={handleStartChapterJob}
                    onResumeJob={handleResumeJob}
                    onStopJob={handleStopJob}
                    onDiscardJob={handleDiscardJob}
                    onOpenTrace={handleOpenTrace}
                    onSelectProposal={setSelectedProposalId}
                    onCreateProposal={handleCreateProposal}
                    onConfirm={handleConfirmProposal}
                    onReject={handleRejectProposal}
                    onRefresh={handleRefreshProposal}
                    onUndo={handleUndoCommit}
                  />
                )}
                {activeView === "truth" && (
                  <TruthPanel
                    bookId={activeBook.id}
                    bookTitle={activeBook.title}
                    currentRevision={activeBook.revision}
                    viewingRevision={viewingRevision}
                    entities={entities}
                    references={references}
                    onSelectRevision={handleSelectRevision}
                    loadHistory={handleLoadFactHistory}
                    loadReference={handleLoadReference}
                    onSaveReference={handleSaveReference}
                    onRemoveReference={handleRemoveReference}
                  />
                )}
                {activeView === "chapters" && (
                  <ChaptersPanel
                    bookTitle={activeBook.title}
                    chapters={chapters}
                    affectedChapters={affectedChapters}
                    selectedChapter={selectedChapterDetail}
                    loading={loadingChapterDetail}
                    onSelectChapter={setSelectedChapterNum}
                    onSaveEdit={handleSaveChapterEdit}
                    onReplayChapter={handleReplayChapter}
                  />
                )}
                {activeView === "trace" && (
                  <TracePanel
                    bookTitle={activeBook.title}
                    jobs={jobs}
                    selectedJobId={selectedJobId}
                    selectedJobDetail={selectedJobDetail}
                    loading={loadingJobDetail}
                    onSelectJob={setSelectedJobId}
                  />
                )}
              </>
            )}
          </main>
        </div>
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
