import { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import type { ArcApi, Output } from "../shared/ipc.ts";
import {
  ArcLogo,
  MenuIcon,
  MoonIcon,
  PreferenceIcon,
  ProposalIcon,
  ShieldIcon,
  SunIcon,
  TruthIcon,
} from "./components/ArcIcons.tsx";
import { PreferencesPanel } from "./components/PreferencesPanel.tsx";
import { ProposalPanel } from "./components/ProposalPanel.tsx";
import { TruthPanel } from "./components/TruthPanel.tsx";
import {
  createMockR1Client,
  formatR1Error,
  type ApproveOptions,
  type R1Snapshot,
} from "./lib/r1-client.ts";
import "./main.css";

declare global {
  interface Window {
    arc: ArcApi;
  }
}

type ActiveView = "proposals" | "truth" | "preferences";

interface FeedbackBanner {
  tone: "error" | "success";
  code?: string;
  title: string;
  detail: string;
}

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
  if (tab === "truth" || tab === "preferences" || tab === "proposals") return tab;
  return "proposals";
}

function App() {
  const client = useMemo(() => createMockR1Client(), []);
  const [snapshot, setSnapshot] = useState<R1Snapshot>(() => client.getSnapshot());
  const [activeView, setActiveView] = useState<ActiveView>(getInitialView);
  const [dark, setDark] = useState<boolean>(getInitialDark);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [feedback, setFeedback] = useState<FeedbackBanner | null>(null);

  const [engineStatus, setEngineStatus] = useState<Output<"engine.status"> | null>(null);
  const [engineError, setEngineError] = useState<string | null>(null);
  const bridge = typeof window !== "undefined" ? (window as { arc?: ArcApi }).arc : undefined;
  const hasElectronBridge = typeof bridge?.request === "function";

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);

  useEffect(() => {
    if (!bridge?.request) return;
    let cancelled = false;
    bridge
      .request("engine.status", {})
      .then((res) => {
        if (cancelled) return;
        if (res.ok) setEngineStatus(res.value);
        else setEngineError(`${res.error.code}: ${res.error.message}`);
      })
      .catch((err: unknown) => {
        if (!cancelled) setEngineError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [bridge]);

  const pendingProposals = snapshot.proposals.filter((p) => p.status === "awaiting_author").length;
  const candidatePreferences = snapshot.preferences.filter((p) => p.status === "candidate").length;

  function handleApprove(id: string, options?: ApproveOptions) {
    try {
      const next = client.approveProposal(id, options);
      setSnapshot(next);
      setFeedback({
        tone: "success",
        title: `已确认提案 ${id} 并写入真相库`,
        detail: `真相基线已原子推进至 r${next.book.currentRevision}，关联实体版本已追加。`,
      });
    } catch (err) {
      const formatted = formatR1Error(err);
      setFeedback({ tone: "error", ...formatted });
    }
  }

  function handleReject(id: string, note?: string) {
    try {
      const next = client.rejectProposal(id, note ? { note } : undefined);
      setSnapshot(next);
      setFeedback({
        tone: "success",
        title: `已拒绝提案 ${id}`,
        detail: "该提案已归档为已拒绝，真相库未发生任何修改。",
      });
    } catch (err) {
      const formatted = formatR1Error(err);
      setFeedback({ tone: "error", ...formatted });
    }
  }

  function handleRevert(id: string) {
    try {
      const next = client.revertProposal(id);
      setSnapshot(next);
      setFeedback({
        tone: "success",
        title: `已撤销提交 ${id}`,
        detail: `真相基线已安全回滚至 r${next.book.currentRevision}，受影响实体已恢复上一版本。`,
      });
    } catch (err) {
      const formatted = formatR1Error(err);
      setFeedback({ tone: "error", ...formatted });
    }
  }

  function handleDecidePreference(id: string, decision: "confirm" | "reject") {
    try {
      const next = client.decidePreference(id, decision);
      setSnapshot(next);
      setFeedback({
        tone: "success",
        title: decision === "confirm" ? "作者偏好已确认生效" : "已忽略该条偏好候选",
        detail: "仅更新项目级作者偏好，单书故事真相基线保持不变。",
      });
    } catch (err) {
      const formatted = formatR1Error(err);
      setFeedback({ tone: "error", ...formatted });
    }
  }

  function handleResetMock() {
    setSnapshot(client.resetMock());
    setFeedback({
      tone: "success",
      title: "已重置 Mock 联调数据",
      detail: "提案、真相版本与偏好候选均已恢复初始示例状态。",
    });
  }

  const navItems: Array<{
    id: ActiveView;
    label: string;
    badge?: number;
    icon: typeof ProposalIcon;
  }> = [
    { id: "proposals", label: "提案决策", badge: pendingProposals, icon: ProposalIcon },
    { id: "truth", label: "事实浏览", badge: snapshot.entities.length, icon: TruthIcon },
    { id: "preferences", label: "作者偏好", badge: candidatePreferences, icon: PreferenceIcon },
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
          <p className="truncate text-xs opacity-65">《{snapshot.book.title}》 · r{snapshot.book.currentRevision}</p>
        </div>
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
                active
                  ? "arc-glass-pill-active"
                  : "hover:bg-[var(--arc-accent-soft)]"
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
            <span>R0 引擎状态</span>
          </div>
          {engineError ? (
            <p role="alert" className="mt-2 text-rose-600 dark:text-rose-400">
              引擎不可用：{engineError}
            </p>
          ) : engineStatus ? (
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
              {hasElectronBridge
                ? "正在连接本地引擎…"
                : "浏览器预览模式（无 Electron Preload，使用 Mock 数据展示）"}
            </p>
          )}
        </div>

        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-3 text-[11px] leading-relaxed">
          <p className="font-semibold text-amber-800 dark:text-amber-200">
            Mock 联调模式 · 待接 R1 IPC
          </p>
          <p className="mt-0.5 opacity-80">
            提案 / 事实 / 偏好当前由渲染层 Mock 驱动，待引擎侧开放 R1 IPC 后替换数据源。
          </p>
          <button
            type="button"
            onClick={handleResetMock}
            className="mt-2 rounded-full border border-amber-600/35 px-2.5 py-1 text-[11px] font-medium hover:bg-amber-500/15"
          >
            重置示例状态
          </button>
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
        {/* Desktop Floating Liquid Glass Sidebar */}
        <aside className="arc-glass-regular sticky top-5 hidden h-[calc(100vh-2.5rem)] w-64 shrink-0 rounded-[24px] p-4 lg:block">
          {sidebarContent}
        </aside>

        {/* Mobile Slide-Over Drawer */}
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

        {/* Main Column */}
        <div className="flex min-w-0 flex-1 flex-col gap-4">
          {/* Floating Liquid Glass Top Capsule Bar */}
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
              <span className="hidden rounded-full border border-amber-500/35 bg-amber-500/12 px-2.5 py-1 text-[11px] font-medium text-amber-800 sm:inline-block dark:text-amber-200">
                Mock 联调 · 待接 IPC
              </span>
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

          {/* Accessible Feedback Banner */}
          {feedback && (
            <div
              role={feedback.tone === "error" ? "alert" : "status"}
              className={`arc-surface-card flex flex-wrap items-start justify-between gap-3 px-4 py-3 text-sm ${
                feedback.tone === "error"
                  ? "border-rose-500/45 bg-rose-500/8"
                  : "border-emerald-500/40 bg-emerald-500/8"
              }`}
            >
              <div>
                <p
                  className={`font-semibold ${
                    feedback.tone === "error"
                      ? "text-rose-700 dark:text-rose-300"
                      : "text-emerald-800 dark:text-emerald-200"
                  }`}
                >
                  {feedback.code ? `[${feedback.code}] ` : ""}
                  {feedback.title}
                </p>
                <p className="mt-0.5 text-xs opacity-85">{feedback.detail}</p>
              </div>
              <button
                type="button"
                onClick={() => setFeedback(null)}
                className="rounded-full border border-[var(--arc-border-strong)] px-2.5 py-1 text-xs font-medium hover:bg-[var(--arc-accent-soft)]"
              >
                关闭
              </button>
            </div>
          )}

          {/* Content Area (Opaque High-Contrast Surfaces) */}
          <main className="min-w-0 flex-1 pb-8">
            {activeView === "proposals" && (
              <ProposalPanel
                currentRevision={snapshot.book.currentRevision}
                proposals={snapshot.proposals}
                onApprove={handleApprove}
                onReject={handleReject}
                onRevert={handleRevert}
              />
            )}
            {activeView === "truth" && (
              <TruthPanel
                bookTitle={snapshot.book.title}
                currentRevision={snapshot.book.currentRevision}
                entities={snapshot.entities}
              />
            )}
            {activeView === "preferences" && (
              <PreferencesPanel
                preferences={snapshot.preferences}
                onDecide={handleDecidePreference}
              />
            )}
          </main>
        </div>
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
