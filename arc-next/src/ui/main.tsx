import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { ArcApi, Output } from "../shared/ipc.ts";
import "./main.css";

declare global { interface Window { arc: ArcApi } }

function App() {
  const [status, setStatus] = useState<Output<"engine.status">>();
  const [error, setError] = useState<string>();
  useEffect(() => { void window.arc.request("engine.status", {}).then((r) => (r.ok ? setStatus(r.value) : setError(r.error.message))); }, []);
  const rows = status && [
    ["未确认写入", status.guardsActive ? "数据库已拦截" : "⚠ 未拦截"], ["内置 Skill", `${status.skills} 个，校验一致`],
    ["SQLite", status.sqlite], ["试写额度", `${status.quota.used.toLocaleString()} / ${status.quota.cap.toLocaleString()} token`],
  ];
  return (
    <main className="mx-auto max-w-xl px-8 pt-24">
      <h1 className="font-serif text-4xl">Arc Next</h1>
      <p className="mt-2 opacity-70">R0 骨架：引擎、事实库与 Skill 已就绪，写作功能尚未开始。</p>
      {error && <p role="alert" className="mt-8 text-red-500">引擎不可用：{error}</p>}
      <dl data-testid="status" className="mt-8 grid grid-cols-[8rem_1fr] gap-y-3">
        {rows?.map(([k, v]) => <div key={k} className="contents"><dt className="opacity-60">{k}</dt><dd>{v}</dd></div>)}
      </dl>
      <p className="mt-12 text-xs opacity-50">AGPL-3.0-only · 写作 Skill 来自 InkOS（Narcooo）</p>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
