import { useState } from "react";
import type { PreferenceRule } from "../../shared/domain.ts";
import type { PreferenceItem } from "../lib/types.ts";
import { PREFERENCE_SOURCE_LABEL, PREFERENCE_STATUS_LABEL, PREFERENCE_TYPE_LABEL } from "../lib/labels.ts";
import { formatPreferenceRule } from "../lib/format.ts";
import { PlusIcon } from "../components/ArcIcons.tsx";

interface PreferencesPanelProps {
  preferences: PreferenceItem[];
  onDecide: (id: number, decision: "confirm" | "reject") => Promise<void>;
  onAdd: (rule: PreferenceRule) => Promise<boolean>;
}

export function PreferencesPanel({ preferences, onDecide, onAdd }: PreferencesPanelProps) {
  const [showAdd, setShowAdd] = useState(false);
  const [ruleType, setRuleType] = useState<PreferenceRule["type"]>("avoid_word");
  const [word, setWord] = useState("");
  const [maxChars, setMaxChars] = useState("45");
  const [topic, setTopic] = useState("");
  const [instruction, setInstruction] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const candidates = preferences.filter((p) => p.status === "candidate");
  const confirmed = preferences.filter((p) => p.status === "confirmed");
  const archived = preferences.filter((p) => p.status === "rejected" || p.status === "superseded");

  async function handleAddSubmit(e: React.FormEvent) {
    e.preventDefault();
    let rule: PreferenceRule;
    if (ruleType === "avoid_word") {
      if (!word.trim()) return;
      rule = { type: "avoid_word", word: word.trim() };
    } else if (ruleType === "max_sentence") {
      const chars = Number(maxChars);
      if (!Number.isInteger(chars) || chars < 10 || chars > 500) return;
      rule = { type: "max_sentence", chars };
    } else {
      if (!topic.trim() || !instruction.trim()) return;
      rule = { type: "style", topic: topic.trim(), instruction: instruction.trim() };
    }
    setSubmitting(true);
    try {
      const ok = await onAdd(rule);
      if (ok) {
        setWord("");
        setTopic("");
        setInstruction("");
        setShowAdd(false);
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section aria-label="作者偏好候选确认" className="space-y-4">
      <div className="arc-surface-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-medium tracking-wide uppercase opacity-60">
              跨书作者偏好 · 与单书故事事实物理分离
            </p>
            <h2 className="mt-1 text-xl font-semibold tracking-tight">
              作者偏好候选队列与已生效规则
            </h2>
            <p className="mt-1 text-sm opacity-75">
              候选条目不会生效，须经作者确认；你也可以直接声明偏好规则，立即生效并替换同主题旧规则。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="rounded-full border border-amber-500/40 bg-amber-500/12 px-3 py-1 font-medium text-amber-800 dark:text-amber-200">
              待确认 {candidates.length}
            </span>
            <span className="rounded-full border border-emerald-500/40 bg-emerald-500/12 px-3 py-1 font-medium text-emerald-800 dark:text-emerald-200">
              已生效 {confirmed.length}
            </span>
            <button
              type="button"
              onClick={() => setShowAdd((v) => !v)}
              className="arc-glass-pill-active inline-flex items-center gap-1 rounded-full px-3.5 py-1.5 font-semibold transition hover:opacity-90"
            >
              <PlusIcon className="h-3.5 w-3.5" />
              新增偏好规则
            </button>
          </div>
        </div>

        {showAdd && (
          <form
            onSubmit={handleAddSubmit}
            className="arc-surface-subtle mt-4 space-y-3 p-4"
            aria-label="新增作者偏好规则"
          >
            <div className="flex flex-wrap items-center gap-2">
              {(["avoid_word", "max_sentence", "style"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setRuleType(t)}
                  className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                    ruleType === t
                      ? "arc-glass-pill-active"
                      : "border border-[var(--arc-border-strong)] hover:bg-[var(--arc-accent-soft)]"
                  }`}
                >
                  {PREFERENCE_TYPE_LABEL[t]}
                </button>
              ))}
            </div>

            {ruleType === "avoid_word" && (
              <label className="block">
                <span className="text-xs font-medium opacity-75">禁用词（1–20 字）</span>
                <input
                  type="text"
                  required
                  maxLength={20}
                  value={word}
                  onChange={(e) => setWord(e.target.value)}
                  placeholder="例如：不由得"
                  className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-3 py-2 text-sm outline-none focus:border-[var(--arc-focus)]"
                />
              </label>
            )}

            {ruleType === "max_sentence" && (
              <label className="block">
                <span className="text-xs font-medium opacity-75">单句字数上限（10–500）</span>
                <input
                  type="number"
                  required
                  min={10}
                  max={500}
                  value={maxChars}
                  onChange={(e) => setMaxChars(e.target.value)}
                  className="mt-1 w-40 rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-3 py-2 text-sm outline-none focus:border-[var(--arc-focus)]"
                />
              </label>
            )}

            {ruleType === "style" && (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <label className="block">
                  <span className="text-xs font-medium opacity-75">规则主题（1–40 字）</span>
                  <input
                    type="text"
                    required
                    maxLength={40}
                    value={topic}
                    onChange={(e) => setTopic(e.target.value)}
                    placeholder="例如：对白风格"
                    className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-3 py-2 text-sm outline-none focus:border-[var(--arc-focus)]"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-medium opacity-75">具体说明（1–400 字）</span>
                  <input
                    type="text"
                    required
                    maxLength={400}
                    value={instruction}
                    onChange={(e) => setInstruction(e.target.value)}
                    placeholder="例如：少用情绪副词，让动作传递情绪"
                    className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-3 py-2 text-sm outline-none focus:border-[var(--arc-focus)]"
                  />
                </label>
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="rounded-full border border-[var(--arc-border-strong)] px-3.5 py-1.5 text-xs font-medium hover:bg-[var(--arc-accent-soft)]"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="arc-glass-pill-active rounded-full px-4 py-1.5 text-xs font-semibold transition hover:opacity-90 disabled:opacity-45"
              >
                {submitting ? "保存中…" : "声明并立即生效"}
              </button>
            </div>
          </form>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="arc-surface-card p-5">
          <h3 className="text-sm font-semibold tracking-tight">
            待确认候选（{candidates.length} · 尚未生效）
          </h3>
          {candidates.length === 0 ? (
            <p className="arc-surface-subtle mt-3 p-6 text-center text-sm opacity-70">
              当前没有待确认的作者偏好候选。
            </p>
          ) : (
            <ul className="mt-3 space-y-3" aria-label="待确认偏好候选列表">
              {candidates.map((item) => {
                const formatted = formatPreferenceRule(item.rule);
                return (
                  <li key={item.id} className="arc-surface-subtle p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="rounded-md border border-[var(--arc-border-strong)] px-2 py-0.5 font-medium">
                        {PREFERENCE_TYPE_LABEL[item.rule.type]} · {PREFERENCE_SOURCE_LABEL[item.source]}
                      </span>
                      <span className="font-mono opacity-65">{item.createdAt}</span>
                    </div>
                    <p className="mt-2 font-semibold">{formatted.title}</p>
                    <p className="mt-1 text-sm leading-relaxed opacity-85">{formatted.detail}</p>
                    {item.evidence && (
                      <p className="mt-2 text-xs opacity-65">依据：{item.evidence}</p>
                    )}
                    <div className="mt-3.5 flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => void onDecide(item.id, "reject")}
                        className="rounded-full border border-[var(--arc-border-strong)] px-3.5 py-1.5 text-xs font-semibold transition hover:bg-[var(--arc-accent-soft)]"
                      >
                        驳回候选
                      </button>
                      <button
                        type="button"
                        onClick={() => void onDecide(item.id, "confirm")}
                        className="arc-glass-pill-active rounded-full px-4 py-1.5 text-xs font-semibold transition hover:opacity-90"
                      >
                        确认生效
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="arc-surface-card p-5">
          <h3 className="text-sm font-semibold tracking-tight">
            已生效规则（{confirmed.length}）
          </h3>
          {confirmed.length === 0 ? (
            <p className="arc-surface-subtle mt-3 p-6 text-center text-sm opacity-70">
              暂无已生效的作者偏好规则。可点击右上角「新增偏好规则」直接声明。
            </p>
          ) : (
            <ul className="mt-3 space-y-3" aria-label="已生效作者偏好列表">
              {confirmed.map((item) => {
                const formatted = formatPreferenceRule(item.rule);
                return (
                  <li key={item.id} className="arc-surface-subtle p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="rounded-md border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 font-medium text-emerald-800 dark:text-emerald-200">
                        {PREFERENCE_TYPE_LABEL[item.rule.type]} · 生效中
                      </span>
                      <span className="font-mono opacity-60">
                        {PREFERENCE_SOURCE_LABEL[item.source]} · {item.createdAt}
                      </span>
                    </div>
                    <p className="mt-2 font-semibold">{formatted.title}</p>
                    <p className="mt-1 text-sm leading-relaxed opacity-80">{formatted.detail}</p>
                  </li>
                );
              })}
            </ul>
          )}

          {archived.length > 0 && (
            <div className="mt-5 border-t border-[var(--arc-border)] pt-4">
              <h4 className="text-xs font-semibold uppercase opacity-60">
                已归档记录（{archived.length}）
              </h4>
              <ul className="mt-2 space-y-1.5 text-xs opacity-70">
                {archived.map((item) => {
                  const formatted = formatPreferenceRule(item.rule);
                  return (
                    <li key={item.id} className="flex items-center justify-between gap-2">
                      <span>
                        [{PREFERENCE_STATUS_LABEL[item.status]}] {formatted.title}
                      </span>
                      <span className="font-mono">{item.createdAt}</span>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
