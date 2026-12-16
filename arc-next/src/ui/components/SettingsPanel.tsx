import { useEffect, useState } from "react";
import {
  DEFAULT_SETTINGS,
  STAGES,
  type BackendName,
  type Language,
  type PreferenceRule,
  type Settings,
  type Stage,
} from "../../shared/domain.ts";
import {
  LANGUAGE_LABEL,
  STAGE_LABEL,
  type EngineStatus,
  type PreferenceItem,
} from "../lib/arc-client.ts";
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
  const [language, setLanguage] = useState<Language>(DEFAULT_SETTINGS.language);
  const [stages, setStages] = useState<Settings["stages"]>(() => structuredClone(DEFAULT_SETTINGS.stages));
  const [callLimit, setCallLimit] = useState(String(DEFAULT_SETTINGS.limits.call));
  const [jobLimit, setJobLimit] = useState(String(DEFAULT_SETTINGS.limits.job));
  const [dayLimit, setDayLimit] = useState(String(DEFAULT_SETTINGS.limits.day));
  const [contextTokens, setContextTokens] = useState(String(DEFAULT_SETTINGS.contextTokens));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!settings) return;
    setLanguage(settings.language);
    setStages(structuredClone(settings.stages));
    setCallLimit(String(settings.limits.call));
    setJobLimit(String(settings.limits.job));
    setDayLimit(String(settings.limits.day));
    setContextTokens(String(settings.contextTokens));
  }, [settings]);

  const totalPct = engineStatus ? quotaPercent(engineStatus.quota.used, engineStatus.quota.cap) : 0;
  const dayCap = settings?.limits.day ?? DEFAULT_SETTINGS.limits.day;
  const todayPct = engineStatus ? quotaPercent(engineStatus.quota.today, dayCap) : 0;

  function updateStage(
    stage: Stage,
    patch: Partial<{ backend: BackendName; effort: "low" | "medium" | "high" }>,
  ) {
    setStages((prev) => ({
      ...prev,
      [stage]: { ...prev[stage], ...patch },
    }));
  }

  function handleResetDefaults() {
    setLanguage(DEFAULT_SETTINGS.language);
    setStages(structuredClone(DEFAULT_SETTINGS.stages));
    setCallLimit(String(DEFAULT_SETTINGS.limits.call));
    setJobLimit(String(DEFAULT_SETTINGS.limits.job));
    setDayLimit(String(DEFAULT_SETTINGS.limits.day));
    setContextTokens(String(DEFAULT_SETTINGS.contextTokens));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const next: Settings = {
      language,
      stages,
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
    <section aria-label="设置：语言、分阶段模型、预算与作者偏好" className="space-y-4">
      <div className="arc-surface-card p-5">
        <p className="text-xs font-medium tracking-wide uppercase opacity-60">
          设置 · settings.get / settings.set · 跨书偏好
        </p>
        <h2 className="mt-1 text-xl font-semibold tracking-tight">
          写作语言、分阶段模型配置、三级预算与作者偏好
        </h2>
        <p className="mt-1 text-sm opacity-75">
          后端与思考档位仅由你在此手动调整，失败时绝不自动切换；预算只计 token 不折算费用，调用前预估超限直接拦截。
        </p>
      </div>

      {/* Live Quota & Engine Guards */}
      <div className="arc-surface-card space-y-4 p-5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold tracking-tight">额度账本与引擎守卫（实时）</h3>
          <span className="rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-800 dark:text-emerald-200">
            engine.status
          </span>
        </div>

        {engineStatus ? (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="space-y-3">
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

      {/* R3 Settings Form: Language + Per-Stage Model Table + Limits */}
      <form onSubmit={handleSubmit} className="arc-surface-card space-y-5 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold tracking-tight">写作语言、分阶段模型表与预算上限</h3>
            <p className="mt-0.5 text-xs opacity-70">
              默认分工：正文与规划类阶段用 <code className="font-mono">claude medium</code>，抽取/翻译/四路核验用{" "}
              <code className="font-mono">claude low</code>；新启动任务生效。
            </p>
          </div>
          <button
            type="button"
            onClick={handleResetDefaults}
            className="rounded-full border border-[var(--arc-border-strong)] px-3 py-1 text-xs font-medium hover:bg-[var(--arc-accent-soft)]"
          >
            恢复契约默认分工
          </button>
        </div>

        {/* 1. Writing Language Radio */}
        <fieldset className="space-y-2">
          <legend className="text-xs font-semibold tracking-wide uppercase opacity-65">
            默认写作语言（新建任务生效）
          </legend>
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
            {(["zh", "en-zh"] as const).map((lang) => {
              const selected = language === lang;
              return (
                <label
                  key={lang}
                  className={`flex cursor-pointer items-start gap-3 rounded-2xl border p-3.5 text-xs transition ${
                    selected
                      ? "border-[var(--arc-focus)] bg-[var(--arc-accent-soft)]"
                      : "border-[var(--arc-border)] hover:bg-[var(--arc-accent-soft)]/50"
                  }`}
                >
                  <input
                    type="radio"
                    name="writing-language"
                    value={lang}
                    checked={selected}
                    onChange={() => setLanguage(lang)}
                    className="mt-0.5 h-4 w-4"
                  />
                  <div>
                    <p className="font-semibold">
                      {LANGUAGE_LABEL[lang].title}
                      {DEFAULT_SETTINGS.language === lang && (
                        <span className="ml-1.5 rounded-full border border-[var(--arc-border-strong)] px-1.5 py-0.2 text-[10px] opacity-75">
                          默认
                        </span>
                      )}
                    </p>
                    <p className="mt-0.5 leading-relaxed opacity-75">{LANGUAGE_LABEL[lang].desc}</p>
                  </div>
                </label>
              );
            })}
          </div>
        </fieldset>

        {/* 2. Per-Stage Model Table */}
        <div className="space-y-2">
          <p className="text-xs font-semibold tracking-wide uppercase opacity-65">
            分阶段模型与思考档位表（共 {STAGES.length} 个模型阶段）
          </p>
          <div className="overflow-x-auto rounded-2xl border border-[var(--arc-border)]">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--arc-border)] bg-[var(--arc-surface-subtle)] opacity-75">
                <tr>
                  <th className="px-3.5 py-2.5">阶段</th>
                  <th className="px-3.5 py-2.5">用途</th>
                  <th className="px-3.5 py-2.5">默认分工</th>
                  <th className="px-3.5 py-2.5">后端</th>
                  <th className="px-3.5 py-2.5">思考档位</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--arc-border)]">
                {STAGES.map((stage) => {
                  const choice = stages[stage];
                  const def = DEFAULT_SETTINGS.stages[stage];
                  return (
                    <tr key={stage} className="bg-[var(--arc-surface)]">
                      <td className="px-3.5 py-2.5 font-semibold">
                        <span>{STAGE_LABEL[stage].name}</span>
                        <span className="ml-1.5 font-mono text-[10px] opacity-55">{stage}</span>
                      </td>
                      <td className="px-3.5 py-2.5 opacity-75">{STAGE_LABEL[stage].desc}</td>
                      <td className="px-3.5 py-2.5 font-mono text-[11px] opacity-70">
                        {def.backend} · {def.effort}
                      </td>
                      <td className="px-3.5 py-2.5">
                        <select
                          aria-label={`${STAGE_LABEL[stage].name}后端`}
                          value={choice.backend}
                          onChange={(e) =>
                            updateStage(stage, { backend: e.target.value as BackendName })
                          }
                          className="rounded-lg border border-[var(--arc-border-strong)] bg-[var(--arc-surface-subtle)] px-2.5 py-1 text-xs font-medium"
                        >
                          <option value="claude">claude CLI</option>
                          <option value="agy">agy CLI</option>
                          <option value="api" disabled>
                            api（预留·未开放）
                          </option>
                        </select>
                      </td>
                      <td className="px-3.5 py-2.5">
                        <select
                          aria-label={`${STAGE_LABEL[stage].name}思考档位`}
                          value={choice.effort}
                          onChange={(e) =>
                            updateStage(stage, {
                              effort: e.target.value as "low" | "medium" | "high",
                            })
                          }
                          className="rounded-lg border border-[var(--arc-border-strong)] bg-[var(--arc-surface-subtle)] px-2.5 py-1 font-mono text-xs"
                        >
                          <option value="low">low</option>
                          <option value="medium">medium</option>
                          <option value="high">high</option>
                        </select>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* 3. Three-Tier Budget Limits */}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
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

        <div className="flex justify-end border-t border-[var(--arc-border)] pt-3">
          <button
            type="submit"
            disabled={saving}
            className="arc-glass-pill-active rounded-full px-5 py-2 text-xs font-semibold transition hover:opacity-90 disabled:opacity-45"
          >
            {saving ? "保存中…" : "保存运行设置"}
          </button>
        </div>
      </form>

      <PreferencesPanel
        preferences={preferences}
        onDecide={onDecidePreference}
        onAdd={onAddPreference}
      />
    </section>
  );
}
