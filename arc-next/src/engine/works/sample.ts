import type { WorkStats } from "../../shared/ipc.ts";

const HEADING = /^[ \t　]*第[\d一二三四五六七八九十百千零〇两]+[章回节卷][^\n]{0,40}$/gm;
const SENTENCE_END = /[。！？!?…]+[”」’』]?/g;
const DIALOGUE = /[“「]([^”」]*)[”」]/g;
const strip = (text: string) => text.replace(/\s/g, "");

export function measureWork(text: string): Omit<WorkStats, "sampledChars"> {
  const chars = strip(text).length, headings = text.match(HEADING) ?? [];
  const paragraphs = text.split(/\n+/).map(strip).filter((p) => p.length > 0 && !/^第[\d一二三四五六七八九十百千零〇两]+[章回节卷]/.test(p));
  const body = paragraphs.join("");
  const sentences = body.split(SENTENCE_END).filter((x) => x.length > 0);
  const dialogue = [...body.matchAll(DIALOGUE)].reduce((n, m) => n + (m[1]?.length ?? 0), 0);
  const avg = (n: number, d: number) => (d ? Math.round(n / d) : 0);
  return {
    chars, chapters: headings.length, avgChapterChars: headings.length >= 2 ? avg(chars, headings.length) : null,
    avgParagraphChars: avg(body.length, paragraphs.length), avgSentenceChars: avg(body.length, sentences.length),
    shortSentenceShare: sentences.length ? Math.round((sentences.filter((x) => x.length <= 12).length / sentences.length) * 100) / 100 : 0,
    dialogueShare: body.length ? Math.round((dialogue / body.length) * 100) / 100 : 0,
  };
}

export function chapterTitles(text: string, max = 120): string[] {
  const all = (text.match(HEADING) ?? []).map((h) => h.trim());
  if (all.length <= max) return all;
  const step = all.length / max;
  return Array.from({ length: max }, (_, i) => all[Math.floor(i * step)]!);
}

function cut(text: string, from: number, size: number): string {
  const start = from <= 0 ? 0 : Math.max(0, text.indexOf("\n", from) + 1 || from);
  const end = Math.min(text.length, start + size), stop = text.lastIndexOf("\n", end);
  return text.slice(start, stop > start + size / 2 ? stop : end).trim();
}

export function sampleWork(text: string, budget: number): { sample: string; parts: string[] } {
  const clean = text.replace(/\r\n?/g, "\n").trim();
  if (clean.length <= budget) return { sample: clean, parts: [clean] };
  const sizes = [0.4, 0.3, 0.3].map((r) => Math.floor(budget * r));
  const parts = [cut(clean, 0, sizes[0]!), cut(clean, Math.floor(clean.length / 2 - sizes[1]! / 2), sizes[1]!), cut(clean, clean.length - sizes[2]!, sizes[2]!)];
  return { sample: parts.join("\n\n【中间略去一部分】\n\n"), parts };
}

export function copiedRun(card: string, source: string, size = 20): string | null {
  const a = strip(card), b = strip(source);
  for (let i = 0; i + size <= a.length; i++) { const piece = a.slice(i, i + size); if (b.includes(piece)) return piece; }
  return null;
}

export const quoted = (source: string, quote: string) => quote.trim().length > 0 && strip(source).includes(strip(quote));
