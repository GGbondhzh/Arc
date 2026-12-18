import { type ApiProvider, type BackendName, type Settings, type StageChoice } from "../../shared/domain.ts";
import { createAgyCli } from "./agy-cli.ts";
import { createApiBackend } from "./api.ts";
import type { ApiLedger } from "./api-ledger.ts";
import { createClaudeCli, estimateClaudeCall } from "./claude-cli.ts";
import type { Ledger } from "./ledger.ts";
import { MICRO } from "./pricing.ts";
import { createScripted } from "./scripted.ts";
import type { Backend } from "./types.ts";

export type KeyFetch = (provider: ApiProvider, signal?: AbortSignal) => Promise<string | null>;
export interface BackendDeps { ledger: Ledger; apiLedger: ApiLedger; key: KeyFetch }
export type BackendFactory = (choice: StageChoice, settings: Settings, deps: BackendDeps) => Backend;

const api: BackendFactory = ({ backend, effort }, { api }, { apiLedger, key }) =>
  createApiBackend({ model: backend, effort, ledger: apiLedger, cnyPerUsd: api.cnyPerUsd, key });

export const BACKEND_FACTORIES: Record<BackendName, BackendFactory> = {
  claude: ({ effort }, _settings, { ledger }) => ({ name: "claude", call: createClaudeCli({ ledger, effort }), estimate: estimateClaudeCall }),
  agy: ({ effort }, _settings, { ledger }) => createAgyCli({ ledger, effort }),
  "deepseek-flash": api,
  "deepseek-v4-pro": api,
  "gemini-3.5-flash-lite": api,
  "gemini-3.8-flash": api,
};

export function backendResolver(deps: BackendDeps, options: { scriptedDelayMs: number | null }) {
  return (choice: StageChoice, settings: Settings): Backend => {
    deps.ledger.dayLimit = settings.limits.day;
    deps.apiLedger.dayLimitMicro = Math.round(settings.api.dayCny * MICRO);
    if (options.scriptedDelayMs !== null) return createScripted({ ledger: deps.ledger, delayMs: options.scriptedDelayMs });
    return BACKEND_FACTORIES[choice.backend](choice, settings, deps);
  };
}
