import { ModelError } from "./errors.ts";
import { usageTotal } from "./ledger.ts";
import type { Backend, ModelCall } from "./types.ts";

export function withSpend(backend: Backend): { call: ModelCall; spend: { tokens: number; costMicro: number } } {
  const spend = { tokens: 0, costMicro: 0 };
  const call: ModelCall = async (request) => {
    try {
      const reply = await backend.call(request);
      spend.tokens += usageTotal(reply.usage); spend.costMicro += reply.costMicro ?? 0;
      return reply;
    } catch (error) {
      if (error instanceof ModelError) { spend.tokens += error.charged; spend.costMicro += error.costMicro; }
      throw error;
    }
  };
  return { call, spend };
}
