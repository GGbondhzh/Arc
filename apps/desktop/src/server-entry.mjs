// Arc desktop: Studio server process (run by Electron with ELECTRON_RUN_AS_NODE=1).
// Env: ARC_PROJECT_ROOT, ARC_PORT, ARC_STATIC_DIR. Binds 127.0.0.1 only.
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { startStudioServer } from "../../../packages/studio/dist/api/server.js";
import { arc } from "../../../packages/core/dist/index.js";

const root = process.env.ARC_PROJECT_ROOT;
const port = Number(process.env.ARC_PORT);
const staticDir = process.env.ARC_STATIC_DIR;
if (!root || !Number.isInteger(port) || !staticDir) {
  console.error("[arc-desktop] missing ARC_PROJECT_ROOT / ARC_PORT / ARC_STATIC_DIR");
  process.exit(2);
}

await mkdir(root, { recursive: true });
// First launch: seed the scripted demo book (no model, no quota) so the workbench has real data.
const demoTruth = join(root, "works", "ember-sect", "source", "arc", "truth", "story_truth.json");
if (!existsSync(join(root, "inkos.json")) && !existsSync(demoTruth)) {
  const summary = await arc.runArcDemo({ workDir: root, chapters: 3, log: () => undefined });
  console.log(`[arc-desktop] seeded demo book: chapters ${summary.chaptersCommitted.join(",")}, truth r${summary.finalTruthRevision}`);
}
// Default model backend: the user's logged-in local claude CLI (subscription; no API key).
const modelConfig = join(root, ".inkos", "arc-model.json");
if (!existsSync(modelConfig)) {
  await mkdir(join(root, ".inkos"), { recursive: true });
  await writeFile(modelConfig, `${JSON.stringify({ backend: "claude-cli", model: "opus", effort: "medium" }, null, 2)}\n`, "utf-8");
  console.log("[arc-desktop] wrote .inkos/arc-model.json (backend claude-cli, opus, medium)");
}

await startStudioServer(root, port, { staticDir, hostname: "127.0.0.1" });
console.log(`[arc-desktop] ready on 127.0.0.1:${port}`);
process.send?.({ type: "ready", port });
