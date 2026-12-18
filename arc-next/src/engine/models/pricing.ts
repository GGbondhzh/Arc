import type { BackendName } from "../../shared/domain.ts";
import type { Usage } from "./ledger.ts";

interface Price { input: [number, number]; cacheRead: [number, number]; output: [number, number] }
const PRICES: Partial<Record<BackendName, Price>> = {
  "deepseek-flash": { input: [0.15, 0.3], cacheRead: [0.003, 0.006], output: [0.6, 1.2] },
  "deepseek-v4-pro": { input: [0.66, 1.32], cacheRead: [0.022, 0.044], output: [1.98, 3.96] },
  "gemini-3.5-flash-lite": { input: [0, 0], cacheRead: [0, 0], output: [0, 0] },
  "gemini-3.8-flash": { input: [0, 0], cacheRead: [0, 0], output: [0, 0] },
};

export function isPeak(at: Date): boolean {
  const beijing = new Date(at.getTime() + 8 * 3_600_000), day = beijing.getUTCDay(), hour = beijing.getUTCHours();
  return day >= 1 && day <= 5 && ((hour >= 9 && hour < 12) || (hour >= 14 && hour < 18));
}

export function priceMicro(model: BackendName, usage: Usage, peak: boolean, cnyPerUsd: number): number {
  const price = PRICES[model];
  if (!price) throw new RangeError(`no price for ${model}`);
  const i = peak ? 1 : 0;
  return Math.ceil(Number((((usage.input + usage.cacheWrite) * price.input[i] + usage.cacheRead * price.cacheRead[i] + usage.output * price.output[i]) * cnyPerUsd).toFixed(6)));
}
export const MICRO = 1_000_000;
export const yuan = (micro: number) => `¥${(micro / MICRO).toFixed(4)}`;
