import { defineConfig } from "vitest/config";
// Real databases with full disk syncs: several files at once can keep one test busy for more than the default 5 seconds.
export default defineConfig({ test: { include: ["tests/**/*.test.ts"], testTimeout: 20_000 } });
