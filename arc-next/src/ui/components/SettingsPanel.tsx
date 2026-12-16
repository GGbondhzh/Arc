import type { PreferenceRule } from "../../shared/domain.ts";
import type { EngineStatus, PreferenceItem } from "../lib/arc-client.ts";
import { PreferencesPanel } from "./PreferencesPanel.tsx";

interface SettingsPanelProps {
  engineStatus: EngineStatus | null;
  preferences: PreferenceItem[];
  onDecidePreference: (id: number, decision: "confirm" | "reject") => Promise<void>;
  onAddPreference: (rule: PreferenceRule) => Promise<boolean>;
}

export function quotaPercent(used: number, cap: number): number {
  if (cap <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((used / cap) * 1000) / 10));
}

export function SettingsPanel({
  engineStatus,
  preferences,
  onDecidePreference,
  onAddPreference,
}: SettingsPanelProps) {
  const pct = engineStatus ? quotaPercent(engineStatus.quota.used, engineStatus.quota.cap) : 0;

  return (
    <section aria-label="设置：后端、预算与作者偏好" className="space-y-4">
      <div className="arc-surface-card p-5">
        <p className="text-xs font-medium tracking-wide uppercase opacity-60">
          设置 · 运行环境、预算熔断与跨书偏好
        </p>
        <h2 className="mt-1 text-xl font-semibold tracking-tight">
          模型后端、Token 预算与作者偏好
        </h2>
        <p className="mt-1 text-sm opacity-75">
          套餐后端仅记录 token 不折算费用，且不自动切换后端；预算熔断在调用前预估拦截。
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="arc-surface-card space-y-4 p-5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold tracking-tight">试写额度与引擎守卫（实时）</h3>
            <span className="rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-800 dark:text-emerald-200">
              真实 engine.status
            </span>
          </div>

          {engineStatus ? (
            <div className="space-y-3">
              <div>
                <div className="flex items-baseline justify-between text-xs">
                  <span className="opacity-70">已用 / 封顶试写额度</span>
                  <span className="font-mono font-semibold">
                    {engineStatus.quota.used.toLocaleString()} / {engineStatus.quota.cap.toLocaleString()} token（{pct}%）
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-label="试写额度使用进度"
                  aria-valuenow={engineStatus.quota.used}
                  aria-valuemin={0}
                  aria-valuemax={engineStatus.quota.cap}
                  className="mt-2 h-2 overflow-hidden rounded-full bg-[var(--arc-accent-soft)]"
                >
                  <div
                    className="h-full rounded-full bg-emerald-600 transition-all dark:bg-emerald-400"
                    style={{ width: `${pct}%` }}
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
                  <dt className="opacity-65">启动一致性检查</dt>
                  <dd className="mt-0.5 font-semibold">
                    {engineStatus.problems.length === 0
                      ? "通过（0 异常）"
                      : `${engineStatus.problems.length} 项异常`}
                  </dd>
                </div>
              </dl>
            </div>
          ) : (
            <p className="text-xs opacity-65">正在读取本地引擎状态…</p>
          )}
        </div>

        <div className="arc-surface-card space-y-3 p-5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold tracking-tight">R2 三级预算熔断与 Trace 时间线</h3>
            <span className="rounded-full border border-amber-500/40 bg-amber-500/12 px-2.5 py-0.5 text-[11px] font-medium text-amber-800 dark:text-amber-200">
              待引擎契约
            </span>
          </div>
          <p className="text-xs leading-relaxed opacity-75">
            三级预算上限（单次调用 / 单章合计 / 当天合计）、后端手动切换（claude CLI / agy CLI / scripted）与全链路调用 Trace 正在等待引擎侧开放 <code className="font-mono">budget.get</code>、<code className="font-mono">budget.update</code> 与 <code className="font-mono">traces.list</code> 契约。
          </p>
          <div className="grid grid-cols-3 gap-2 text-center text-xs">
            {["单次调用上限", "单章预算上限", "当日预算上限"].map((label) => (
              <div key={label} className="arc-surface-subtle p-3">
                <p className="opacity-65">{label}</p>
                <p className="mt-1 font-mono text-[11px] opacity-55">待接入</p>
              </div>
            ))}
          </div>
        </div>
      </div>

      <PreferencesPanel
        preferences={preferences}
        onDecide={onDecidePreference}
        onAdd={onAddPreference}
      />
    </section>
  );
}
