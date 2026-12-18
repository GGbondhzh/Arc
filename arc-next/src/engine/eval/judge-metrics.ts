import type { Score } from "../../shared/domain.ts";

export interface Pair { id: number; human: Score; judge: Score }
export const SCORES: readonly Score[] = [0, 1, 2];

export function confusion(pairs: readonly Pair[]): number[][] {
  const m = SCORES.map(() => SCORES.map(() => 0));
  for (const p of pairs) m[p.human]![p.judge]! += 1;
  return m;
}

export function weightedKappa(pairs: readonly Pair[]): number | null {
  const n = pairs.length;
  if (n === 0) return null;
  const m = confusion(pairs), k = SCORES.length, w = (i: number, j: number) => ((i - j) / (k - 1)) ** 2;
  const rows = m.map((r) => r.reduce((a, b) => a + b, 0)), cols = SCORES.map((_, j) => m.reduce((a, r) => a + r[j]!, 0));
  let observed = 0, expected = 0;
  for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) { observed += w(i, j) * m[i]![j]!; expected += w(i, j) * rows[i]! * cols[j]! / n; }
  if (expected === 0) return observed === 0 ? 1 : null;
  return Math.round((1 - observed / expected) * 1000) / 1000;
}

export const inHoldout = (id: number) => ((id * 2654435761) >>> 0) % 3 === 0;

export function summarize(pairs: readonly Pair[]) {
  const exact = pairs.filter((p) => p.human === p.judge).length, opposite = pairs.filter((p) => Math.abs(p.human - p.judge) === 2).length;
  return { compared: pairs.length, exact, opposite, kappa: weightedKappa(pairs) };
}
