import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

/** Vendored InkOS Skills: kept byte-for-byte, verified by hash. Arc's own additions belong elsewhere. */
export const SKILLS_DIR = fileURLToPath(new URL("../../../assets/inkos-skills", import.meta.url));

export function hashSkillFiles(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile() && entry.name !== "MANIFEST.json" && entry.name !== ".DS_Store") {
        out[relative(root, path)] = createHash("sha256").update(readFileSync(path)).digest("hex");
      }
    }
  };
  walk(root);
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}

/** Throws if any vendored file was changed, added or removed. Returns the number of Skills. */
export function verifySkills(root: string): number {
  const { files } = JSON.parse(readFileSync(join(root, "MANIFEST.json"), "utf8")) as { files: Record<string, string> };
  const actual = hashSkillFiles(root);
  const changed = [...new Set([...Object.keys(files), ...Object.keys(actual)])].filter((f) => files[f] !== actual[f]);
  if (changed.length) throw new Error(`Skill 文件与入库版本不一致：${changed.slice(0, 5).join(", ")}`);
  return Object.keys(files).filter((f) => f.endsWith("/SKILL.md")).length;
}
