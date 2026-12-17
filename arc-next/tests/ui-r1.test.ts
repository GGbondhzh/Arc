import { describe, expect, it } from "vitest";
import { BACKENDS, DEFAULT_SETTINGS, STAGES, effortFor } from "../src/shared/domain.ts";
import { ERROR_CODES, type Entity } from "../src/shared/ipc.ts";
import {
  DIMENSION_LABEL,
  EVAL_GROUP_LABEL,
  JUDGE_ASPECT_LABEL,
  KEY_CARD_STATE_LABEL,
  KEY_TEST_ERROR_LABEL,
  KIND_LABEL,
  LANGUAGE_LABEL,
  STAGE_LABEL,
  entitySummary,
  entityTitle,
  extractHumanEdited,
  extractStaleCitations,
  formatArcError,
  formatBodyPreview,
  formatCheckedAt,
  formatCny,
  formatPatchSummary,
  formatPreferenceRule,
  getKeyCardState,
  locateQuoteRange,
} from "../src/ui/lib/arc-client.ts";
import { quotaPercent } from "../src/ui/components/SettingsPanel.tsx";

describe("R1 UI Contract Helpers (arc-client)", () => {
  it("formats all 11 real engine ERROR_CODES into Chinese alerts", () => {
    for (const code of ERROR_CODES) {
      const res = formatArcError({ code, message: `msg-${code}` });
      expect(res.code).toBe(code);
      expect(res.title.length).toBeGreaterThan(4);
      expect(res.detail).toBe(`msg-${code}`);
    }
  });

  it("extracts HUMAN_EDITED committed & current texts without offering force override", () => {
    const res = formatArcError({
      code: "HUMAN_EDITED",
      message: "作者改过这一章",
      details: { committed: "原提交正文", current: "作者手改正文" },
    });
    expect(res.title).toContain("你改过这一章");
    expect(res.humanEdited).toEqual({
      committed: "原提交正文",
      current: "作者手改正文",
    });
    expect(extractHumanEdited({ committed: 123 })).toBeUndefined();
  });

  it("extracts INVALID / CONFLICT problems array when provided", () => {
    const res = formatArcError({
      code: "CONFLICT",
      message: "存在实体冲突",
      details: { problems: ["character:lin_yan 已更新"] },
    });
    expect(res.problems).toEqual(["character:lin_yan 已更新"]);
  });

  it("formats titles and summaries across all 9 real domain KINDS", () => {
    const samples: Entity[] = [
      { kind: "character", id: "lin_yan", version: 1, revision: 1, body: { name: "林砚", traits: ["钟表匠"], notes: "旧港南区" } },
      { kind: "setting", id: "sunken_bell", version: 1, revision: 1, body: { title: "沉钟潮汐律", body: "朔望大潮自鸣", keywords: ["大潮"] } },
      { kind: "secret", id: "heron_page3", version: 1, revision: 1, body: { description: "白鹭号第三页舱单" } },
      { kind: "knowledge", id: "k_shen_page3", version: 1, revision: 1, body: { characterId: "shen_chi", secretId: "heron_page3", sinceChapter: 3 } },
      { kind: "item", id: "brass_key", version: 1, revision: 1, body: { name: "锈铜钥匙", holderId: "lin_yan" } },
      { kind: "hook", id: "h_key", version: 1, revision: 1, body: { description: "七号防波堤钥匙", status: "open", plantedChapter: 4, dueByChapter: 14, note: "" } },
      { kind: "event", id: "ev_tide", version: 1, revision: 1, body: { day: 7, chapter: 13, description: "沉钟三鸣", flashback: false } },
      { kind: "fact", id: "f_clock", version: 1, revision: 1, body: { subject: "石英表", predicate: "不受影响", object: "沉钟停摆", fromChapter: 8, untilChapter: null } },
      { kind: "summary", id: "sum_ch1", version: 1, revision: 1, body: { chapter: 1, events: "林砚在旧港修表", changes: "初登场" } },
    ];

    for (const entity of samples) {
      expect(KIND_LABEL[entity.kind].length).toBeGreaterThan(0);
      expect(entityTitle(entity).length).toBeGreaterThan(0);
      expect(entitySummary(entity).length).toBeGreaterThan(0);
    }
  });

  it("formats all 3 real PreferenceRule types", () => {
    expect(formatPreferenceRule({ type: "avoid_word", word: "不由得" }).title).toContain("不由得");
    expect(formatPreferenceRule({ type: "max_sentence", chars: 45 }).title).toContain("45");
    expect(formatPreferenceRule({ type: "style", topic: "对白", instruction: "少用副词" })).toEqual({
      title: "对白",
      detail: "少用副词",
    });
  });

  it("formats null and object bodies safely for diff display", () => {
    expect(formatBodyPreview(null)).toContain("无");
    expect(formatBodyPreview({ name: "林砚" })).toContain("林砚");
  });

  it("computes clamped quota percentage safely", () => {
    expect(quotaPercent(0, 2_000_000)).toBe(0);
    expect(quotaPercent(344_628, 2_000_000)).toBe(17.2);
    expect(quotaPercent(3_000_000, 2_000_000)).toBe(100);
    expect(quotaPercent(100, 0)).toBe(0);
  });

  it("extracts STALE citations so UI can offer acknowledgeStale confirmation", () => {
    const res = formatArcError({
      code: "STALE",
      message: "依据已变更",
      details: {
        citations: [{ source: "entity", id: "core_rule", label: "沉钟潮汐律", usedVersion: 1, currentVersion: 2 }],
      },
    });
    expect(res.title).toContain("仍然确认");
    expect(res.staleCitations).toEqual([
      { source: "entity", id: "core_rule", label: "沉钟潮汐律", usedVersion: 1, currentVersion: 2 },
    ]);
    expect(extractStaleCitations({ citations: [] })).toBeUndefined();
  });

  it("covers all R3 stages, languages, four review dimensions, and blocking CONFLICT issues", () => {
    for (const stage of STAGES) {
      expect(STAGE_LABEL[stage].name.length).toBeGreaterThan(0);
      expect(DEFAULT_SETTINGS.stages[stage]).toBeDefined();
    }
    expect(LANGUAGE_LABEL.zh.title).toBe("中文直写");
    expect(LANGUAGE_LABEL["en-zh"].title).toBe("英文设定直出中文");
    expect(Object.keys(DIMENSION_LABEL)).toEqual(["character", "hook", "timeline", "style"]);

    const res = formatArcError({
      code: "CONFLICT",
      message: "存在阻断问题",
      details: {
        issues: [{ code: "HOOK_OVERDUE", message: "伏笔超期", quote: null, fact: "hook/old_map" }],
      },
    });
    expect(res.title).toContain("放行理由");
    expect(res.blockingIssues?.[0]?.code).toBe("HOOK_OVERDUE");
    expect(res.blockingIssues?.[0]?.fact).toBe("hook/old_map");
  });

  it("formats API yuan costs (4 decimals, Gemini free tier, unknown cap) and effortFor downgrade", () => {
    expect(formatCny(0.0312)).toBe("¥0.0312");
    expect(formatCny(0, { backend: "gemini-3.8-flash" })).toBe("¥0（免费层）");
    expect(formatCny(0.125, { backend: "deepseek-flash", unknown: true })).toBe("¥0.1250（按上限估计）");
    expect(effortFor("deepseek-flash", "medium")).toBe("low");
    expect(effortFor("deepseek-flash", "high")).toBe("high");
    expect(BACKENDS["deepseek-flash"].billing).toBe("api");
    expect(BACKENDS["gemini-3.8-flash"].note).toContain("免费层");
  });

  it("formats R4 patches, locates judge quotes, and covers eval groups & judge aspects", () => {
    expect(formatPatchSummary(null)).toContain("内置");
    expect(formatPatchSummary({ target: "note", stage: "extract", text: "保留原背景" })).toContain("保留原背景");
    expect(formatPatchSummary({ target: "recall", maxPassages: 12 })).toContain("12");
    expect(locateQuoteRange("旧港夜雾低垂，沉钟三鸣。", "沉钟三鸣")).toEqual({ start: 7, end: 11 });
    expect(locateQuoteRange("旧港夜雾低垂", "不存在")).toBeNull();
    expect(Object.keys(EVAL_GROUP_LABEL)).toEqual(["regression", "backlog", "safety", "holdout"]);
    expect(Object.keys(JUDGE_ASPECT_LABEL)).toEqual(["plot", "character", "dialogue", "prose", "pace"]);
  });

  it("maps API key card states, error labels, and check timestamps", () => {
    expect(getKeyCardState(false, null)).toBe("unconfigured");
    expect(getKeyCardState(true, null)).toBe("untested");
    expect(
      getKeyCardState(true, {
        provider: "deepseek",
        ok: true,
        checkedAt: "2026-12-17T05:30:00.000Z",
        latencyMs: 120,
        balance: "¥10.00",
        costCny: 0,
        errorKind: null,
        message: "连接正常",
      }),
    ).toBe("ok");
    expect(
      getKeyCardState(true, {
        provider: "gemini",
        ok: false,
        checkedAt: "2026-12-17T05:30:00.000Z",
        latencyMs: 88,
        balance: null,
        costCny: 0,
        errorKind: "invalid_key",
        message: "Key 无效",
      }),
    ).toBe("failed");

    expect(KEY_CARD_STATE_LABEL).toEqual({
      unconfigured: "未配置",
      untested: "已配置未检测",
      ok: "连接正常",
      failed: "连接失败",
    });
    expect(Object.keys(KEY_TEST_ERROR_LABEL)).toEqual(["invalid_key", "network", "rate_limit", "timeout", "other"]);
    expect(formatCheckedAt("2026-12-17T05:30:15.000Z")).toMatch(/^\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    expect(formatCheckedAt("not-a-date")).toBe("not-a-date");
  });
});
