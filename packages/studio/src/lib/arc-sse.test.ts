import { describe, expect, it } from "vitest";
import {
  isArcEventForBook,
  subscribeArcEvents,
  type ArcSSEEvent,
  type ArcSSEStatus,
  type EventSourceLike,
} from "./arc-sse";
import { ARC_POLL_ACTIVE_MS, deriveArcPollIntervalMs } from "./arc-polling";
import type { ArcWorkbenchBundle } from "./arc-api";

class MockEventSource implements EventSourceLike {
  static instances: MockEventSource[] = [];
  onopen: ((ev: Event) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  closed = false;
  readonly listeners = new Map<string, Array<(ev: MessageEvent) => void>>();

  constructor(readonly url: string) {
    MockEventSource.instances.push(this);
  }

  addEventListener(type: string, listener: (ev: MessageEvent) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  emitOpen(): void {
    this.onopen?.(new Event("open"));
  }

  emitError(): void {
    this.onerror?.(new Event("error"));
  }

  emitNamed(type: string, payload: unknown): void {
    const ev = { type, data: JSON.stringify(payload) } as MessageEvent;
    for (const fn of this.listeners.get(type) ?? []) fn(ev);
  }

  emitMessage(payload: unknown): void {
    const ev = { type: "message", data: JSON.stringify(payload) } as MessageEvent;
    this.onmessage?.(ev);
  }

  close(): void {
    this.closed = true;
  }
}

const LIVE_ACTIVE_BUNDLE: ArcWorkbenchBundle = {
  mode: "live",
  truth: null,
  pipeline: {
    bookId: "fog-harbor",
    truthRevision: 2,
    chapters: [{ chapter: 1, stage: "draft", status: "running", revisions: 0 }],
  },
  audits: { bookId: "fog-harbor", reports: [] },
  proposals: { bookId: "fog-harbor", truthRevision: 2, proposals: [] },
  error: null,
};

describe("arc-sse EventSource client & polling fallback", () => {
  it("subscribes to Arc events, filters by activeBookId, and cleans up on close", () => {
    MockEventSource.instances = [];
    const statuses: ArcSSEStatus[] = [];
    const received: ArcSSEEvent[] = [];

    const unsubscribe = subscribeArcEvents({
      url: "/api/v1/events",
      activeBookId: "fog-harbor",
      onEvent: (e) => received.push(e),
      onStatusChange: (s) => statuses.push(s),
      EventSourceCtor: MockEventSource,
    });

    const es = MockEventSource.instances[0]!;
    expect(es.url).toBe("/api/v1/events");
    expect(statuses).toEqual(["connecting"]);

    es.emitOpen();
    expect(statuses).toEqual(["connecting", "connected"]);

    // Matching book event -> delivered
    es.emitNamed("arc:proposal:updated", { bookId: "fog-harbor", proposalId: "ch0001-p1" });
    // Other book event -> ignored
    es.emitNamed("arc:proposal:updated", { bookId: "other-book", proposalId: "ch0002-p1" });
    // Unnamed message frame carrying arc event -> delivered
    es.emitMessage({ event: "arc:truth:updated", bookId: "fog-harbor", revision: 3 });

    expect(received).toHaveLength(2);
    expect(received[0].event).toBe("arc:proposal:updated");
    expect(received[1].event).toBe("message");

    // Disconnect triggers fallback status
    es.emitError();
    expect(statuses).toEqual(["connecting", "connected", "disconnected"]);

    unsubscribe();
    expect(es.closed).toBe(true);
  });

  it("pauses 5s polling when SSE is connected and falls back to 5s polling on SSE disconnect", () => {
    expect(
      deriveArcPollIntervalMs({
        hasActiveBook: true,
        isDocumentVisible: true,
        bundle: LIVE_ACTIVE_BUNDLE,
        sseConnected: true,
      }),
    ).toBeNull();

    expect(
      deriveArcPollIntervalMs({
        hasActiveBook: true,
        isDocumentVisible: true,
        bundle: LIVE_ACTIVE_BUNDLE,
        sseConnected: false,
      }),
    ).toBe(ARC_POLL_ACTIVE_MS);
  });

  it("gracefully marks disconnected when EventSource is unavailable", () => {
    const statuses: ArcSSEStatus[] = [];
    const saved = globalThis.EventSource;
    try {
      // @ts-expect-error test missing EventSource environment
      globalThis.EventSource = undefined;
      const unsub = subscribeArcEvents({
        activeBookId: "fog-harbor",
        onEvent: () => undefined,
        onStatusChange: (s) => statuses.push(s),
      });
      expect(statuses).toEqual(["disconnected"]);
      unsub();
    } finally {
      globalThis.EventSource = saved;
    }
  });

  it("validates isArcEventForBook filtering rules", () => {
    expect(isArcEventForBook("arc:job:updated", { bookId: "b1" }, "b1")).toBe(true);
    expect(isArcEventForBook("arc:job:updated", { bookId: "b2" }, "b1")).toBe(false);
    expect(isArcEventForBook("arc:eval:updated", {}, "b1")).toBe(true);
    expect(isArcEventForBook("ping", {}, "b1")).toBe(false);
    expect(isArcEventForBook("arc:job:updated", { bookId: "b1" }, null)).toBe(false);
  });
});
