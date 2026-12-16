// Render assets/icon.svg → assets/icon.icns (needs Google Chrome + @playwright/test from packages/studio, and macOS iconutil/sips).
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdir, rm, readFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
const desktop = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(join(desktop, "..", "..", "packages", "studio", "package.json"));
const { chromium } = require("@playwright/test");
const svg = await readFile(join(desktop, "assets", "icon.svg"), "utf-8");
const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1024, height: 1024 }, deviceScaleFactor: 1 });
await page.setContent(`<html><body style="margin:0;background:transparent">${svg}</body></html>`);
const png = join(desktop, "build", "icon-1024.png");
await mkdir(join(desktop, "build"), { recursive: true });
await page.locator("svg").screenshot({ path: png, omitBackground: true });
await browser.close();
const set = join(desktop, "build", "icon.iconset");
await rm(set, { recursive: true, force: true });
await mkdir(set, { recursive: true });
for (const size of [16, 32, 128, 256, 512]) {
  execFileSync("sips", ["-z", String(size), String(size), png, "--out", join(set, `icon_${size}x${size}.png`)], { stdio: "ignore" });
  execFileSync("sips", ["-z", String(size * 2), String(size * 2), png, "--out", join(set, `icon_${size}x${size}@2x.png`)], { stdio: "ignore" });
}
execFileSync("iconutil", ["-c", "icns", set, "-o", join(desktop, "assets", "icon.icns")]);
console.log("icon →", join(desktop, "assets", "icon.icns"));
