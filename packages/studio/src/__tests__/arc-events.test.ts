import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Hono } from "hono";
import { arc } from "@actalk/inkos-core";
import { registerArcRoutes } from "../api/arc-routes.js";
import { registerArcEvalRoutes } from "../api/arc-eval-routes.js";
import { createStudioServer } from "../api/server.js";

type Json = Record<string, any>;
const post = (body: unknown = {}) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("Arc change events", () => {
  let root: string;
  let bookDir: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "arc-events-"));
    bookDir = join(root, "works", "ember", "source");
    await arc.initTruth(bookDir, { ...arc.sampleTruth(), revision: 0, lastCommittedChapter: 0, timeline: [], hooks: {} });
  });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });

  it("emits job / proposal / truth / eval / rsi events on state changes", async () => {
    const events: Array<[string, Json]> = [];
    const app = new Hono();
    registerArcRoutes(app, {
      bookDir: (id) => join(root, "works", id, "source"), projectRoot: root,
      arcModel: () => new arc.ScriptedArcModel(arc.demoScript()), events: (e, d) => events.push([e, d as Json]),
    });
    registerArcEvalRoutes(app, { projectRoot: root, events: (e, d) => events.push([e, d as Json]) });

    expect((await app.request("/api/v1/books/ember/arc/chapters/write-next?sync=true", post())).status).toBe(200);
    const names = events.map(([e]) => e);
    expect(names).toContain("write:start");
    expect(events.find(([e, d]) => e === "arc:job:updated" && d.status === "running")).toBeTruthy();
    expect(events.filter(([e]) => e === "arc:job:progress").length).toBeGreaterThan(0);
    expect(events.find(([e, d]) => e === "arc:job:updated" && d.status === "awaiting_author")?.[1]).toMatchObject({ bookId: "ember", chapter: 1, proposalId: "ch0001-p1" });
    expect(events.find(([e]) => e === "arc:proposal:updated")?.[1]).toMatchObject({ bookId: "ember", proposalId: "ch0001-p1", status: "awaiting_author" });

    events.length = 0;
    await app.request("/api/v1/books/ember/arc/proposals/ch0001-p1/approve", post());
    expect(events.map(([e, d]) => `${e}:${d.status ?? d.reason}`)).toEqual(["arc:proposal:updated:committed", "arc:job:updated:done", "arc:truth:updated:commit"]);

    events.length = 0;
    await app.request("/api/v1/books/ember/arc/proposals/ch0001-p1/undo", post());
    expect(events).toEqual([
      ["arc:proposal:updated", { bookId: "ember", chapter: 1, proposalId: "ch0001-p1", status: "reverted" }],
      ["arc:truth:updated", { bookId: "ember", revision: 0, reason: "revert", proposalId: "ch0001-p1" }],
    ]);

    events.length = 0;
    await app.request("/api/v1/arc/eval/run", post({ judgeMode: "fake" }));
    await app.request("/api/v1/arc/eval/rsi/evaluate", post({ patch: { id: "tone", changes: { "prompt.promptSuffix": "冷峻" } } }));
    expect(events.map(([e]) => e)).toEqual(["arc:eval:run", "arc:rsi:decision"]);
    expect(events[0]![1]).toMatchObject({ judgeMode: "fake", passed: 13, total: 13 });
    expect(events[1]![1]).toMatchObject({ patchId: "tone", promoted: true, applied: false });
  });

  it("GET /api/v1/arc/events streams only Arc events for the requested book over the existing SSE bus", async () => {
    const app = createStudioServer({} as never, root, { arcModel: () => new arc.ScriptedArcModel(arc.demoScript()) });
    const res = await app.request("/api/v1/arc/events?bookId=ember");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    const readUntil = async (needle: string) => {
      const deadline = Date.now() + 3000;
      while (!buffer.includes(needle)) {
        if (Date.now() > deadline) throw new Error(`timed out waiting for ${needle}; got: ${buffer}`);
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
      }
    };
    await readUntil("event: ping");

    // Another book's job must not show up on this filtered stream.
    const other = join(root, "works", "other", "source");
    await arc.initTruth(other, { ...arc.sampleTruth(), revision: 0, lastCommittedChapter: 0, timeline: [], hooks: {} });
    await app.request("/api/v1/books/other/arc/chapters/write-next?sync=true", post());
    await app.request("/api/v1/books/ember/arc/chapters/write-next?sync=true", post());
    await readUntil("event: arc:proposal:updated");
    await reader.cancel();

    expect(buffer).toContain('"bookId":"ember"');
    expect(buffer).not.toContain('"bookId":"other"');
    expect(buffer).toContain("event: write:start");
    expect(buffer).toContain('"mode":"arc"');
  });
});
