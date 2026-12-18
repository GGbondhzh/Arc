import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { loadSkillPacks } from "../src/engine/skills/packs.ts";
import { hashSkillFiles, SKILLS_DIR } from "../src/engine/skills/manifest.ts";

it("vendored InkOS Skills are byte-identical to the recorded upstream commit", () => {
  const manifest = JSON.parse(readFileSync(`${SKILLS_DIR}/MANIFEST.json`, "utf8"));
  expect(manifest).toMatchObject({ commit: "9a46f831", license: "AGPL-3.0-only" });
  expect(Object.keys(manifest.files).filter((f) => f.endsWith("/SKILL.md"))).toHaveLength(21);
  expect(manifest.files).toHaveProperty("LICENSE");
  expect(hashSkillFiles(SKILLS_DIR)).toEqual(manifest.files);
});

describe("Arc's own skills", () => {
  const packs = loadSkillPacks(SKILLS_DIR);
  it("loads the second batch in Arc's own words, without vendored text", () => {
    for (const name of ["import", "continue", "fanfic", "sidestory", "imitation", "breakdown"] as const) {
      const text = packs.zh[name].text;
      expect(text.length).toBeGreaterThan(400);
      expect(text).not.toMatch(/InkOS|Use this skill|canon/i);
    }
    expect(packs.zh.works.text).toContain("# 拆书");
    expect(packs.zh.works.text).toContain("# 仿写");
  });
});
