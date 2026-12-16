// Regenerate only when deliberately re-vendoring from upstream: node scripts/skills-manifest.ts
import { writeFileSync } from "node:fs";
import { hashSkillFiles, SKILLS_DIR } from "../src/engine/skills/manifest.ts";

const files = hashSkillFiles(SKILLS_DIR);
writeFileSync(`${SKILLS_DIR}/MANIFEST.json`, `${JSON.stringify({
  source: "https://github.com/Narcooo/inkos", path: "packages/core/skills",
  commit: "9a46f831", license: "AGPL-3.0-only", files,
}, null, 2)}\n`);
console.log(Object.keys(files).length, "files");
