import {
  PREFERENCE_CATEGORY_LABEL,
  type AuthorPreference,
} from "../lib/r1-client.ts";

interface PreferencesPanelProps {
  preferences: AuthorPreference[];
  onDecide: (id: string, decision: "confirm" | "reject") => void;
}

export function PreferencesPanel({ preferences, onDecide }: PreferencesPanelProps) {
  const candidates = preferences.filter((p) => p.status === "candidate");
  const confirmed = preferences.filter((p) => p.status === "confirmed");
  const rejected = preferences.filter((p) => p.status === "rejected");

  return (
    <section aria-label="作者偏好候选确认" className="space-y-4">
      <div className="arc-surface-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-medium tracking-wide uppercase opacity-60">
              项目级作者偏好 · 与单书故事事实物理分离
            </p>
            <h2 className="mt-1 text-xl font-semibold tracking-tight">
              作者偏好候选队列与已生效规则
            </h2>
            <p className="mt-1 text-sm opacity-75">
              从作者手工改稿中提炼的禁用词、文风与节奏偏好须经确认才生效；此处的确认或拒绝绝不会改动任何单书真相版本。
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <span className="rounded-full border border-amber-500/40 bg-amber-500/12 px-3 py-1 font-medium text-amber-800 dark:text-amber-200">
              待确认 {candidates.length}
            </span>
            <span className="rounded-full border border-emerald-500/40 bg-emerald-500/12 px-3 py-1 font-medium text-emerald-800 dark:text-emerald-200">
              已生效 {confirmed.length}
            </span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="arc-surface-card p-5">
          <h3 className="text-sm font-semibold tracking-tight">
            待确认候选（{candidates.length}）
          </h3>
          {candidates.length === 0 ? (
            <p className="arc-surface-subtle mt-3 p-6 text-center text-sm opacity-70">
              所有作者偏好候选已处理完毕。
            </p>
          ) : (
            <ul className="mt-3 space-y-3" aria-label="待确认偏好候选列表">
              {candidates.map((item) => (
                <li key={item.id} className="arc-surface-subtle p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="rounded-md border border-[var(--arc-border-strong)] px-2 py-0.5 font-medium">
                      {PREFERENCE_CATEGORY_LABEL[item.category]}
                    </span>
                    <span className="opacity-65">
                      来源：《{item.sourceBook}》第 {item.sourceChapter} 章 · {item.createdAt}
                    </span>
                  </div>
                  <p className="mt-2 font-semibold">{item.label}</p>
                  <p className="mt-1 text-sm leading-relaxed opacity-85">{item.content}</p>
                  <p className="mt-2 text-xs opacity-65">提炼依据：{item.rationale}</p>
                  <div className="mt-3.5 flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => onDecide(item.id, "reject")}
                      className="rounded-full border border-[var(--arc-border-strong)] px-3.5 py-1.5 text-xs font-semibold transition hover:bg-[var(--arc-accent-soft)]"
                    >
                      忽略候选
                    </button>
                    <button
                      type="button"
                      onClick={() => onDecide(item.id, "confirm")}
                      className="arc-glass-pill-active rounded-full px-4 py-1.5 text-xs font-semibold transition hover:opacity-90"
                    >
                      确认生效
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="arc-surface-card p-5">
          <h3 className="text-sm font-semibold tracking-tight">
            已生效规则（{confirmed.length}）
          </h3>
          <ul className="mt-3 space-y-3" aria-label="已生效作者偏好列表">
            {confirmed.map((item) => (
              <li key={item.id} className="arc-surface-subtle p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="rounded-md border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 font-medium text-emerald-800 dark:text-emerald-200">
                    {PREFERENCE_CATEGORY_LABEL[item.category]} · 生效中
                  </span>
                  <span className="opacity-60">确认于 {item.decidedAt ?? item.createdAt}</span>
                </div>
                <p className="mt-2 font-semibold">{item.label}</p>
                <p className="mt-1 text-sm leading-relaxed opacity-80">{item.content}</p>
              </li>
            ))}
          </ul>

          {rejected.length > 0 && (
            <div className="mt-5 border-t border-[var(--arc-border)] pt-4">
              <h4 className="text-xs font-semibold uppercase opacity-60">
                已忽略候选（{rejected.length}）
              </h4>
              <ul className="mt-2 space-y-1.5 text-xs opacity-70">
                {rejected.map((item) => (
                  <li key={item.id} className="flex items-center justify-between gap-2">
                    <span>
                      [{PREFERENCE_CATEGORY_LABEL[item.category]}] {item.label}
                    </span>
                    <span>{item.decidedAt}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
