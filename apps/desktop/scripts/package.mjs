// Build Arc.app (+ .dmg) into ~/Arc/release. Ad-hoc signed (no Developer ID).
import { packager } from "@electron/packager";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { mkdtemp, rm, symlink, cp, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const desktop = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(desktop, "..", "..");
const release = join(repo, "release");
const app = join(desktop, "app");
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: "inherit", ...opts });

run("node", [join(desktop, "scripts", "bundle.mjs")]);
// sharp is loaded lazily (cover image conversion) and is native: install the darwin prebuilt next to the bundle.
run("npm", ["install", "--omit=dev", "--no-fund", "--no-audit", "--no-package-lock", "sharp@0.35.5"], { cwd: app });

await mkdir(release, { recursive: true });
const [appPath] = await packager({
  dir: app, out: release, overwrite: true, platform: "darwin", arch: "arm64",
  name: "Arc", executableName: "Arc", appBundleId: "dev.arc.studio", appCategoryType: "public.app-category.productivity",
  icon: join(desktop, "assets", "icon.icns"), asar: false, prune: false,
  appCopyright: "Arc — fork of InkOS (Narcooo), AGPL-3.0-only",
  electronVersion: "45.5.0",
  extendInfo: { NSHumanReadableCopyright: "Arc — based on InkOS · AGPL-3.0-only", LSMinimumSystemVersion: "12.0" },
});
const bundle = join(appPath, "Arc.app");
const frameworksDir = join(bundle, "Contents", "Frameworks");
if (existsSync(frameworksDir)) {
  for (const entry of readdirSync(frameworksDir)) {
    if (!entry.endsWith(".app")) continue;
    const plist = join(frameworksDir, entry, "Contents", "Info.plist");
    if (!existsSync(plist)) continue;
    try {
      execFileSync("/usr/libexec/PlistBuddy", ["-c", "Set :LSBackgroundOnly true", plist], { stdio: "ignore" });
    } catch {
      execFileSync("/usr/libexec/PlistBuddy", ["-c", "Add :LSBackgroundOnly bool true", plist], { stdio: "ignore" });
    }
  }
}
// Ad-hoc signature (no Apple Developer ID available): Gatekeeper will ask on first open.
run("codesign", ["--force", "--deep", "--sign", "-", "--timestamp=none", bundle]);
run("codesign", ["--verify", "--deep", "--strict", bundle]);

const stage = await mkdtemp(join(tmpdir(), "arc-dmg-"));
await cp(bundle, join(stage, "Arc.app"), { recursive: true, verbatimSymlinks: true });
await symlink("/Applications", join(stage, "Applications"));
const dmg = join(release, "Arc-0.1.0-arm64.dmg");
await rm(dmg, { force: true });
run("hdiutil", ["create", "-volname", "Arc", "-srcfolder", stage, "-ov", "-format", "UDZO", dmg]);
await rm(stage, { recursive: true, force: true });
console.log(JSON.stringify({ app: bundle, dmg }));
