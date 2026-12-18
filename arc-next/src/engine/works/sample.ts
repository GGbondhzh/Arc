import type { WorkStats } from "../../shared/ipc.ts";
export { sampleWork } from "../domain/sample-text.ts";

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

export function copiedRun(card: string, source: string, size = 20): string | null {
  const a = strip(card), b = strip(source);
  for (let i = 0; i + size <= a.length; i++) { const piece = a.slice(i, i + size); if (b.includes(piece)) return piece; }
  return null;
}

export const quoted = (source: string, quote: string) => quote.trim().length > 0 && strip(source).includes(strip(quote));
