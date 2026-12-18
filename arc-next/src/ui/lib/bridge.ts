import type { ArcApi, ChangeEvent, Input, Method, Output, Result } from "../../shared/ipc.ts";

declare global {
  interface Window {
    arc: ArcApi;
  }
}

export const BRIDGE_MISSING = "未检测到 Electron 引擎通道，请在 Arc Next 桌面应用中打开。";

export const bridge = (): ArcApi | undefined => (typeof window === "undefined" ? undefined : (window as { arc?: ArcApi }).arc);

export async function call<M extends Method>(method: M, input: Input<M>): Promise<Result<Output<M>>> {
  const api = bridge();
  if (!api) return { ok: false, error: { code: "INTERNAL", message: BRIDGE_MISSING } };
  return api.request(method, input);
}

export function onChange(listener: (event: ChangeEvent) => void): () => void {
  return bridge()?.onChange(listener) ?? (() => {});
}
