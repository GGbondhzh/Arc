import type { StoryTruth } from "./truth.js";

/**
 * Versioned world-setting citations: a citation pins settingId + version.
 * When the setting is edited (version bumps) or deleted, the citation is stale
 * and any draft/audit relying on it must be re-checked.
 */
export interface SettingCitation {
  readonly settingId: string;
  readonly version: number;
  readonly excerpt: string;
}

export type CitationStatus = "valid" | "stale" | "missing";

export interface SettingSearchOptions {
  readonly limit?: number;
}

export function citeSetting(truth: StoryTruth, settingId: string): SettingCitation {
  const setting = truth.settings[settingId];
  if (!setting) throw new Error(`Unknown setting "${settingId}"`);
  return { settingId, version: setting.version, excerpt: setting.body.slice(0, 120) };
}

export function citationStatus(citation: SettingCitation, truth: StoryTruth): CitationStatus {
  const setting = truth.settings[citation.settingId];
  if (!setting) return "missing";
  return setting.version === citation.version ? "valid" : "stale";
}

export function staleCitations(citations: ReadonlyArray<SettingCitation>, truth: StoryTruth): SettingCitation[] {
  return citations.filter((c) => citationStatus(c, truth) !== "valid");
}

/**
 * Deterministic keyword retrieval over settings. Scores keyword hits (weight 2)
 * and title/body substring hits (weight 1); ties break by id for stable output.
 */
export function searchSettings(truth: StoryTruth, query: string, options: SettingSearchOptions = {}): SettingCitation[] {
  const terms = query.toLowerCase().split(/[\s,，、]+/).filter(Boolean);
  if (terms.length === 0) return [];
  const scored = Object.values(truth.settings).map((setting) => {
    const keywords = setting.keywords.map((k) => k.toLowerCase());
    const text = `${setting.title}\n${setting.body}`.toLowerCase();
    let score = 0;
    for (const term of terms) {
      if (keywords.includes(term)) score += 2;
      else if (text.includes(term)) score += 1;
    }
    return { setting, score };
  });
  return scored
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || a.setting.id.localeCompare(b.setting.id))
    .slice(0, options.limit ?? 3)
    .map(({ setting }) => ({ settingId: setting.id, version: setting.version, excerpt: setting.body.slice(0, 120) }));
}
