import { useCallback, useEffect, useRef, useState } from "react";
import { requests, type ArcFailure, type ChangeEvent, type Input, type Method, type Output } from "../../shared/ipc.ts";
import { call, onChange } from "./bridge.ts";

export function shouldRefresh(method: Method, input: unknown, event: ChangeEvent): boolean {
  if (!requests[method].refreshOn.includes(event.topic)) return false;
  const bookId = input && typeof input === "object" && "bookId" in input ? (input as { bookId?: unknown }).bookId : undefined;
  return event.bookId === undefined || typeof bookId !== "string" || bookId === event.bookId;
}

export interface Query<M extends Method> {
  data: Output<M> | undefined;
  error: ArcFailure | null;
  loading: boolean;
  reload: () => void;
}

export function useArcQuery<M extends Method>(method: M, input: Input<M> | null): Query<M> {
  const [data, setData] = useState<Output<M>>();
  const [error, setError] = useState<ArcFailure | null>(null);
  const [loading, setLoading] = useState(input !== null);
  const key = input === null ? null : JSON.stringify(input);
  const latest = useRef(0);

  const reload = useCallback(() => {
    if (key === null) { setData(undefined); setLoading(false); return; }
    const ticket = ++latest.current;
    setLoading(true);
    void call(method, JSON.parse(key) as Input<M>).then((result) => {
      if (ticket !== latest.current) return;
      setLoading(false);
      if (result.ok) { setData(result.value); setError(null); } else setError(result.error);
    });
  }, [method, key]);

  useEffect(() => { reload(); }, [reload]);
  useEffect(() => onChange((event) => {
    if (key !== null && shouldRefresh(method, JSON.parse(key), event)) reload();
  }), [method, key, reload]);

  return { data, error, loading, reload };
}

export function useArcAction<M extends Method>(method: M) {
  const [pending, setPending] = useState(false);
  const run = useCallback(async (input: Input<M>) => {
    setPending(true);
    try { return await call(method, input); } finally { setPending(false); }
  }, [method]);
  return { run, pending };
}
