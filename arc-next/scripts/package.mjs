// npm run package → release/Arc Next-darwin-arm64/Arc Next.app.
// Signs with stable local certificate "Arc Next Local Signing" when present (so macOS Keychain
// ACLs for "Arc Next Safe Storage" stay valid across rebuilds), falling back to ad-hoc ("-").
// Override with ARC_NEXT_SIGN_IDENTITY="..." (or "-" to force ad-hoc). See docs/SIGNING.md.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const DEFAULT_SIGN_IDENTITY = "Arc Next Local Signing";

function markHelpersBackgroundOnly(bundlePath) {
  const frameworksDir = join(bundlePath, "Contents", "Frameworks");
  if (!existsSync(frameworksDir)) return;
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

function resolveSignIdentity() {
  const override = process.env.ARC_NEXT_SIGN_IDENTITY?.trim();
  if (override) return override;
  try {
    const out = execFileSync("security", ["find-identity", "-p", "codesigning"], { encoding: "utf8" });
    if (out.includes(`"${DEFAULT_SIGN_IDENTITY}"`)) return DEFAULT_SIGN_IDENTITY;
  } catch {
    // Fall through to ad-hoc if security CLI is unavailable.
  }
  console.warn(
    `[package] 未找到代码签名证书 "${DEFAULT_SIGN_IDENTITY}"，回退到 ad-hoc ("-") 签名；重打包后 macOS 钥匙串会再次弹窗。配置方法见 arc-next/docs/SIGNING.md。`,
  );
  return "-";
}

const root = join(import.meta.dirname, ".."), repo = join(root, "..");
// The packager is already installed for the old app; no second copy here.
const { packager } = await import(pathToFileURL(createRequire(join(repo, "apps", "desktop", "package.json")).resolve("@electron/packager")).href);
const { name, productName, version, license, type, main } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const signIdentity = resolveSignIdentity();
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
  markHelpersBackgroundOnly(bundle);
  console.log(`[package] codesign identity: ${signIdentity}`);
  execFileSync("codesign", ["--force", "--deep", "--sign", signIdentity, "--timestamp=none", bundle], { stdio: "inherit" });
  execFileSync("codesign", ["--verify", "--deep", "--strict", bundle], { stdio: "inherit" });
  const reqOut = execFileSync("codesign", ["-d", "-r", "-", bundle], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  console.log(reqOut.trim());
  console.log(bundle);
} finally { rmSync(stage, { recursive: true, force: true }); }
