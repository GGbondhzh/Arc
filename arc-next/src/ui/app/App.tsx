import { useCallback, useEffect, useState } from "react";
import {
  type ApiProvider,
  type BookCards,
  type BookOrigin,
  type Kind,
  type Language,
  type PreferenceRule,
  type ProposalContent,
  type Settings,
} from "../../shared/domain.ts";
import type { ArcApi, Entity, Input, Method, Output } from "../../shared/ipc.ts";
import { MenuIcon, MoonIcon, SunIcon } from "../components/ArcIcons.tsx";
import { ChaptersPanel } from "../pages/ChaptersPanel.tsx";
import { MarketPanel } from "../pages/MarketPanel.tsx";
import { WorksPanel } from "../pages/WorksPanel.tsx";
import { NewBookPanel } from "../pages/NewBookPanel.tsx";
import { ProposalPanel } from "../pages/ProposalPanel.tsx";
import { SettingsPanel } from "../pages/SettingsPanel.tsx";
import { TruthPanel } from "../pages/TruthPanel.tsx";
import type { AffectedChapter, Book, ChapterDetail, ChapterListItem, CommitItem, EngineStatus, FactHistoryItem, JobDetail, JobItem, KeyStatus, KeyTestResult, PreferenceItem, ProposalDetail, ProposalSummary, ReferenceDetail, ReferenceItem } from "../lib/types.ts";
import { API_PROVIDER_LABEL } from "../lib/labels.ts";
import { formatArcError } from "../lib/format.ts";
import { EngineNotices, FeedbackNotice, type FeedbackBanner } from "./Notices.tsx";
import { DEFAULT_PAGE, isPageId, PAGES, type PageId } from "./pages.ts";
import { Sidebar, type NavItem } from "./Sidebar.tsx";

type ActiveView = PageId;

const APP_VERSION = "0.0.1";


function getInitialDark(): boolean {
  if (typeof window === "undefined") return false;
  const params = new URLSearchParams(window.location.search);
  if (params.get("theme") === "dark") return true;
  if (params.get("theme") === "light") return false;
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
}

function getInitialView(): ActiveView {
  if (typeof window === "undefined") return DEFAULT_PAGE;
  const tab = new URLSearchParams(window.location.search).get("tab");
  return isPageId(tab) ? tab : DEFAULT_PAGE;
}

export function App() {
  const [activeView, setActiveView] = useState<ActiveView>(getInitialView);
  const [dark, setDark] = useState<boolean>(getInitialDark);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [feedback, setFeedback] = useState<FeedbackBanner | null>(null);

  const [engineStatus, setEngineStatus] = useState<EngineStatus | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [keyStatus, setKeyStatus] = useState<KeyStatus>({ deepseek: false, gemini: false });
  const [keyTestResults, setKeyTestResults] = useState<Partial<Record<ApiProvider, KeyTestResult>>>({});
  const [books, setBooks] = useState<Book[]>([]);
  const [activeBookId, setActiveBookId] = useState<string>("");

  const [entities, setEntities] = useState<Entity[]>([]);
  const [references, setReferences] = useState<ReferenceItem[]>([]);

  const [jobs, setJobs] = useState<JobItem[]>([]);
  const [selectedJobId, setSelectedJobId] = useState<string>("");
  const [selectedJobDetail, setSelectedJobDetail] = useState<JobDetail | null>(null);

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
  const [newBookDraft, setNewBookDraft] = useState<{ premise: string; cards: BookCards; at: number } | null>(null);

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
          title: "无法连接写作引擎",
          detail: "请在 Arc Next 桌面应用里打开。",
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

  const loadFacts = useCallback(
    async (bookId: string) => {
      if (!bookId) {
        setEntities([]);
        return;
      }
      const res = await callEngine("facts.list", { bookId });
      if (res) setEntities(res.entities);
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
      const detail = await callEngine("jobs.get", { jobId });
      if (detail) setSelectedJobDetail(detail);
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

  useEffect(() => {
    void loadEngineStatus();
    void loadSettings();
    void loadKeyStatus();
    void loadBooks();
    void loadPreferences();
  }, [loadEngineStatus, loadSettings, loadKeyStatus, loadBooks, loadPreferences]);

  useEffect(() => {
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

  useEffect(() => {
    void loadJobDetail(selectedJobId);
  }, [selectedJobId, loadJobDetail]);

  useEffect(() => {
    void loadProposalDetail(selectedProposalId);
  }, [selectedProposalId, loadProposalDetail]);

  useEffect(() => {
    if (!activeBookId || selectedChapterNum === null) {
      setSelectedChapterDetail(null);
      return;
    }
    void loadChapterDetail(activeBookId, selectedChapterNum);
  }, [activeBookId, selectedChapterNum, loadChapterDetail]);

  useEffect(() => {
    if (!bridge?.onChange) return;
    return bridge.onChange((event) => {
      if (event.topic === "engine") void loadEngineStatus();
      if (event.topic === "settings") void loadSettings();
      if (event.topic === "keys") void loadKeyStatus();
      if (event.topic === "books") void loadBooks();
      if (event.topic === "preferences") void loadPreferences();
      if (activeBookId && (!event.bookId || event.bookId === activeBookId)) {
        if (event.topic === "facts") void loadFacts(activeBookId);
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
    selectedJobId,
    selectedProposalId,
    selectedChapterNum,
    loadEngineStatus,
    loadSettings,
    loadKeyStatus,
    loadBooks,
    loadPreferences,
    loadFacts,
    loadReferences,
    loadJobs,
    loadJobDetail,
    loadProposalsAndCommits,
    loadProposalDetail,
    loadChapters,
    loadChapterDetail,
  ]);

  async function handleStartFoundationBook(
    title: string,
    premise: string,
    chaptersCount: number,
    cards: BookCards,
    origin: BookOrigin | null,
  ): Promise<boolean> {
    const created = await callEngine("books.create", { title });
    if (!created) return false;
    await loadBooks();
    setActiveBookId(created.id);
    if (origin && !(await callEngine("references.save", { bookId: created.id, title: `原作：${origin.title}`, text: origin.source }))) return false;

    const job = await callEngine("jobs.start", {
      bookId: created.id,
      spec: { kind: "foundation", premise, chapters: chaptersCount, ...(Object.keys(cards).length ? { cards } : {}), ...(origin ? { origin } : {}) },
    });
    if (!job) return false;

    await loadJobs(created.id);
    setSelectedJobId(job.id);
    setActiveView("proposals");
    setFeedback({
      tone: "success",
      title: `已创建《${created.title}》，正在搭建故事设定`,
      detail: "Arc 正在生成世界观、人物和伏笔，完成后会在“写作”页等你过目。",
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
          title: `已创建《${created.title}》`,
          detail: `初始设定共 ${prop.changes} 条，在“写作”页等你过目。`,
        });
        return true;
      }
    }

    setActiveView("proposals");
    setFeedback({
      tone: "success",
      title: `已创建《${created.title}》`,
      detail: "现在可以开始写第一章。",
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
        title: `开始写第 ${job.chapter ?? "下一"} 章`,
        detail: "写好后会在这里等你过目，期间可以关掉窗口。",
      });
    }
  }

  async function handleStartVolumeJob(volume: number, instruction: string) {
    if (!activeBookId) return;
    const job = await callEngine("jobs.start", { bookId: activeBookId, spec: { kind: "volume", volume, instruction } });
    if (job) {
      await loadJobs(activeBookId);
      setSelectedJobId(job.id);
      setFeedback({
        tone: "success",
        title: `开始排第 ${volume} 卷章纲`,
        detail: "排好后会在这里等你过目，确认后再逐章写。",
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
        title: "继续写作",
        detail: "已经完成的部分会直接沿用，不会重复收费。",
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
        title: "正在暂停",
        detail: "随时可以点“继续写”从暂停处接着写。",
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
        title: "已放弃这一章",
        detail: "故事设定没有任何改动，可以重新开始写。",
      });
    }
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
      await reloadBookData(activeBookId);
      await loadProposalDetail(proposalId);
      setFeedback({
        tone: "success",
        title: res.value.repeated
          ? "已经采用过了"
          : "已采用",
        detail: "章节和故事设定已更新。如果后悔，可以在“写作”页撤回。",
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
        title: `已放弃「${rejected.title}」`,
        detail: "故事设定没有任何改动。",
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
        title: `已按最新设定更新「${refreshed.title}」`,
        detail: "请再看一遍再决定是否采用。",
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
        title: "已撤回上次采用",
        detail: "章节和设定已恢复到之前的样子，历史记录仍然保留。",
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
        title: `已保存第 ${number} 章的修改`,
        detail: "你手改过的内容以后不会被撤回操作覆盖。",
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
      title: "设置已保存",
      detail: `每天最多花费 ¥${saved.api.dayCny}，下次写作开始生效。`,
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
      title: `已保存 ${API_PROVIDER_LABEL[provider]} 密钥`,
      detail: "密钥加密保存在这台电脑的钥匙串里。可以点“检测连接”确认能用。",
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
      title: `已删除 ${API_PROVIDER_LABEL[provider]} 密钥`,
      detail: "用到它的环节需要在高级选项里换成别的 AI。",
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
        title: decision === "confirm" ? "已采用这条偏好" : "已忽略这条建议",
        detail: "偏好对你所有作品生效，不会改动故事设定。",
      });
    }
  }

  async function handleAddPreference(rule: PreferenceRule): Promise<boolean> {
    const created = await callEngine("preferences.add", { rule });
    if (!created) return false;
    await loadPreferences();
    setFeedback({
      tone: "success",
      title: "已添加偏好",
      detail: "之后写作会遵守这条要求。",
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
      title: `已保存资料「${saved.title}」`,
      detail: "写作时会参考这份资料，但不会把它当成故事设定。",
    });
    return true;
  }

  async function handleRemoveReference(id: string): Promise<boolean> {
    const res = await callEngine("references.remove", { id });
    if (!res) return false;
    if (activeBookId) await loadReferences(activeBookId);
    setFeedback({
      tone: "success",
      title: "已删除资料",
      detail: "之后写作不会再参考它。",
    });
    return true;
  }

  const pendingProposals = proposals.filter((p) => p.status === "awaiting_author").length;
  const candidatePreferences = preferences.filter((p) => p.status === "candidate").length;

  const badges: Partial<Record<PageId, number>> = {
    proposals: pendingProposals,
    settings: candidatePreferences,
  };
  const attention: Partial<Record<PageId, boolean>> = {
    proposals: pendingProposals > 0,
    settings: candidatePreferences > 0,
  };
  const navItems: NavItem[] = PAGES
    .filter((page) => page.inNav)
    .map((page) => ({ ...page, badge: badges[page.id as PageId], attention: attention[page.id as PageId] }));

  useEffect(() => {
    if (feedback?.tone !== "success") return;
    const timer = window.setTimeout(() => setFeedback((current) => (current === feedback ? null : current)), 8000);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  function navigate(view: PageId) {
    setActiveView(view);
    setMobileNavOpen(false);
    setFeedback((current) => (current?.tone === "success" ? null : current));
  }

  function openAbout() {
    navigate("settings");
    window.setTimeout(() => document.getElementById("about-arc")?.scrollIntoView({ behavior: "smooth" }), 50);
  }

  const totalChars = chapters.reduce((sum, c) => sum + c.chars, 0);

  const sidebarContent = (
    <Sidebar
      books={books}
      activeBookId={activeBookId}
      activeView={activeView}
      navItems={navItems}
      engineStatus={engineStatus}
      settings={settings}
      onSelectBook={setActiveBookId}
      onNavigate={navigate}
      onOpenAbout={openAbout}
    />
  );

  return (
    <div className="min-h-screen px-4 py-4 md:px-6 md:py-5">
      <div className="mx-auto flex max-w-[1440px] gap-5">
        <aside className="arc-glass-regular sticky top-5 hidden h-[calc(100vh-2.5rem)] w-60 shrink-0 overflow-y-auto rounded-[22px] p-4 lg:block">
          {sidebarContent}
        </aside>

        {mobileNavOpen && (
          <div className="fixed inset-0 z-50 flex lg:hidden">
            <button
              type="button"
              aria-label="关闭菜单"
              onClick={() => setMobileNavOpen(false)}
              className="fixed inset-0 bg-black/35"
            />
            <aside className="arc-glass-regular relative z-10 m-3 w-72 overflow-y-auto rounded-[22px] p-4">
              {sidebarContent}
            </aside>
          </div>
        )}

        <div className="flex min-w-0 flex-1 flex-col gap-4">
          <header className="flex items-center justify-between gap-3 px-1 pt-1">
            <div className="flex min-w-0 items-center gap-2">
              <button
                type="button"
                aria-label="打开菜单"
                onClick={() => setMobileNavOpen(true)}
                className="rounded-full p-2 hover:bg-[var(--arc-accent-soft)] lg:hidden"
              >
                <MenuIcon className="h-4 w-4" />
              </button>
              {activeBook && (
                <div className="min-w-0">
                  <p className="truncate text-lg font-semibold tracking-tight">{activeBook.title}</p>
                  <p className="truncate text-xs opacity-65">
                    已写 {chapters.length} 章 · {totalChars.toLocaleString()} 字
                  </p>
                </div>
              )}
            </div>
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
          </header>

          <EngineNotices engineStatus={engineStatus} />

          {feedback && (
            <FeedbackNotice
              key={`${feedback.tone}:${feedback.title}`}
              feedback={feedback}
              onClose={() => setFeedback(null)}
              onConfirm={handleConfirmProposal}
            />
          )}

          <main className="min-w-0 flex-1 pb-8">
            {activeView === "market" ? (
              <MarketPanel
                activeBook={activeBook}
                settings={settings}
                onNewBookFromCards={(premise, cards) => { setNewBookDraft({ premise, cards, at: Date.now() }); navigate("new-book"); }}
                onReviewProposal={(bookId, proposalId) => { setActiveBookId(bookId); setSelectedProposalId(proposalId); navigate("proposals"); }}
              />
            ) : activeView === "works" ? (
              <WorksPanel
                activeBook={activeBook}
                settings={settings}
                onNewBookFromCards={(cards) => { setNewBookDraft({ premise: "", cards, at: Date.now() }); navigate("new-book"); }}
                onReviewProposal={(bookId, proposalId) => { setActiveBookId(bookId); setSelectedProposalId(proposalId); navigate("proposals"); }}
              />
            ) : activeView === "new-book" ? (
              <NewBookPanel
                key={newBookDraft?.at ?? 0}
                draft={newBookDraft}
                scripted={Boolean(engineStatus?.scripted)}
                onStartFoundationBook={handleStartFoundationBook}
                onCreateBookWithFoundation={handleCreateBookWithFoundation}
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
                version={APP_VERSION}
              />
            ) : !activeBook ? (
              <section className="arc-surface-card p-10 text-center">
                <h2 className="text-xl font-semibold tracking-tight">开始写你的第一部作品</h2>
                <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed opacity-75">
                  告诉 Arc 书名和故事梗概，它会先帮你搭好人物和世界设定，你过目满意后就可以一章一章往下写。
                </p>
                <div className="mt-6 flex justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => setActiveView("new-book")}
                    className="arc-glass-pill-active rounded-full px-5 py-2.5 text-sm font-semibold"
                  >
                    新建作品
                  </button>
                </div>
              </section>
            ) : (
              <>
                {activeView === "proposals" && (
                  <ProposalPanel
                    bookId={activeBook.id}
                    entities={entities}
                    proposals={proposals}
                    commits={commits}
                    jobs={jobs}
                    selectedJobId={selectedJobId}
                    selectedJobDetail={selectedJobDetail}
                    selectedProposalId={selectedProposalId}
                    selectedDetail={selectedProposalDetail}
                    loadingDetail={loadingProposalDetail}
                    onSelectJob={setSelectedJobId}
                    onStartChapter={handleStartChapterJob}
                    onStartVolume={handleStartVolumeJob}
                    onResumeJob={handleResumeJob}
                    onStopJob={handleStopJob}
                    onDiscardJob={handleDiscardJob}
                    onSelectProposal={setSelectedProposalId}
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
                    entities={entities}
                    references={references}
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
