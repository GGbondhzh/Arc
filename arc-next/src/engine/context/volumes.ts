import { outlineId, type Body } from "../../shared/domain.ts";
import type { EntityRow } from "../domain/changes.ts";
import type { Queries } from "../queries.ts";

export interface VolumeInfo { number: number; title: string; fromChapter: number; toChapter: number; goal: string }

export const volumeRange = (b: Body<"setting">): [number, number] | undefined => {
  const m = b.keywords.map((k) => /^第(\d+)-(\d+)章$/.exec(k)).find(Boolean);
  return m ? [Number(m[1]), Number(m[2])] : undefined;
};

export function volumes(current: ReadonlyMap<string, EntityRow>): VolumeInfo[] {
  return [...current.values()].flatMap((e) => {
    const n = e.kind === "setting" ? /^volume-(\d+)$/.exec(e.id) : null, body = e.body as Body<"setting">, range = n ? volumeRange(body) : undefined;
    if (!n || !range) return [];
    return [{ number: Number(n[1]), title: body.title.replace(/^第\s*\d+\s*卷\s*/, ""), fromChapter: range[0], toChapter: range[1], goal: body.body }];
  }).sort((a, b) => a.number - b.number);
}

export const outlineOf = (current: ReadonlyMap<string, EntityRow>, chapter: number) => current.get(`outline/${outlineId(chapter)}`)?.body as Body<"outline"> | undefined;

export function nextChapter(q: Queries, bookId: string) {
  const { current } = q.entityMap(bookId), chapter = (q.chapters(bookId).at(-1)?.number ?? 0) + 1;
  const volume = volumes(current).find((v) => v.fromChapter <= chapter && chapter <= v.toChapter) ?? null;
  const outlined = volume ? Array.from({ length: volume.toChapter - chapter + 1 }, (_, i) => chapter + i).filter((n) => outlineOf(current, n)).length : 0;
  return { chapter, volume, outline: outlineOf(current, chapter) ?? null, outlined, remaining: volume ? volume.toChapter - chapter + 1 : 0 };
}
