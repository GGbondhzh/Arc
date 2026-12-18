import { useEffect, useState } from "react";
import { BACKENDS, type BookCards, type Settings } from "../../shared/domain.ts";
import type { ArcFailure, WorkCardKey, WorkProfile } from "../../shared/ipc.ts";
import { call } from "../lib/bridge.ts";
import { formatArcError, formatSpend } from "../lib/format.ts";
import type { Book } from "../lib/types.ts";
import { useArcQuery } from "../lib/use-arc.ts";

interface WorksPanelProps {
  activeBook: Book | null;
  settings: Settings | null;
  onNewBookFromCards: (cards: BookCards) => void;
  onReviewProposal: (bookId: string, proposalId: string) => void;
}

const CARD_FIELDS: Array<{ key: WorkCardKey; label: string; layer: string }> = [
  { key: "style", label: "文风", layer: "用在每章正文" },
  { key: "structure", label: "结构方法", layer: "用来排大纲和分卷" },
  { key: "world", label: "世界观", layer: "用来排大纲和分卷" },
];
const MIN_CHARS = 500, MAX_CHARS = 400_000;
const day = (iso: string) => iso.slice(0, 10);
const percent = (x: number) => `${Math.round(x * 100)}%`;
const input = "w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface-subtle)] px-3 py-2 text-sm outline-none focus:border-[var(--arc-focus)]";
const pill = "shrink-0 whitespace-nowrap rounded-full border border-[var(--arc-border-strong)] px-3 py-1 text-xs font-medium transition hover:bg-[var(--arc-accent-soft)] disabled:opacity-45";

function Problem({ error }: { error: ArcFailure | null }) {
  if (!error) return null;
  return <p role="alert" className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs leading-relaxed text-amber-900 dark:text-amber-100">{formatArcError(error).detail}</p>;
}

async function readTextFile(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const utf8 = new TextDecoder("utf-8").decode(bytes);
  return utf8.includes("\uFFFD") ? new TextDecoder("gb18030").decode(bytes) : utf8;
}

export function WorksPanel({ activeBook, settings, onNewBookFromCards, onReviewProposal }: WorksPanelProps) {
  const profiles = useArcQuery("works.list", {});
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ArcFailure | null>(null);
  const [profileId, setProfileId] = useState<string | null>(null);
  const profile = useArcQuery("works.get", profileId ? { id: profileId } : null);

  useEffect(() => { if (!profileId && profiles.data?.[0]) setProfileId(profiles.data[0].id); }, [profileId, profiles.data]);

  const chars = text.replace(/\s/g, "").length;
  const model = settings ? BACKENDS[settings.market.backend] : null;
  const canRun = !busy && title.trim().length > 0 && chars >= MIN_CHARS && text.length <= MAX_CHARS;

  async function pickFile(file: File | undefined) {
    if (!file) return;
    const content = await readTextFile(file);
    setText(content.slice(0, MAX_CHARS));
    if (!title.trim()) setTitle(file.name.replace(/\.[^.]+$/, "").slice(0, 120));
  }

  async function extract() {
    setBusy(true); setError(null);
    try {
      const r = await call("works.extract", { title: title.trim(), text });
      if (!r.ok) { setError(r.error); return; }
      setProfileId(r.value.id);
      setText("");
    } finally { setBusy(false); }
  }

  return (
    <section aria-label="作品提炼" className="space-y-5">
      <header>
        <h2 className="text-xl font-semibold tracking-tight">作品提炼</h2>
        <p className="mt-1 text-sm opacity-70">放进你写过的作品，Arc 帮你总结文风、结构和世界观，变成下一本书能直接用的卡片。卡片只概括写法，不搬原文。</p>
      </header>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="arc-surface-card space-y-3 p-5">
          <label className="block">
            <span className="text-xs font-medium">作品名</span>
            <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} placeholder="例如：潮信" aria-label="作品名" className={`mt-1 ${input}`} />
          </label>
          <label className="block">
            <span className="flex items-center justify-between text-xs font-medium">
              <span>作品正文</span>
              <span className="font-normal opacity-60">{chars.toLocaleString()} 字{chars > 0 && chars < MIN_CHARS ? `，至少要 ${MIN_CHARS} 字` : ""}</span>
            </span>
            <textarea rows={10} value={text} onChange={(e) => setText(e.target.value)} maxLength={MAX_CHARS} placeholder="把几章或整本粘贴进来，越长越准。" aria-label="作品正文" className={`mt-1 leading-7 ${input}`} />
          </label>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className={`${pill} cursor-pointer`}>
              选择 txt 文件
              <input type="file" accept=".txt,text/plain" className="hidden" onChange={(e) => void pickFile(e.target.files?.[0])} />
            </label>
            <button type="button" onClick={() => void extract()} disabled={!canRun} className="arc-glass-pill-active rounded-xl px-5 py-2.5 text-sm font-semibold disabled:opacity-45">
              {busy ? "提炼中，大约一分钟…" : "开始提炼"}
            </button>
          </div>
          <p className="text-xs opacity-65">
            {model ? `用 ${model.label} 读，长作品只读开头、中段和结尾约 2.4 万字。${model.billing === "api" ? "一次大约 ¥0.03–0.08" : "一次大约 2–4 万套餐 token"}，可以在设置里换模型。` : ""}
          </p>
          <Problem error={error} />
        </div>

        <aside className="arc-surface-card h-fit space-y-2 p-4">
          <h3 className="text-sm font-semibold">提炼过的作品</h3>
          {(profiles.data ?? []).length === 0 && <p className="text-xs opacity-60">还没有。</p>}
          <ul className="space-y-1">
            {(profiles.data ?? []).map((p) => (
              <li key={p.id}>
                <button type="button" onClick={() => setProfileId(p.id)} className={`w-full rounded-xl px-3 py-2 text-left text-xs ${p.id === profileId ? "bg-[var(--arc-accent-soft)]" : "hover:bg-[var(--arc-accent-soft)]"}`}>
                  <span className="line-clamp-1 font-medium">{p.title}</span>
                  <span className="mt-0.5 block opacity-60">{day(p.createdAt)} · {p.chars.toLocaleString()} 字 · {formatSpend(p.tokens, p.costCny)}</span>
                </button>
              </li>
            ))}
          </ul>
        </aside>
      </div>

      {profile.data && <ProfileView key={profile.data.id} profile={profile.data} activeBook={activeBook} onNewBookFromCards={onNewBookFromCards} onReviewProposal={onReviewProposal} />}
    </section>
  );
}

function ProfileView({ profile, activeBook, onNewBookFromCards, onReviewProposal }: { profile: WorkProfile } & Pick<WorksPanelProps, "activeBook" | "onNewBookFromCards" | "onReviewProposal">) {
  const [cards, setCards] = useState<Record<WorkCardKey, string>>({ ...profile.cards });
  const [error, setError] = useState<ArcFailure | null>(null);
  const [applying, setApplying] = useState(false);
  const s = profile.stats;
  const facts = [
    `${s.chars.toLocaleString()} 字`,
    s.chapters ? `${s.chapters} 章${s.avgChapterChars ? `，每章约 ${s.avgChapterChars.toLocaleString()} 字` : ""}` : null,
    `每句平均 ${s.avgSentenceChars} 字`,
    `短句 ${percent(s.shortSentenceShare)}`,
    `对话 ${percent(s.dialogueShare)}`,
    s.sampledChars < s.chars ? `读了其中约 ${s.sampledChars.toLocaleString()} 字` : null,
  ].filter(Boolean);

  async function apply() {
    if (!activeBook) return;
    setApplying(true); setError(null);
    try {
      const r = await call("works.apply", { id: profile.id, bookId: activeBook.id, cards });
      if (r.ok) onReviewProposal(activeBook.id, r.value.id); else setError(r.error);
    } finally { setApplying(false); }
  }

  return (
    <article aria-label="提炼结果" className="arc-surface-card space-y-5 p-5">
      <header className="space-y-2">
        <p className="text-xs opacity-60">{day(profile.createdAt)} · 花费 {formatSpend(profile.tokens, profile.costCny)}</p>
        <h3 className="text-lg font-semibold tracking-tight">《{profile.title}》</h3>
        <div className="flex flex-wrap gap-1.5">
          {facts.map((f) => <span key={f} className="rounded-full bg-[var(--arc-surface-subtle)] px-2.5 py-1 text-[11px]">{f}</span>)}
        </div>
      </header>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {CARD_FIELDS.map((c) => (
          <div key={c.key} className="space-y-2">
            <label className="block">
              <span className="text-xs font-medium">{c.label}</span><span className="ml-2 text-[11px] opacity-55">{c.layer}</span>
              <textarea rows={8} maxLength={2000} value={cards[c.key]} onChange={(e) => setCards((x) => ({ ...x, [c.key]: e.target.value }))} aria-label={`卡片：${c.label}`} className={`mt-1 leading-6 ${input}`} />
            </label>
            {profile.checks.filter((x) => x.card === c.key).map((x, n) => <p key={n} className="text-[11px] text-amber-700 dark:text-amber-300">{x.message}</p>)}
            <ul className="space-y-1">
              {profile.evidence.filter((e) => e.card === c.key).map((e, n) => (
                <li key={n} className="rounded-lg bg-[var(--arc-surface-subtle)] px-2.5 py-1.5 text-[11px] leading-relaxed">“{e.quote}”<span className="ml-1 opacity-60">{e.point}</span></li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      {profile.gaps.length > 0 && (
        <section>
          <h4 className="text-sm font-semibold">从这些文字里看不出来的</h4>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs opacity-80">{profile.gaps.map((g) => <li key={g}>{g}</li>)}</ul>
        </section>
      )}

      <section className="space-y-2 border-t border-[var(--arc-border)] pt-4">
        <Problem error={error} />
        <div className="flex flex-wrap items-center justify-end gap-2">
          {profile.applied.length > 0 && <span className="text-xs opacity-60">已用于 {profile.applied.length} 次更新</span>}
          <button type="button" className={pill} onClick={() => onNewBookFromCards(cards)}>用这些卡片新建作品</button>
          {activeBook && (
            <button type="button" className="arc-glass-pill-active rounded-full px-4 py-1.5 text-xs font-semibold disabled:opacity-45" disabled={applying} onClick={() => void apply()}>
              {applying ? "生成中…" : `更新《${activeBook.title}》的卡片`}
            </button>
          )}
        </div>
        {activeBook && <p className="text-right text-[11px] opacity-55">更新会先生成一份改动给你确认，确认前不会改动作品。</p>}
      </section>
    </article>
  );
}
