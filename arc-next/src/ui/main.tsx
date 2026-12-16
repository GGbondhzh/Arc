import { useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Kind, PreferenceRule, ProposalContent } from "../shared/domain.ts";
import type { ArcApi, Entity, Input, Method, Output } from "../shared/ipc.ts";
import {
  ArcLogo,
  ChapterIcon,
  MenuIcon,
  MoonIcon,
  PlusIcon,
  PreferenceIcon,
  ProposalIcon,
  ShieldIcon,
  SunIcon,
  TruthIcon,
} from "./components/ArcIcons.tsx";
import { ChaptersPanel } from "./components/ChaptersPanel.tsx";
import { NewBookPanel } from "./components/NewBookPanel.tsx";
import { ProposalPanel } from "./components/ProposalPanel.tsx";
import { SettingsPanel } from "./components/SettingsPanel.tsx";
import { TruthPanel } from "./components/TruthPanel.tsx";
import {
  formatArcError,
  type Book,
  type ChapterDetail,
  type ChapterListItem,
  type CommitItem,
  type EngineStatus,
  type FactHistoryItem,
  type FormattedError,
  type PreferenceItem,
  type ProposalDetail,
  type ProposalSummary,
} from "./lib/arc-client.ts";
import "./main.css";

declare global {
  interface Window {
    arc: ArcApi;
  }
}

type ActiveView = "proposals" | "new-book" | "chapters" | "truth" | "settings";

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

  const [engineStatus, setEngineStatus] = useState<EngineStatus | null>(null);
  const [books, setBooks] = useState<Book[]>([]);
  const [activeBookId, setActiveBookId] = useState<string>("");
  const [newBookTitle, setNewBookTitle] = useState("");
  const [creatingBook, setCreatingBook] = useState(false);

  const [entities, setEntities] = useState<Entity[]>([]);
  const [viewingRevision, setViewingRevision] = useState<number>(0);
  const [revisionPinned, setRevisionPinned] = useState(false);

  const [proposals, setProposals] = useState<ProposalSummary[]>([]);
  const [selectedProposalId, setSelectedProposalId] = useState<string>("");
  const [selectedProposalDetail, setSelectedProposalDetail] = useState<ProposalDetail | null>(null);
  const [loadingProposalDetail, setLoadingProposalDetail] = useState(false);

  const [commits, setCommits] = useState<CommitItem[]>([]);

  const [chapters, setChapters] = useState<ChapterListItem[]>([]);
  const [selectedChapterNum, setSelectedChapterNum] = useState<number | null>(null);
  const [selectedChapterDetail, setSelectedChapterDetail] = useState<ChapterDetail | null>(null);
  const [loadingChapterDetail, setLoadingChapterDetail] = useState(false);

  const [preferences, setPreferences] = useState<PreferenceItem[]>([]);

  const bridge = typeof window !== "undefined" ? (window as { arc?: ArcApi }).arc : undefined;
  const activeBook = books.find((b) => b.id === activeBookId) ?? null;

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);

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
        setSelectedProposalId((prev) =>
          prev && pList.some((p) => p.id === prev) ? prev : (pList[0]?.id ?? ""),
        );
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
        setSelectedChapterNum(null);
        setSelectedChapterDetail(null);
        return;
      }
      const list = await callEngine("chapters.list", { bookId });
      if (list) {
        setChapters(list);
        setSelectedChapterNum((prev) =>
          prev !== null && list.some((c) => c.number === prev) ? prev : (list[0]?.number ?? null),
        );
      }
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
        loadProposalsAndCommits(bookId),
        loadChapters(bookId),
      ]);
    },
    [loadBooks, loadFacts, loadProposalsAndCommits, loadChapters],
  );

  // Initial load
  useEffect(() => {
    void loadEngineStatus();
    void loadBooks();
    void loadPreferences();
  }, [loadEngineStatus, loadBooks, loadPreferences]);

  // Reload per-book views when active book changes
  useEffect(() => {
    setRevisionPinned(false);
    if (!activeBookId) {
      setEntities([]);
      setProposals([]);
      setCommits([]);
      setChapters([]);
      setSelectedProposalId("");
      setSelectedProposalDetail(null);
      setSelectedChapterNum(null);
      setSelectedChapterDetail(null);
      return;
    }
    void loadFacts(activeBookId);
    void loadProposalsAndCommits(activeBookId);
    void loadChapters(activeBookId);
  }, [activeBookId, loadFacts, loadProposalsAndCommits, loadChapters]);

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

  // Subscribe to real engine onChange events
  useEffect(() => {
    if (!bridge?.onChange) return;
    return bridge.onChange((event) => {
      if (event.topic === "engine") void loadEngineStatus();
      if (event.topic === "books") void loadBooks();
      if (event.topic === "preferences") void loadPreferences();
      if (activeBookId && (!event.bookId || event.bookId === activeBookId)) {
        if (event.topic === "facts" && !revisionPinned) void loadFacts(activeBookId);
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
    selectedProposalId,
    selectedChapterNum,
    loadEngineStatus,
    loadBooks,
    loadPreferences,
    loadFacts,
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

  async function handleConfirmProposal(proposalId: string, contentHash: string) {
    if (!bridge?.request || !activeBookId) return;
    const res = await bridge.request("proposals.confirm", { proposalId, contentHash });
    if (res.ok) {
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
              R1
            </span>
          </div>
          <p className="truncate text-xs opacity-65">
            {activeBook ? `《${activeBook.title}》 · r${activeBook.revision}` : "尚未创建书目"}
          </p>
        </div>
      </div>

      {/* Book Switcher & Create */}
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
            placeholder="新书名…"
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
                <dt className="opacity-65">试写额度</dt>
                <dd className="font-mono">
                  {engineStatus.quota.used.toLocaleString()} / {engineStatus.quota.cap.toLocaleString()}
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

          {/* Rule 7: Prominent non-dismissible startup consistency problems banner */}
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

          {/* Feedback & HUMAN_EDITED Banner */}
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

              {/* Rule 3: HUMAN_EDITED side-by-side comparison, NO force override */}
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
            </div>
          )}

          <main className="min-w-0 flex-1 pb-8">
            {activeView === "new-book" ? (
              <NewBookPanel onCreateBookWithFoundation={handleCreateBookWithFoundation} />
            ) : activeView === "settings" ? (
              <SettingsPanel
                engineStatus={engineStatus}
                preferences={preferences}
                onDecidePreference={handleDecidePreference}
                onAddPreference={handleAddPreference}
              />
            ) : !activeBook ? (
              <section className="arc-surface-card p-10 text-center">
                <h2 className="text-xl font-semibold tracking-tight">开始你的第一本书</h2>
                <p className="mt-2 text-sm opacity-75">
                  在左侧边栏输入书名点击「建书」，或在下方直接创建新书目，即可体验提案确认、真相版本与安全撤销闭环。
                </p>
                <form
                  onSubmit={handleCreateBook}
                  className="mx-auto mt-6 flex max-w-md items-center gap-2"
                >
                  <input
                    type="text"
                    value={newBookTitle}
                    onChange={(e) => setNewBookTitle(e.target.value)}
                    placeholder="输入书名，例如：青铜潮汐"
                    className="flex-1 rounded-full border border-[var(--arc-border-strong)] bg-[var(--arc-surface-subtle)] px-4 py-2 text-sm outline-none focus:border-[var(--arc-focus)]"
                  />
                  <button
                    type="submit"
                    disabled={creatingBook || !newBookTitle.trim()}
                    className="arc-glass-pill-active rounded-full px-5 py-2 text-sm font-semibold disabled:opacity-45"
                  >
                    新建书目
                  </button>
                </form>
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
                    selectedProposalId={selectedProposalId}
                    selectedDetail={selectedProposalDetail}
                    loadingDetail={loadingProposalDetail}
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
                    bookTitle={activeBook.title}
                    currentRevision={activeBook.revision}
                    viewingRevision={viewingRevision}
                    entities={entities}
                    onSelectRevision={handleSelectRevision}
                    loadHistory={handleLoadFactHistory}
                  />
                )}
                {activeView === "chapters" && (
                  <ChaptersPanel
                    bookTitle={activeBook.title}
                    chapters={chapters}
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

createRoot(document.getElementById("root")!).render(<App />);
