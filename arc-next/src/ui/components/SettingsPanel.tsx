import { useEffect, useState } from "react";
import type { PreferenceRule, Settings } from "../../shared/domain.ts";
import type { EngineStatus, PreferenceItem } from "../lib/arc-client.ts";
import { PreferencesPanel } from "./PreferencesPanel.tsx";

interface SettingsPanelProps {
  engineStatus: EngineStatus | null;
  settings: Settings | null;
  preferences: PreferenceItem[];
  onSaveSettings: (next: Settings) => Promise<boolean>;
  onDecidePreference: (id: number, decision: "confirm" | "reject") => Promise<void>;
  onAddPreference: (rule: PreferenceRule) => Promise<boolean>;
}

export function quotaPercent(used: number, cap: number): number {
  if (cap <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((used / cap) * 1000) / 10));
}

export function SettingsPanel({
  engineStatus,
  settings,
  preferences,
  onSaveSettings,
  onDecidePreference,
  onAddPreference,
}: SettingsPanelProps) {
  const [backend, setBackend] = useState<Settings["backend"]>("claude");
  const [effort, setEffort] = useState<Settings["effort"]>("medium");
  const [callLimit, setCallLimit] = useState("150000");
  const [jobLimit, setJobLimit] = useState("250000");
  const [dayLimit, setDayLimit] = useState("600000");
  const [contextTokens, setContextTokens] = useState("14000");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!settings) return;
    setBackend(settings.backend);
    setEffort(settings.effort);
    setCallLimit(String(settings.limits.call));
    setJobLimit(String(settings.limits.job));
    setDayLimit(String(settings.limits.day));
    setContextTokens(String(settings.contextTokens));
  }, [settings]);

  const totalPct = engineStatus ? quotaPercent(engineStatus.quota.used, engineStatus.quota.cap) : 0;
  const dayCap = settings?.limits.day ?? 600_000;
  const todayPct = engineStatus ? quotaPercent(engineStatus.quota.today, dayCap) : 0;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const next: Settings = {
      backend,
      effort,
      limits: {
        call: Number(callLimit),
        job: Number(jobLimit),
        day: Number(dayLimit),
      },
      contextTokens: Number(contextTokens),
    };
    setSaving(true);
    try {
      await onSaveSettings(next);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-label="设置：后端、预算与作者偏好" className="space-y-4">
      <div className="arc-surface-card p-5">
        <p className="text-xs font-medium tracking-wide uppercase opacity-60">
          设置 · settings.get / settings.set · 跨书偏好
        </p>
        <h2 className="mt-1 text-xl font-semibold tracking-tight">
          模型后端、三级 Token 预算与作者偏好
        </h2>
        <p className="mt-1 text-sm opacity-75">
          后端仅由你在此手动切换，失败时绝不自动切换；预算只计 token 不折算费用，调用前预估超限直接拦截。
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="arc-surface-card space-y-4 p-5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold tracking-tight">额度账本与引擎守卫（实时）</h3>
            <span className="rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-800 dark:text-emerald-200">
              engine.status
            </span>
          </div>

          {engineStatus ? (
            <div className="space-y-4">
              <div>
                <div className="flex items-baseline justify-between text-xs">
                  <span className="opacity-70">累计试写额度（quota.used / cap）</span>
                  <span className="font-mono font-semibold">
                    {engineStatus.quota.used.toLocaleString()} / {engineStatus.quota.cap.toLocaleString()} token（{totalPct}%）
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-label="累计试写额度进度"
                  aria-valuenow={engineStatus.quota.used}
                  aria-valuemin={0}
                  aria-valuemax={engineStatus.quota.cap}
                  className="mt-1.5 h-2 overflow-hidden rounded-full bg-[var(--arc-accent-soft)]"
                >
                  <div
                    className="h-full rounded-full bg-emerald-600 transition-all dark:bg-emerald-400"
                    style={{ width: `${totalPct}%` }}
                  />
                </div>
              </div>

              <div>
                <div className="flex items-baseline justify-between text-xs">
                  <span className="opacity-70">今日已用 / 当日上限（today / limits.day）</span>
                  <span className="font-mono font-semibold">
                    {engineStatus.quota.today.toLocaleString()} / {dayCap.toLocaleString()} token（{todayPct}%）
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-label="今日预算进度"
                  aria-valuenow={engineStatus.quota.today}
                  aria-valuemin={0}
                  aria-valuemax={dayCap}
                  className="mt-1.5 h-2 overflow-hidden rounded-full bg-[var(--arc-accent-soft)]"
                >
                  <div
                    className="h-full rounded-full bg-sky-600 transition-all dark:bg-sky-400"
                    style={{ width: `${todayPct}%` }}
                  />
                </div>
              </div>

              <dl className="arc-surface-subtle grid grid-cols-2 gap-3 p-3.5 text-xs">
                <div>
                  <dt className="opacity-65">数据库写入守卫</dt>
                  <dd className="mt-0.5 font-semibold">
                    {engineStatus.guardsActive ? "已启用（数据库触发器）" : "⚠ 未启用"}
                  </dd>
                </div>
                <div>
                  <dt className="opacity-65">内置 Skill 校验</dt>
                  <dd className="mt-0.5 font-mono font-semibold">{engineStatus.skills} 个 · 哈希一致</dd>
                </div>
                <div>
                  <dt className="opacity-65">SQLite / Node</dt>
                  <dd className="mt-0.5 font-mono">
                    {engineStatus.sqlite} / {engineStatus.node}
                  </dd>
                </div>
                <div>
                  <dt className="opacity-65">运行模式</dt>
                  <dd className="mt-0.5 font-semibold">
                    {engineStatus.scripted ? "脚本模型（非真实写作）" : "真实模型后端"}
                  </dd>
                </div>
              </dl>
            </div>
          ) : (
            <p className="text-xs opacity-65">正在读取本地引擎状态…</p>
          )}
        </div>

        <form onSubmit={handleSubmit} className="arc-surface-card space-y-4 p-5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold tracking-tight">后端与三级预算上限（settings.set）</h3>
            <span className="rounded-full border border-[var(--arc-border-strong)] px-2.5 py-0.5 text-[11px] opacity-75">
              仅作者可改
            </span>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="text-xs opacity-75">模型后端（手动切换）</span>
              <select
                aria-label="模型后端"
                value={backend}
                onChange={(e) => setBackend(e.target.value as Settings["backend"])}
                className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface-subtle)] px-3 py-2 text-xs font-medium"
              >
                <option value="claude">claude CLI</option>
                <option value="agy">agy CLI</option>
              </select>
            </label>
            <label className="block">
              <span className="text-xs opacity-75">推理强度</span>
              <select
                aria-label="推理强度"
                value={effort}
                onChange={(e) => setEffort(e.target.value as Settings["effort"])}
                className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface-subtle)] px-3 py-2 text-xs font-medium"
              >
                <option value="low">low</option>
                <option value="medium">medium</option>
                <option value="high">high</option>
              </select>
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="text-xs opacity-75">单次调用上限（token）</span>
              <input
                type="number"
                required
                min={5000}
                max={400000}
                value={callLimit}
                onChange={(e) => setCallLimit(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface-subtle)] px-3 py-1.5 font-mono text-xs"
              />
            </label>
            <label className="block">
              <span className="text-xs opacity-75">单任务上限（token）</span>
              <input
                type="number"
                required
                min={10000}
                max={1000000}
                value={jobLimit}
                onChange={(e) => setJobLimit(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface-subtle)] px-3 py-1.5 font-mono text-xs"
              />
            </label>
            <label className="block">
              <span className="text-xs opacity-75">当日预算上限（token）</span>
              <input
                type="number"
                required
                min={10000}
                max={2000000}
                value={dayLimit}
                onChange={(e) => setDayLimit(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface-subtle)] px-3 py-1.5 font-mono text-xs"
              />
            </label>
            <label className="block">
              <span className="text-xs opacity-75">上下文窗口预算（token）</span>
              <input
                type="number"
                required
                min={2000}
                max={60000}
                value={contextTokens}
                onChange={(e) => setContextTokens(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface-subtle)] px-3 py-1.5 font-mono text-xs"
              />
            </label>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="arc-glass-pill-active rounded-full px-5 py-2 text-xs font-semibold transition hover:opacity-90 disabled:opacity-45"
            >
              {saving ? "保存中…" : "保存运行设置"}
            </button>
          </div>
        </form>
      </div>

      <PreferencesPanel
        preferences={preferences}
        onDecide={onDecidePreference}
        onAdd={onAddPreference}
      />
    </section>
  );
}
