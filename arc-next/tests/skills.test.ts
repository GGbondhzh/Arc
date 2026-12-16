import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { hashSkillFiles, SKILLS_DIR } from "../src/engine/skills/manifest.ts";

it("vendored InkOS Skills are byte-identical to the recorded upstream commit", () => {
  const manifest = JSON.parse(readFileSync(`${SKILLS_DIR}/MANIFEST.json`, "utf8"));
  expect(manifest).toMatchObject({ commit: "9a46f831", license: "AGPL-3.0-only" });
  expect(Object.keys(manifest.files).filter((f) => f.endsWith("/SKILL.md"))).toHaveLength(21);
  expect(manifest.files).toHaveProperty("LICENSE");
  expect(hashSkillFiles(SKILLS_DIR)).toEqual(manifest.files);
});
