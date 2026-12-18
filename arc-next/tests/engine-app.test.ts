import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createEngine, type Engine } from "../src/engine/app.ts";
import type { ChangeEvent } from "../src/shared/ipc.ts";

const SKILLS = join(import.meta.dirname, "..", "assets", "inkos-skills");
let dir = "", engine: Engine | undefined;
const events: ChangeEvent[] = [];
const start = () => {
  dir = mkdtempSync(join(tmpdir(), "arc-engine-"));
  engine = createEngine({ dataDir: dir, skillsDir: SKILLS, scriptedDelayMs: 0, emit: (e) => events.push(e), key: async () => null });
  return engine;
};
afterEach(() => { engine?.shutdown(); engine = undefined; rmSync(dir, { recursive: true, force: true }); events.length = 0; });

describe("engine core without Electron", () => {
  it("serves status, writes and change events through dispatch", async () => {
    const e = start();
    const status = await e.dispatch("engine.status", {});
    expect(status).toMatchObject({ ok: true, value: { guardsActive: true, scripted: true, problems: [] } });
    const book = await e.dispatch("books.create", { title: "  渡口  " });
    expect(book).toMatchObject({ ok: true, value: { title: "渡口", revision: 0 } });
    expect(events.some((x) => x.topic === "books")).toBe(true);
    expect(await e.dispatch("books.list", {})).toMatchObject({ ok: true, value: [{ title: "渡口" }] });
  });

  it("answers async methods and refuses methods the main process owns", async () => {
    const e = start();
    expect(await e.dispatch("keys.test", { provider: "deepseek" })).toMatchObject({ ok: true, value: { ok: false, errorKind: "invalid_key" } });
    e.setKeys({ deepseek: true, gemini: false });
    expect(await e.dispatch("keys.test", { provider: "deepseek" })).toMatchObject({ ok: true, value: { ok: true } });
    expect(await e.dispatch("keys.status", {})).toMatchObject({ ok: false, error: { code: "INTERNAL" } });
    expect(await e.dispatch("books.create", { title: "" })).toMatchObject({ ok: false, error: { code: "INVALID" } });
  });
});
