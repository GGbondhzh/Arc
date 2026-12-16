/**
 * Words the author keeps removing from drafts, as candidates for "avoid this word".
 * Deliberately plain counting: a suggestion costs nothing until the author confirms it.
 */
export interface Edit { before: string; after: string; place: string }
const segmenter = new Intl.Segmenter("zh", { granularity: "word" });
const words = (text: string) => new Set([...segmenter.segment(text)].filter((s) => s.isWordLike && /^\p{Script=Han}{2,6}$/u.test(s.segment)).map((s) => s.segment));

export function removedWords(edits: readonly Edit[], ignore: ReadonlySet<string>, minPlaces = 3): Array<{ word: string; places: number }> {
  const places = new Map<string, Set<string>>();
  for (const { before, after, place } of edits) {
    for (const word of words(before)) {
      if (after.includes(word) || ignore.has(word)) continue;
      const set = places.get(word) ?? new Set();
      places.set(word, set.add(place));
    }
  }
  return [...places].filter(([, p]) => p.size >= minPlaces).map(([word, p]) => ({ word, places: p.size })).sort((a, b) => b.places - a.places || a.word.localeCompare(b.word));
}
