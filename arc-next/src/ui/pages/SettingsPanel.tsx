import { useEffect, useState } from "react";
import {
  BACKENDS,
  DEFAULT_SETTINGS,
  STAGES,
  effortFor,
  type ApiProvider,
  type BackendName,
  type Effort,
  type Language,
  type PreferenceRule,
  type Settings,
  type Stage,
  type StageChoice,
} from "../../shared/domain.ts";
import type { EngineStatus, KeyStatus, KeyTestResult, PreferenceItem } from "../lib/types.ts";
import { API_PROVIDER_LABEL, API_PROVIDER_META, KEY_CARD_STATE_LABEL, KEY_TEST_ERROR_LABEL, LANGUAGE_LABEL, STAGE_LABEL, type KeyCardState } from "../lib/labels.ts";
import { formatCheckedAt, formatMoney, formatTokens, getKeyCardState } from "../lib/format.ts";
import { PreferencesPanel } from "./PreferencesPanel.tsx";

interface SettingsPanelProps {
  engineStatus: EngineStatus | null;
  settings: Settings | null;
  keyStatus: KeyStatus;
  keyTestResults: Partial<Record<ApiProvider, KeyTestResult>>;
  preferences: PreferenceItem[];
  onSaveSettings: (next: Settings) => Promise<boolean>;
  onSaveKey: (provider: ApiProvider, key: string) => Promise<boolean>;
  onRemoveKey: (provider: ApiProvider) => Promise<boolean>;
  onTestKey: (provider: ApiProvider) => Promise<KeyTestResult | null>;
  onDecidePreference: (id: number, decision: "confirm" | "reject") => Promise<void>;
  onAddPreference: (rule: PreferenceRule) => Promise<boolean>;
  version: string;
}

export function quotaPercent(used: number, cap: number): number {
  if (cap <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((used / cap) * 1000) / 10));
}

const PLAN_BACKENDS = (Object.entries(BACKENDS) as Array<[BackendName, (typeof BACKENDS)[BackendName]]>).filter(
  ([, info]) => info.billing === "plan",
);
const API_BACKENDS = (Object.entries(BACKENDS) as Array<[BackendName, (typeof BACKENDS)[BackendName]]>).filter(
  ([, info]) => info.billing === "api",
);
const PROVIDERS: ApiProvider[] = ["deepseek", "gemini"];

const KEY_BADGE_STYLE: Record<KeyCardState, { badge: string; dot: string }> = {
  unconfigured: {
    badge: "border-[var(--arc-border-strong)] bg-[var(--arc-accent-soft)] opacity-75",
    dot: "bg-slate-400 dark:bg-slate-500",
  },
  untested: {
    badge: "border-sky-500/40 bg-sky-500/12 text-sky-800 dark:text-sky-200",
    dot: "bg-sky-500 dark:bg-sky-400",
  },
  ok: {
    badge: "border-emerald-500/45 bg-emerald-500/12 text-emerald-800 dark:text-emerald-200",
    dot: "bg-emerald-500 dark:bg-emerald-400",
  },
  failed: {
    badge: "border-rose-500/45 bg-rose-500/12 text-rose-700 dark:text-rose-200",
    dot: "bg-rose-500 dark:bg-rose-400",
  },
};

export function SettingsPanel({
  engineStatus,
  settings,
  keyStatus,
  keyTestResults,
  preferences,
  onSaveSettings,
  onSaveKey,
  onRemoveKey,
  onTestKey,
  onDecidePreference,
  onAddPreference,
  version,
}: SettingsPanelProps) {
  const [language, setLanguage] = useState<Language>(DEFAULT_SETTINGS.language);
  const [stages, setStages] = useState<Settings["stages"]>(() => structuredClone(DEFAULT_SETTINGS.stages));
  const [market, setMarket] = useState<StageChoice>(DEFAULT_SETTINGS.market);
  const [callLimit, setCallLimit] = useState(String(DEFAULT_SETTINGS.limits.call));
  const [jobLimit, setJobLimit] = useState(String(DEFAULT_SETTINGS.limits.job));
  const [dayLimit, setDayLimit] = useState(String(DEFAULT_SETTINGS.limits.day));
  const [contextTokens, setContextTokens] = useState(String(DEFAULT_SETTINGS.contextTokens));
  const [apiJobCny, setApiJobCny] = useState(String(DEFAULT_SETTINGS.api.jobCny));
  const [apiDayCny, setApiDayCny] = useState(String(DEFAULT_SETTINGS.api.dayCny));
  const [cnyPerUsd, setCnyPerUsd] = useState(String(DEFAULT_SETTINGS.api.cnyPerUsd));
  const [saving, setSaving] = useState(false);

  const [keyInputs, setKeyInputs] = useState<Record<ApiProvider, string>>({
    deepseek: "",
    gemini: "",
  });
  const [keyBusy, setKeyBusy] = useState<ApiProvider | null>(null);
  const [testingProvider, setTestingProvider] = useState<Record<ApiProvider, boolean>>({
    deepseek: false,
    gemini: false,
  });

  useEffect(() => {
    if (!settings) return;
    setLanguage(settings.language);
    setStages(structuredClone(settings.stages));
    setMarket(settings.market);
    setCallLimit(String(settings.limits.call));
    setJobLimit(String(settings.limits.job));
    setDayLimit(String(settings.limits.day));
    setContextTokens(String(settings.contextTokens));
    setApiJobCny(String(settings.api.jobCny));
    setApiDayCny(String(settings.api.dayCny));
    setCnyPerUsd(String(settings.api.cnyPerUsd));
  }, [settings]);

  const totalPct = engineStatus ? quotaPercent(engineStatus.quota.used, engineStatus.quota.cap) : 0;
  const dayCap = settings?.limits.day ?? DEFAULT_SETTINGS.limits.day;
  const todayPct = engineStatus ? quotaPercent(engineStatus.quota.today, dayCap) : 0;
  const apiDayCap = settings?.api.dayCny ?? DEFAULT_SETTINGS.api.dayCny;
  const apiDayPct = engineStatus ? quotaPercent(engineStatus.apiSpend.todayCny, apiDayCap) : 0;

  function updateStageBackend(stage: Stage, nextBackend: BackendName) {
    setStages((prev) => ({
      ...prev,
      [stage]: {
        backend: nextBackend,
        effort: effortFor(nextBackend, prev[stage].effort),
      },
    }));
  }

  function updateStageEffort(stage: Stage, nextEffort: Effort) {
    setStages((prev) => ({
      ...prev,
      [stage]: { ...prev[stage], effort: nextEffort },
    }));
  }

  function handleResetDefaults() {
    setLanguage(DEFAULT_SETTINGS.language);
    setStages(structuredClone(DEFAULT_SETTINGS.stages));
    setMarket(DEFAULT_SETTINGS.market);
    setCallLimit(String(DEFAULT_SETTINGS.limits.call));
    setJobLimit(String(DEFAULT_SETTINGS.limits.job));
    setDayLimit(String(DEFAULT_SETTINGS.limits.day));
    setContextTokens(String(DEFAULT_SETTINGS.contextTokens));
    setApiJobCny(String(DEFAULT_SETTINGS.api.jobCny));
    setApiDayCny(String(DEFAULT_SETTINGS.api.dayCny));
    setCnyPerUsd(String(DEFAULT_SETTINGS.api.cnyPerUsd));
  }

  async function handleSaveKeyClick(provider: ApiProvider) {
    const raw = keyInputs[provider];
    if (!raw.trim()) return;
    setKeyBusy(provider);
    try {
      await onSaveKey(provider, raw);
    } finally {
      setKeyInputs((prev) => ({ ...prev, [provider]: "" }));
      setKeyBusy(null);
    }
  }

  async function handleRemoveKeyClick(provider: ApiProvider) {
    setKeyBusy(provider);
    try {
      await onRemoveKey(provider);
    } finally {
      setKeyInputs((prev) => ({ ...prev, [provider]: "" }));
      setKeyBusy(null);
    }
  }

  async function handleTestKeyClick(provider: ApiProvider) {
    if (!keyStatus[provider] || testingProvider[provider]) return;
    setTestingProvider((prev) => ({ ...prev, [provider]: true }));
    try {
      await onTestKey(provider);
    } finally {
      setTestingProvider((prev) => ({ ...prev, [provider]: false }));
    }
  }

  function choiceRow(key: string, name: string, desc: string, choice: StageChoice, def: StageChoice, onBackend: (b: BackendName) => void, onEffort: (e: Effort) => void) {
                  const backendInfo = BACKENDS[choice.backend];
                  const missingProvider =
                    backendInfo.provider && !keyStatus[backendInfo.provider]
                      ? backendInfo.provider
                      : null;

                  return (
                    <tr key={key} className="bg-[var(--arc-surface)] align-top">
                      <td className="px-3.5 py-2.5 font-semibold">
                        <span>{name}</span>
                      </td>
                      <td className="px-3.5 py-2.5 opacity-75">{desc}</td>
                      <td className="px-3.5 py-2.5 font-mono text-[11px] opacity-70">
                        {def.backend} · {def.effort}
                      </td>
                      <td className="px-3.5 py-2.5">
                        <select
                          aria-label={`${name}后端`}
                          value={choice.backend}
                          onChange={(e) =>
                            onBackend(e.target.value as BackendName)
                          }
                          className="rounded-lg border border-[var(--arc-border-strong)] bg-[var(--arc-surface-subtle)] px-2.5 py-1 text-xs font-medium"
                        >
                          <optgroup label="套餐">
                            {PLAN_BACKENDS.map(([id, info]) => (
                              <option key={id} value={id}>
                                {info.label}
                              </option>
                            ))}
                          </optgroup>
                          <optgroup label="API（按量付费）">
                            {API_BACKENDS.map(([id, info]) => {
                              const needsKey = info.provider !== null && !keyStatus[info.provider];
                              const disabled = needsKey && choice.backend !== id;
                              return (
                                <option key={id} value={id} disabled={disabled}>
                                  {info.label}
                                  {needsKey ? "（请先填 Key）" : ""}
                                </option>
                              );
                            })}
                          </optgroup>
                        </select>
                        {missingProvider && (
                          <p className="mt-1 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                            还没有填写 {API_PROVIDER_LABEL[missingProvider]} 的 API key
                          </p>
                        )}
                        {backendInfo.note && (
                          <p className="mt-1 max-w-xs text-[11px] leading-relaxed opacity-75">
                            {backendInfo.note}
                          </p>
                        )}
                      </td>
                      <td className="px-3.5 py-2.5">
                        <select
                          aria-label={`${name}思考档位`}
                          value={choice.effort}
                          onChange={(e) =>
                            onEffort(e.target.value as Effort)
                          }
                          className="rounded-lg border border-[var(--arc-border-strong)] bg-[var(--arc-surface-subtle)] px-2.5 py-1 font-mono text-xs"
                        >
                          {backendInfo.efforts.map((eff) => (
                            <option key={eff} value={eff}>
                              {eff}
                            </option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const next: Settings = {
      language,
      stages,
      market,
      limits: {
        call: Number(callLimit),
        job: Number(jobLimit),
        day: Number(dayLimit),
      },
      contextTokens: Number(contextTokens),
      api: {
        jobCny: Number(apiJobCny),
        dayCny: Number(apiDayCny),
        cnyPerUsd: Number(cnyPerUsd),
      },
    };
    setSaving(true);
    try {
      await onSaveSettings(next);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-label="设置" className="space-y-4">
      <h2 className="px-1 text-2xl font-semibold tracking-tight">设置</h2>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="arc-surface-card space-y-4 p-5">
          <h3 className="text-sm font-semibold tracking-tight">Claude 订阅用量</h3>

          {engineStatus ? (
            <div className="space-y-3">
              <div>
                <div className="flex items-baseline justify-between text-xs">
                  <span className="opacity-70">累计用量</span>
                  <span className="font-semibold tabular-nums">
                    {formatTokens(engineStatus.quota.used)} / {formatTokens(engineStatus.quota.cap)}
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-label="累计用量进度"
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
                  <span className="opacity-70">今天用量</span>
                  <span className="font-semibold tabular-nums">
                    {formatTokens(engineStatus.quota.today)} / {formatTokens(dayCap)}
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-label="今天用量进度"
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
          ) : (
            <p className="text-xs opacity-65">读取中…</p>
          )}
        </div>

        <div className="arc-surface-card space-y-4 p-5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold tracking-tight">按量付费花费</h3>
            {engineStatus && (
              <span
                className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                  engineStatus.apiSpend.peak
                    ? "border-amber-500/45 bg-amber-500/12 text-amber-800 dark:text-amber-200"
                    : "border-emerald-500/35 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200"
                }`}
              >
                {engineStatus.apiSpend.peak ? "现在是高峰时段，价格较高" : "现在是低价时段"}
              </span>
            )}
          </div>

          {engineStatus ? (
            <div className="space-y-3">
              <div>
                <div className="flex items-baseline justify-between text-xs">
                  <span className="opacity-70">今天花费</span>
                  <span className="font-semibold tabular-nums">
                    {formatMoney(engineStatus.apiSpend.todayCny)} / {formatMoney(apiDayCap)}
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-label="今天花费进度"
                  aria-valuenow={engineStatus.apiSpend.todayCny}
                  aria-valuemin={0}
                  aria-valuemax={apiDayCap}
                  className="mt-1.5 h-2 overflow-hidden rounded-full bg-[var(--arc-accent-soft)]"
                >
                  <div
                    className="h-full rounded-full bg-indigo-600 transition-all dark:bg-indigo-400"
                    style={{ width: `${apiDayPct}%` }}
                  />
                </div>
              </div>

              <div className="arc-surface-subtle flex items-center justify-between p-3 text-xs">
                <span className="opacity-70">累计花费（估算）</span>
                <span className="text-sm font-semibold tabular-nums">
                  {formatMoney(engineStatus.apiSpend.totalCny)}
                </span>
              </div>

              <p className="text-[11px] leading-relaxed opacity-70">
                金额按官网价格估算，以服务商账单为准；节假日可能按高峰价多估一点。
              </p>
            </div>
          ) : (
            <p className="text-xs opacity-65">读取中…</p>
          )}
        </div>
      </div>


      <div className="arc-surface-card space-y-4 p-5" aria-label="写作用的 AI">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold tracking-tight">写作用的 AI</h3>
            <p className="mt-1 text-sm leading-relaxed opacity-75">
              默认用这台电脑上已登录的 Claude 订阅写作。想用按量付费的 AI，在下面填入密钥，密钥只加密保存在本机。
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {PROVIDERS.map((provider) => {
            const saved = keyStatus[provider];
            const meta = API_PROVIDER_META[provider];
            const busy = keyBusy === provider;
            const testing = testingProvider[provider];
            const lastResult = saved ? (keyTestResults[provider] ?? null) : null;
            const cardState = getKeyCardState(saved, lastResult);
            const badgeStyle = KEY_BADGE_STYLE[cardState];
            const cardAccent =
              cardState === "ok"
                ? "border-emerald-500/35"
                : cardState === "failed"
                  ? "border-rose-500/40"
                  : "border-[var(--arc-border)]";

            return (
              <div
                key={provider}
                data-testid={`api-card-${provider}`}
                className={`arc-surface-subtle flex flex-col justify-between gap-4 rounded-[18px] border p-4 transition ${cardAccent}`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="text-sm font-semibold tracking-tight">{meta.name}</h4>
                    </div>
                    <p className="mt-1 text-[11px] opacity-70">{meta.hint}</p>
                  </div>
                  <span
                    data-testid={`api-status-${provider}`}
                    className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${badgeStyle.badge}`}
                  >
                    <span className={`h-1.5 w-1.5 rounded-full ${badgeStyle.dot}`} aria-hidden="true" />
                    <span>{testing ? "检测中…" : KEY_CARD_STATE_LABEL[cardState]}</span>
                  </span>
                </div>

                <div className="space-y-2.5">
                  <input
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    value={keyInputs[provider]}
                    onChange={(e) =>
                      setKeyInputs((prev) => ({ ...prev, [provider]: e.target.value }))
                    }
                    placeholder={
                      saved
                        ? "已保存，输入新密钥可替换"
                        : `粘贴 ${meta.name} 密钥`
                    }
                    aria-label={`${meta.name} 密钥`}
                    className="w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-3 py-2 font-mono text-xs outline-none transition focus:border-[var(--arc-focus)]"
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busy || testing || !keyInputs[provider].trim()}
                      onClick={() => void handleSaveKeyClick(provider)}
                      className="arc-glass-pill-active rounded-full px-3.5 py-1.5 text-xs font-semibold transition hover:opacity-90 disabled:opacity-40"
                    >
                      {busy ? "处理中…" : "保存"}
                    </button>
                    <button
                      type="button"
                      data-testid={`api-test-${provider}`}
                      disabled={busy || testing || !saved}
                      onClick={() => void handleTestKeyClick(provider)}
                      className="arc-glass-capsule px-3.5 py-1.5 text-xs font-semibold transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      {testing ? "检测中…" : "检测连接"}
                    </button>
                    <button
                      type="button"
                      data-testid={`api-clear-${provider}`}
                      disabled={busy || testing || !saved}
                      onClick={() => void handleRemoveKeyClick(provider)}
                      className="ml-auto rounded-full border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-500/15 disabled:opacity-35 dark:text-rose-300"
                    >
                      删除
                    </button>
                  </div>
                </div>

                <div
                  data-testid={`api-result-${provider}`}
                  className="rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface)]/85 p-3 text-xs"
                >
                  {testing ? (
                    <div className="flex items-center gap-2 opacity-80">
                      <span className="h-2 w-2 animate-pulse rounded-full bg-sky-500" aria-hidden="true" />
                      <span>正在检测 {meta.name} 能否连接…</span>
                    </div>
                  ) : lastResult ? (
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] opacity-75">
                        <span>上次检测：{formatCheckedAt(lastResult.checkedAt)}</span>
                      </div>
                      {lastResult.ok ? (
                        <div className="flex flex-wrap items-center gap-2 pt-0.5">
                          <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                            连接正常
                          </span>
                          {lastResult.balance && (
                            <span className="rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] font-medium text-emerald-800 dark:text-emerald-200">
                              余额：{lastResult.balance}
                            </span>
                          )}
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-start gap-2 pt-0.5">
                          <span className="shrink-0 rounded-full border border-rose-500/40 bg-rose-500/10 px-2 py-0.5 text-[11px] font-semibold text-rose-700 dark:text-rose-200">
                            {KEY_TEST_ERROR_LABEL[lastResult.errorKind ?? "other"]}
                          </span>
                          <span className="leading-relaxed text-rose-700 dark:text-rose-200">
                            {lastResult.message}
                          </span>
                        </div>
                      )}
                    </div>
                  ) : (
                    <p className="leading-relaxed opacity-65">
                      {saved
                        ? "密钥已保存。点“检测连接”确认能用（会产生极少的费用）。"
                        : "还没有填写密钥。"}
                    </p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <form onSubmit={handleSubmit} className="arc-surface-card space-y-5 p-5" aria-label="写作习惯">
        <h3 className="text-base font-semibold tracking-tight">写作习惯</h3>
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">写作语言</legend>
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

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <label className="block">
            <span className="text-sm font-medium">每天最多花费（元）</span>
            <input
              type="number"
              required
              step="0.01"
              min={0}
              max={10000}
              value={apiDayCny}
              onChange={(e) => setApiDayCny(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface-subtle)] px-3 py-2 text-sm"
            />
          </label>
          <label className="block">
            <span className="text-sm font-medium">每章最多花费（元）</span>
            <input
              type="number"
              required
              step="0.01"
              min={0}
              max={1000}
              value={apiJobCny}
              onChange={(e) => setApiJobCny(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface-subtle)] px-3 py-2 text-sm"
            />
          </label>
        </div>
        <p className="-mt-2 text-xs opacity-60">花费上限只管按量付费的 AI；用 Claude 订阅写作不额外花钱，只占用订阅额度。</p>

        <details className="rounded-2xl border border-[var(--arc-border)] p-4">
          <summary className="cursor-pointer text-sm font-semibold">高级选项</summary>
          <p className="mt-2 text-xs leading-relaxed opacity-70">
            每个写作环节用哪个 AI、思考深度和用量上限。一般不需要改动。
          </p>
          <div className="mt-4 space-y-5">
            <div className="flex justify-end">
              <button
                type="button"
                onClick={handleResetDefaults}
                className="rounded-full border border-[var(--arc-border-strong)] px-3 py-1 text-xs font-medium hover:bg-[var(--arc-accent-soft)]"
              >
                恢复默认
              </button>
            </div>
        <div className="space-y-2">
          <p className="text-xs font-semibold tracking-wide uppercase opacity-65">
            每个环节用哪个 AI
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
                {STAGES.map((stage) => choiceRow(stage, STAGE_LABEL[stage].name, STAGE_LABEL[stage].desc, stages[stage], DEFAULT_SETTINGS.stages[stage], (b) => updateStageBackend(stage, b), (e) => updateStageEffort(stage, e)))}
                {choiceRow("market", "资料分析", "市场雷达读资料给方向，作品提炼读你的旧作出卡片", market, DEFAULT_SETTINGS.market, (b) => setMarket((m) => ({ backend: b, effort: effortFor(b, m.effort) })), (e) => setMarket((m) => ({ ...m, effort: e })))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="space-y-2">
          <p className="text-xs font-semibold tracking-wide uppercase opacity-65">
            套餐 Token 上限（仅作用于 claude / agy 套餐后端）
          </p>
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
        </div>

        <label className="block max-w-xs">
          <span className="text-xs opacity-75">美元换算汇率（CNY / USD）</span>
          <input
            type="number"
            required
            step="0.01"
            min={1}
            max={20}
            value={cnyPerUsd}
            onChange={(e) => setCnyPerUsd(e.target.value)}
            className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface-subtle)] px-3 py-1.5 font-mono text-xs"
          />
        </label>
          </div>
        </details>

        <div className="flex justify-end border-t border-[var(--arc-border)] pt-3">
          <button
            type="submit"
            disabled={saving}
            className="arc-glass-pill-active rounded-full px-5 py-2 text-xs font-semibold transition hover:opacity-90 disabled:opacity-45"
          >
            {saving ? "保存中…" : "保存设置"}
          </button>
        </div>
      </form>

      <PreferencesPanel
        preferences={preferences}
        onDecide={onDecidePreference}
        onAdd={onAddPreference}
      />

      <div id="about-arc" className="arc-surface-card space-y-1.5 p-5 text-sm">
        <h3 className="text-base font-semibold tracking-tight">关于 Arc Next</h3>
        <p className="opacity-80">版本 {version} · 在这台电脑上写长篇小说的 AI 助手，稿子和设定都只保存在本机。</p>
        <p className="opacity-80">
          以 GNU AGPL-3.0-only 许可证发布。内置写作 Skill 来自 InkOS（Narcooo），按 AGPL-3.0 使用并保留原作者署名。
        </p>
      </div>
    </section>
  );
}
