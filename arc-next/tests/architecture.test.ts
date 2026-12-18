import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { buildHandlers, type Services } from "../src/engine/handlers/index.ts";
import { requests, type Method } from "../src/shared/ipc.ts";
import { shouldRefresh } from "../src/ui/lib/use-arc.ts";

const ROOT = join(import.meta.dirname, "..");
const files = (dir: string): string[] => readdirSync(join(ROOT, dir), { recursive: true, encoding: "utf8" })
  .filter((f) => /\.(ts|tsx|mjs|css)$/.test(f)).map((f) => join(dir, f));
const source = (file: string) => readFileSync(join(ROOT, file), "utf8");
const imports = (file: string) => [...source(file).matchAll(/^(?:import|export)[^;]*?from\s+"([^"]+)"/gms)].map((m) => m[1]!);
const target = (file: string, spec: string) => spec.startsWith(".") ? relative(ROOT, join(ROOT, file, "..", spec)) : spec;
const methods = Object.keys(requests) as Method[];
const STATIC_READS: ReadonlySet<Method> = new Set(["evals.cases"]);

describe("contract layout", () => {
  it("defines method x.y in src/shared/contract/x.ts", () => {
    for (const m of methods) expect(source(`src/shared/contract/${m.split(".")[0]}.ts`), m).toContain(`"${m}": method(`);
  });

  it("handles every engine method in src/engine/handlers/x.ts and nothing else", () => {
    const handled = Object.keys(buildHandlers({} as Services)).sort();
    expect(handled).toEqual(methods.filter((m) => requests[m].host === "engine").sort());
    for (const m of handled) expect(source(`src/engine/handlers/${m.split(".")[0]}.ts`), m).toContain(`"${m}":`);
  });

  it("tells the UI when to refresh every read", () => {
    const silent = methods.filter((m) => requests[m].level === "read" && !STATIC_READS.has(m) && requests[m].refreshOn.length === 0);
    expect(silent).toEqual([]);
  });

  it("refreshes a book query only for its own book", () => {
    expect(shouldRefresh("facts.list", { bookId: "a" }, { topic: "facts", bookId: "a" })).toBe(true);
    expect(shouldRefresh("facts.list", { bookId: "a" }, { topic: "facts", bookId: "b" })).toBe(false);
    expect(shouldRefresh("facts.list", { bookId: "a" }, { topic: "facts" })).toBe(true);
    expect(shouldRefresh("facts.list", { bookId: "a" }, { topic: "jobs", bookId: "a" })).toBe(false);
    expect(shouldRefresh("books.list", {}, { topic: "books", bookId: "x" })).toBe(true);
  });
});

describe("layer boundaries", () => {
  const rules: Array<{ dir: string; forbid: RegExp }> = [
    { dir: "src/shared", forbid: /^(?!zod$|src\/shared\/)/ },
    { dir: "src/ui", forbid: /^(src\/(engine|main|preload)\/|node:|electron$)/ },
    { dir: "src/engine", forbid: /^(src\/(ui|main|preload)\/|electron$)/ },
    { dir: "src/main", forbid: /^src\/(engine|ui)\// },
    { dir: "src/preload", forbid: /^src\/(engine|ui|main)\// },
  ];
  for (const { dir, forbid } of rules) {
    it(`${dir} only imports what its layer may use`, () => {
      const bad = files(dir).filter((f) => /\.tsx?$/.test(f)).flatMap((f) => imports(f).map((spec) => target(f, spec)).filter((t) => forbid.test(t)).map((t) => `${f} -> ${t}`));
      expect(bad).toEqual([]);
    });
  }
});

describe("market radar isolation", () => {
  it("keeps writing steps and context assembly away from market research", () => {
    const writing = ["src/engine/context", "src/engine/steps", "src/engine/jobs"].flatMap(files);
    const bad = writing.flatMap((f) => [
      ...imports(f).map((spec) => target(f, spec)).filter((t) => t.startsWith("src/engine/market/") || t.startsWith("src/engine/works/")).map((t) => `${f} -> ${t}`),
      ...(/market_(sources|reports|links|hidden)|work_(profiles|links)/.test(source(f)) ? [`${f} reads market or work-profile tables`] : []),
    ]);
    expect(bad).toEqual([]);
  });

  it("lets market research change the story only through an author proposal", () => {
    const market = [...files("src/engine/market"), ...files("src/engine/works")].map(source).join("\n");
    expect(market).not.toMatch(/INSERT INTO (entity_versions|chapter_revisions|commits|preferences|reference_versions|proposals)/);
    expect(market).not.toMatch(/suggestPreference|insertCandidate|addPreference|saveReference/);
    expect(market).toContain('createProposal(i.bookId');
  });
});

describe("code style", () => {
  it("keeps explanatory comments out of the code", () => {
    const commented = ["src", "tests", "scripts", "trials"].flatMap(files)
      .flatMap((f) => source(f).split("\n").map((line, i) => [f, i + 1, line] as const))
      .filter(([, , line]) => /^\s*(\/\/(?!\/)|\/\*|\{\s*\/\*)/.test(line))
      .map(([f, n]) => `${f}:${n}`);
    expect(commented).toEqual([]);
  });
});
