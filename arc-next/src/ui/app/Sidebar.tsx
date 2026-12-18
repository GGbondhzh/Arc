import type { Settings } from "../../shared/domain.ts";
import { ArcLogo } from "../components/ArcIcons.tsx";
import { formatSpend } from "../lib/format.ts";
import type { Book, EngineStatus } from "../lib/types.ts";
import type { PageDef, PageId } from "./pages.ts";

const NEW_BOOK_OPTION = "__new__";

export interface NavItem extends PageDef {
  badge?: number | undefined;
  attention?: boolean | undefined;
}

interface SidebarProps {
  books: Book[];
  activeBookId: string;
  activeView: PageId;
  navItems: NavItem[];
  engineStatus: EngineStatus | null;
  settings: Settings | null;
  onSelectBook: (bookId: string) => void;
  onNavigate: (view: PageId) => void;
  onOpenAbout: () => void;
}

export function usagePercent(engineStatus: EngineStatus | null, settings: Settings | null): number | null {
  if (!engineStatus) return null;
  const dayTokens = settings?.limits.day ?? 0;
  const dayCny = settings?.api.dayCny ?? 0;
  const tokenShare = dayTokens > 0 ? engineStatus.quota.today / dayTokens : 0;
  const cnyShare = dayCny > 0 ? engineStatus.apiSpend.todayCny / dayCny : 0;
  return Math.min(100, Math.round(Math.max(tokenShare, cnyShare) * 100));
}

export function Sidebar({
  books,
  activeBookId,
  activeView,
  navItems,
  engineStatus,
  settings,
  onSelectBook,
  onNavigate,
  onOpenAbout,
}: SidebarProps) {
  const usage = usagePercent(engineStatus, settings);

  const renderItem = (item: NavItem) => {
    const Icon = item.icon;
    const active = activeView === item.id;
    return (
      <button
        key={item.id}
        type="button"
        aria-current={active ? "page" : undefined}
        onClick={() => onNavigate(item.id as PageId)}
        className={`flex w-full items-center justify-between rounded-xl px-3.5 py-2.5 text-sm font-medium transition ${
          active ? "arc-glass-pill-active" : "hover:bg-[var(--arc-accent-soft)]"
        }`}
      >
        <span className="flex items-center gap-2.5">
          <Icon className="h-4 w-4" />
          <span>{item.label}</span>
        </span>
        {item.attention && item.badge ? (
          <span className="rounded-full bg-amber-400 px-2 py-0.5 text-[11px] font-semibold text-amber-950">
            {item.badge} 待看
          </span>
        ) : null}
      </button>
    );
  };

  return (
    <div className="flex h-full flex-col gap-5">
      <div className="flex items-center gap-3 px-1">
        <ArcLogo className="h-9 w-9 shrink-0" />
        <h1 className="truncate text-base font-semibold tracking-tight">Arc Next</h1>
      </div>

      <label className="block space-y-1.5 px-1">
        <span className="text-xs opacity-65">当前作品</span>
        <select
          aria-label="切换作品"
          value={books.length > 0 ? activeBookId : NEW_BOOK_OPTION}
          onChange={(e) => {
            if (e.target.value === NEW_BOOK_OPTION) onNavigate("new-book");
            else onSelectBook(e.target.value);
          }}
          className="w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-3 py-2 text-sm font-medium"
        >
          {books.map((b) => (
            <option key={b.id} value={b.id}>
              {b.title}
            </option>
          ))}
          <option value={NEW_BOOK_OPTION}>＋ 新建作品…</option>
        </select>
      </label>

      <nav aria-label="主导航" className="space-y-1">
        {navItems.map(renderItem)}
      </nav>

      <div className="mt-auto space-y-3 px-1 text-xs">
        {usage !== null ? (
          <div data-testid="status" className="space-y-1.5">
            <div className="flex justify-between opacity-75">
              <span>今日用量</span>
              <span>{usage}%</span>
            </div>
            <div
              className="h-1.5 rounded-full bg-[var(--arc-accent-soft)]"
              role="progressbar"
              aria-label="今日用量"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={usage}
            >
              <div
                className={`h-1.5 rounded-full ${usage >= 90 ? "bg-rose-500" : usage >= 70 ? "bg-amber-500" : "bg-emerald-600"}`}
                style={{ width: `${usage}%` }}
              />
            </div>
            {engineStatus && (
              <p className="opacity-60">
                今天用了 {formatSpend(engineStatus.quota.today, engineStatus.apiSpend.todayCny)}
              </p>
            )}
          </div>
        ) : (
          <p data-testid="status" className="opacity-65">
            正在启动…
          </p>
        )}

        <button type="button" onClick={onOpenAbout} className="underline-offset-2 opacity-60 hover:underline">
          关于 Arc Next
        </button>
      </div>
    </div>
  );
}
