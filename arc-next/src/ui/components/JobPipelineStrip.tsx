const PIPELINE_STEPS = [
  { id: "plan", label: "plan", desc: "章节备忘" },
  { id: "context", label: "context", desc: "引用检索" },
  { id: "draft", label: "draft", desc: "正文草稿" },
  { id: "extract", label: "extract", desc: "事实抽取" },
  { id: "verify", label: "verify", desc: "四维核验" },
  { id: "revise", label: "revise", desc: "定向修订" },
  { id: "awaiting_author", label: "awaiting_author", desc: "作者确认" },
  { id: "done", label: "done", desc: "落盘归档" },
] as const;

export function JobPipelineStrip() {
  return (
    <div
      aria-label="R2 写作长任务管线状态"
      className="arc-surface-card p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold tracking-tight">R2 可恢复写作长任务管线</span>
          <span className="rounded-full border border-amber-500/40 bg-amber-500/12 px-2.5 py-0.5 text-[11px] font-medium text-amber-800 dark:text-amber-200">
            待引擎 R2 契约（jobs.* / traces.* / citations）
          </span>
        </div>
        <button
          type="button"
          disabled
          className="cursor-not-allowed rounded-full border border-[var(--arc-border-strong)] px-3 py-1 text-[11px] font-medium opacity-50"
        >
          AI 写下一章（待 jobs.startChapter）
        </button>
      </div>

      <ol className="mt-3 grid grid-cols-2 gap-1.5 sm:grid-cols-4 lg:grid-cols-8">
        {PIPELINE_STEPS.map((s) => (
          <li
            key={s.id}
            className="arc-surface-subtle flex flex-col justify-between px-2.5 py-2 text-[11px]"
          >
            <span className="font-mono font-semibold opacity-80">{s.label}</span>
            <span className="mt-0.5 opacity-60">{s.desc}</span>
          </li>
        ))}
      </ol>

      <p className="mt-2.5 text-[11px] opacity-65">
        契约需求已写入 <code className="font-mono">arc-next/docs/UI_REQUESTS.md</code>：待引擎侧开放 <code className="font-mono">jobs.*</code>、<code className="font-mono">traces.list</code>、<code className="font-mono">budget.*</code> 与 <code className="font-mono">citations</code> 后，此处将展示真实任务断点续跑、引用版本失效与调用耗时 Trace（不使用 mock 数据）。
      </p>
    </div>
  );
}
