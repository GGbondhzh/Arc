// node scripts/dmg.mjs [bundle.app] [out.dmg]
// Wraps the ad-hoc signed Arc Next.app into a UDZO .dmg with an /Applications symlink.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const root = join(import.meta.dirname, "..");
const { productName, version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const bundle = process.argv[2] ?? join(root, "release", `${productName}-darwin-arm64`, `${productName}.app`);
const dmg = process.argv[3] ?? join(root, "release", `${productName.replace(/\s+/g, "-")}-${version}-arm64.dmg`);
if (!existsSync(bundle)) throw new Error(`App bundle not found: ${bundle}. Run npm run package first.`);

execFileSync("codesign", ["--verify", "--deep", "--strict", bundle], { stdio: "inherit" });
mkdirSync(dirname(dmg), { recursive: true });

const stage = mkdtempSync(join(tmpdir(), "arc-next-dmg-"));
try {
  cpSync(bundle, join(stage, `${productName}.app`), { recursive: true, verbatimSymlinks: true });
  symlinkSync("/Applications", join(stage, "Applications"));
  rmSync(dmg, { force: true });
  execFileSync("hdiutil", ["create", "-volname", productName, "-srcfolder", stage, "-ov", "-format", "UDZO", dmg], { stdio: "inherit" });
  console.log(dmg);
} finally {
  rmSync(stage, { recursive: true, force: true });
}
