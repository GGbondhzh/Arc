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

