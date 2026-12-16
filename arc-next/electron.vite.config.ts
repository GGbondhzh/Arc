import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "electron-vite";

export default defineConfig({
  main: { build: { rollupOptions: { input: { index: resolve("src/main/index.ts"), engine: resolve("src/engine/main.ts") } } } },
  preload: { build: { rollupOptions: { input: resolve("src/preload/index.ts"), output: { format: "cjs", entryFileNames: "[name].cjs" } } } },
  renderer: { root: "src/ui", plugins: [react(), tailwindcss()], build: { rollupOptions: { input: resolve("src/ui/index.html") } } },
});
