import { describe, expect, it } from "vitest";
import { recipientOfSnapshotKind, submissionRecipient } from "./export-kinds";

describe("recipientOfSnapshotKind — кому подают снимок", () => {
  it("старые снимки gls_* — история, получатель GLS", () => {
    expect(recipientOfSnapshotKind("gls_package")).toBe("GLS");
    expect(recipientOfSnapshotKind("gls_file")).toBe("GLS");
  });
  it("новые снимки client_* — Auftraggeber", () => {
    expect(recipientOfSnapshotKind("client_package")).toBe("AUFTRAGGEBER");
    expect(recipientOfSnapshotKind("client_file")).toBe("AUFTRAGGEBER");
  });
  it("BNetzA и PQ-KEP по префиксу", () => {
    expect(recipientOfSnapshotKind("bnetza_checklist")).toBe("BNETZA");
    expect(recipientOfSnapshotKind("bnetza_file")).toBe("BNETZA");
    expect(recipientOfSnapshotKind("pq_package")).toBe("PQKEP");
    expect(recipientOfSnapshotKind("pq_ausfuellhilfe")).toBe("PQKEP");
  });
  it("незнакомый вид — «другое», а не падение", () => {
    expect(recipientOfSnapshotKind("xyz")).toBe("OTHER");
    expect(recipientOfSnapshotKind("")).toBe("OTHER");
  });
});

describe("submissionRecipient — новая отметка «подано»", () => {
  it("новые отметки пишут AUFTRAGGEBER, в том числе к старому снимку GLS", () => {
    expect(submissionRecipient(recipientOfSnapshotKind("gls_package"))).toBe("AUFTRAGGEBER");
    expect(submissionRecipient("AUFTRAGGEBER")).toBe("AUFTRAGGEBER");
  });
  it("остальные — как есть, чужое — null", () => {
    expect(submissionRecipient("BNETZA")).toBe("BNETZA");
    expect(submissionRecipient("PQKEP")).toBe("PQKEP");
    expect(submissionRecipient("OTHER")).toBe("OTHER");
    expect(submissionRecipient("DPD")).toBeNull();
    expect(submissionRecipient("")).toBeNull();
  });
});
