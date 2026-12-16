import type { BackendName } from "../../shared/domain.ts";
import type { Usage } from "./ledger.ts";

/** US dollars per million tokens, off-peak and peak. Read from api-docs.deepseek.com/quick_start/pricing on 2026-12-16. */
interface Price { input: [number, number]; cacheRead: [number, number]; output: [number, number] }
const PRICES: Partial<Record<BackendName, Price>> = {
  "deepseek-flash": { input: [0.15, 0.3], cacheRead: [0.003, 0.006], output: [0.6, 1.2] },
  "deepseek-v4-pro": { input: [0.66, 1.32], cacheRead: [0.022, 0.044], output: [1.98, 3.96] },
  // Gemini's free tier.
  "gemini-3.5-flash-lite": { input: [0, 0], cacheRead: [0, 0], output: [0, 0] },
  "gemini-3.8-flash": { input: [0, 0], cacheRead: [0, 0], output: [0, 0] },
};

/**
 * 9–12 and 14–18 Beijing time, Monday to Friday. Chinese public holidays are off-peak at DeepSeek,
 * but Arc has no holiday calendar and charges them as peak: too much, never too little.
 */
export function isPeak(at: Date): boolean {
  const beijing = new Date(at.getTime() + 8 * 3_600_000), day = beijing.getUTCDay(), hour = beijing.getUTCHours();
  return day >= 1 && day <= 5 && ((hour >= 9 && hour < 12) || (hour >= 14 && hour < 18));
}

/** Money is kept in whole millionths of a yuan, rounded up. One dollar per million tokens is one millionth of a dollar per token. */
export function priceMicro(model: BackendName, usage: Usage, peak: boolean, cnyPerUsd: number): number {
  const price = PRICES[model];
  if (!price) throw new RangeError(`no price for ${model}`);
  const i = peak ? 1 : 0;
  // toFixed first: 0.1 * 3 style noise must not round a whole amount up.
  return Math.ceil(Number((((usage.input + usage.cacheWrite) * price.input[i] + usage.cacheRead * price.cacheRead[i] + usage.output * price.output[i]) * cnyPerUsd).toFixed(6)));
}
export const MICRO = 1_000_000;
export const yuan = (micro: number) => `¥${(micro / MICRO).toFixed(4)}`;
