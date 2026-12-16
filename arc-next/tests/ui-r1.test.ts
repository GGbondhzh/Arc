import { describe, expect, it } from "vitest";
import {
  R1Error,
  createMockR1Client,
  formatR1Error,
} from "../src/ui/lib/r1-client.ts";

describe("R1 UI Mock Client & State Transitions", () => {
  it("approves a clean awaiting_author proposal, advances revision, bumps entity version, and marks older pending proposals stale", () => {
    const client = createMockR1Client();
    const before = client.getSnapshot();
    const linBefore = before.entities.find((e) => e.entityId === "char-lin-yan");
    expect(before.book.currentRevision).toBe(13);
    expect(linBefore?.version).toBe(3);

    const after = client.approveProposal("prop-014", { note: "伏笔回收顺畅" });
    expect(after.book.currentRevision).toBe(14);
    expect(after.book.committedChapters).toBe(14);

    const p14 = after.proposals.find((p) => p.id === "prop-014");
    expect(p14?.status).toBe("committed");
    expect(p14?.commitRevision).toBe(14);
    expect(p14?.decisionNote).toBe("伏笔回收顺畅");

    const linAfter = after.entities.find((e) => e.entityId === "char-lin-yan");
    expect(linAfter?.version).toBe(4);
    expect(linAfter?.history[0]?.proposalId).toBe("prop-014");

    // prop-015 had baseRevision=13, which is now behind r14 → marked stale
    const p15 = after.proposals.find((p) => p.id === "prop-015");
    expect(p15?.status).toBe("stale");
  });

  it("blocks approval when blocking conflicts are not explicitly overridden, and succeeds with overrideCodes", () => {
    const client = createMockR1Client();
    expect(() => client.approveProposal("prop-015")).toThrowError(R1Error);
    try {
      client.approveProposal("prop-015");
    } catch (err) {
      expect(err).toBeInstanceOf(R1Error);
      expect((err as R1Error).code).toBe("ARC_UNRESOLVED_CONFLICTS");
    }

    const after = client.approveProposal("prop-015", {
      overrideCodes: ["ARC_AUDIT_SECRET_LEAK"],
    });
    const p15 = after.proposals.find((p) => p.id === "prop-015");
    expect(p15?.status).toBe("committed");
    expect(p15?.overrideCodes).toEqual(["ARC_AUDIT_SECRET_LEAK"]);
  });

  it("rejects stale proposal approval with ARC_PROPOSAL_STALE", () => {
    const client = createMockR1Client();
    try {
      client.approveProposal("prop-011");
      expect.unreachable("should have thrown ARC_PROPOSAL_STALE");
    } catch (err) {
      expect(err).toBeInstanceOf(R1Error);
      expect((err as R1Error).code).toBe("ARC_PROPOSAL_STALE");
    }
  });

  it("reverts the latest committed proposal cleanly and rolls back entity version", () => {
    const client = createMockR1Client();
    const after = client.revertProposal("prop-013");
    expect(after.book.currentRevision).toBe(12);
    const p13 = after.proposals.find((p) => p.id === "prop-013");
    expect(p13?.status).toBe("reverted");

    const linAfter = after.entities.find((e) => e.entityId === "char-lin-yan");
    expect(linAfter?.version).toBe(2);
  });

  it("blocks revert with ARC_HUMAN_EDITED when chapter was manually edited after commit", () => {
    const client = createMockR1Client();
    try {
      client.revertProposal("prop-012");
      expect.unreachable("should have thrown ARC_HUMAN_EDITED");
    } catch (err) {
      expect(err).toBeInstanceOf(R1Error);
      expect((err as R1Error).code).toBe("ARC_HUMAN_EDITED");
      expect((err as R1Error).message).toContain("chapters/ch012.md");
    }
  });

  it("blocks revert with ARC_REVERT_NOT_LATEST when reverting a non-latest unedited commit", () => {
    const client = createMockR1Client();
    client.approveProposal("prop-014"); // advances to r14
    try {
      client.revertProposal("prop-013"); // r13 is no longer latest
      expect.unreachable("should have thrown ARC_REVERT_NOT_LATEST");
    } catch (err) {
      expect(err).toBeInstanceOf(R1Error);
      expect((err as R1Error).code).toBe("ARC_REVERT_NOT_LATEST");
    }
  });

  it("decides author preference candidates without mutating book story truth revision", () => {
    const client = createMockR1Client();
    const before = client.getSnapshot();

    const afterConfirm = client.decidePreference("pref-001", "confirm");
    expect(afterConfirm.book.currentRevision).toBe(before.book.currentRevision);
    expect(afterConfirm.entities).toEqual(before.entities);
    expect(afterConfirm.preferences.find((p) => p.id === "pref-001")?.status).toBe("confirmed");

    const afterReject = client.decidePreference("pref-002", "reject");
    expect(afterReject.preferences.find((p) => p.id === "pref-002")?.status).toBe("rejected");
  });

  it("formats all R1 error codes into clear Chinese alerts", () => {
    const codes = [
      "ARC_UNRESOLVED_CONFLICTS",
      "ARC_PROPOSAL_STALE",
      "ARC_HUMAN_EDITED",
      "ARC_REVERT_NOT_LATEST",
      "ARC_ILLEGAL_TRANSITION",
      "ARC_NOT_FOUND",
    ] as const;

    for (const code of codes) {
      const res = formatR1Error(new R1Error(code, "detail"));
      expect(res.code).toBe(code);
      expect(res.title.length).toBeGreaterThan(4);
      expect(res.detail).toBe("detail");
    }
  });
});
