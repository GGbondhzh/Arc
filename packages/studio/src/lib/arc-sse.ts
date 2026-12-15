export const ARC_SSE_EVENT_NAMES = [
  "arc:job:updated",
  "arc:proposal:updated",
  "arc:truth:updated",
  "arc:eval:updated",
  "arc:change",
  "write:start",
  "write:complete",
  "write:error",
] as const;

const ARC_EVENT_SET: ReadonlySet<string> = new Set(ARC_SSE_EVENT_NAMES);

export type ArcSSEStatus = "connecting" | "connected" | "disconnected";

export interface ArcSSEEvent {
  readonly event: string;
  readonly data: unknown;
  readonly bookId?: string;
}

export interface EventSourceLike {
  onopen: ((ev: Event) => void) | null;
  onerror: ((ev: Event) => void) | null;
  onmessage: ((ev: MessageEvent) => void) | null;
  addEventListener(type: string, listener: (ev: MessageEvent) => void): void;
  close(): void;
}

export type EventSourceLikeCtor = new (url: string) => EventSourceLike;

function extractBookId(data: unknown): string | undefined {
  if (!data || typeof data !== "object") return undefined;
  const obj = data as Record<string, unknown>;
  if (typeof obj.bookId === "string" && obj.bookId.trim()) return obj.bookId;
  return undefined;
}

/**
 * Determine whether an incoming SSE event should trigger a refresh for the
 * currently active Arc book.
 */
export function isArcEventForBook(
  eventName: string,
  data: unknown,
  activeBookId: string | null,
): boolean {
  if (!activeBookId) return false;

  // Support both named Arc SSE events and unnamed `message` frames carrying `{ event: "arc:..." }`
  let resolvedName = eventName;
  if (eventName === "message" && data && typeof data === "object" && typeof (data as Record<string, unknown>).event === "string") {
    resolvedName = String((data as Record<string, unknown>).event);
  }
  if (!ARC_EVENT_SET.has(resolvedName)) return false;

  const eventBookId = extractBookId(data);
  if (eventBookId && eventBookId !== activeBookId) return false;
  return true;
}

/**
 * Subscribe to Arc status change events over EventSource.
 * Reports connection state changes (`connecting` -> `connected` / `disconnected`)
 * so callers can automatically fall back to polling whenever SSE is offline.
 */
export function subscribeArcEvents(options: {
  readonly url?: string;
  readonly activeBookId: string | null;
  readonly onEvent: (event: ArcSSEEvent) => void;
  readonly onStatusChange: (status: ArcSSEStatus) => void;
  readonly EventSourceCtor?: EventSourceLikeCtor;
}): () => void {
  const Ctor =
    options.EventSourceCtor ??
    (typeof EventSource !== "undefined" ? (EventSource as unknown as EventSourceLikeCtor) : undefined);

  if (!Ctor) {
    options.onStatusChange("disconnected");
    return () => undefined;
  }

  options.onStatusChange("connecting");
  const es = new Ctor(options.url ?? "/api/v1/events");

  es.onopen = () => {
    options.onStatusChange("connected");
  };

  es.onerror = () => {
    options.onStatusChange("disconnected");
  };

  const dispatch = (eventName: string, rawData: string) => {
    let parsed: unknown = null;
    if (rawData) {
      try {
        parsed = JSON.parse(rawData);
      } catch {
        parsed = rawData;
      }
    }
    if (!isArcEventForBook(eventName, parsed, options.activeBookId)) return;
    options.onEvent({
      event: eventName,
      data: parsed,
      bookId: extractBookId(parsed),
    });
  };

  es.onmessage = (ev: MessageEvent) => {
    dispatch("message", typeof ev.data === "string" ? ev.data : "");
  };

  for (const name of ARC_SSE_EVENT_NAMES) {
    es.addEventListener(name, (ev: MessageEvent) => {
      dispatch(name, typeof ev.data === "string" ? ev.data : "");
    });
  }

  return () => {
    es.onopen = null;
    es.onerror = null;
    es.onmessage = null;
    es.close();
  };
}
