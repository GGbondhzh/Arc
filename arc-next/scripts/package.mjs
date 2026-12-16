// npm run package → release/Arc Next-darwin-arm64/Arc Next.app, ad-hoc signed.
// Its own name, id, icon and data directory, so it lives beside the old Arc.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const root = join(import.meta.dirname, ".."), repo = join(root, "..");
// The packager is already installed for the old app; no second copy here.
const { packager } = await import(pathToFileURL(createRequire(join(repo, "apps", "desktop", "package.json")).resolve("@electron/packager")).href);
const { name, productName, version, license, type, main, dependencies } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const stage = mkdtempSync(join(tmpdir(), "arc-next-pack-"));
try {
  writeFileSync(join(stage, "package.json"), JSON.stringify({ name, productName, version, license, type, main }));
  for (const f of ["out", "LICENSE"]) cpSync(join(root, f), join(stage, f), { recursive: true });
  // React is bundled into the window; only zod is loaded at run time.
  cpSync(join(root, "node_modules", "zod"), join(stage, "node_modules", "zod"), { recursive: true });
  const icon = join(repo, "docs", "arc", "app-icon", "arc.icns");
  const [out] = await packager({
    dir: stage, out: join(root, "release"), overwrite: true, platform: "darwin", arch: "arm64", name: productName, appBundleId: "dev.arc.next", appVersion: version,
    appCategoryType: "public.app-category.productivity", ...(existsSync(icon) ? { icon } : {}), asar: false, prune: false, electronVersion: "45.5.0",
    extraResource: [join(root, "assets", "inkos-skills"), join(root, "LICENSE")], appCopyright: "Arc Next — AGPL-3.0-only. Writing Skills from InkOS (Narcooo)",
  });
  const bundle = join(out, `${productName}.app`);
  execFileSync("codesign", ["--force", "--deep", "--sign", "-", "--timestamp=none", bundle], { stdio: "inherit" });
  execFileSync("codesign", ["--verify", "--deep", "--strict", bundle], { stdio: "inherit" });
  console.log(bundle);
} finally { rmSync(stage, { recursive: true, force: true }); }
