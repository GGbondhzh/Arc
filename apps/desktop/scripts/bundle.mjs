// Bundle the Studio server into app/server/server.mjs and stage static assets.
import { build } from "esbuild";
import { cp, mkdir, rm, writeFile, readFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const desktop = join(here, "..");
const repo = join(desktop, "..", "..");
const app = join(desktop, "app");
await rm(app, { recursive: true, force: true });
await mkdir(join(app, "server"), { recursive: true });

await build({
  entryPoints: [join(desktop, "src", "server-entry.mjs")],
  outfile: join(app, "server", "dist", "server.mjs"),
  bundle: true, platform: "node", format: "esm", target: "node22",
  external: ["sharp", "electron"],
  banner: { js: "import { createRequire as __arcCreateRequire } from 'node:module'; const require = __arcCreateRequire(import.meta.url);" },
  logLevel: "warning",
  legalComments: "eof",
});

// core's builtin skills are resolved as new URL("../../skills", import.meta.url) → app/skills
await cp(join(repo, "packages", "core", "skills"), join(app, "skills"), { recursive: true });
// Built Studio client
await cp(join(repo, "packages", "studio", "dist"), join(app, "static"), {
  recursive: true,
  filter: (src) => !src.includes(`${join("dist", "api")}`) && !/\.test\./.test(src),
});
await cp(join(desktop, "src", "main.cjs"), join(app, "main.cjs"));
await cp(join(repo, "LICENSE"), join(app, "LICENSE"));
const pkg = JSON.parse(await readFile(join(desktop, "package.json"), "utf-8"));
await writeFile(join(app, "package.json"), JSON.stringify({
  name: "arc", productName: "Arc", version: pkg.version, description: pkg.description,
  license: "AGPL-3.0-only", main: "main.cjs", type: "commonjs",
}, null, 2));
console.log("bundled →", app);
