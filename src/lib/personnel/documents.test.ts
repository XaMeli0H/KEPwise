import { describe, expect, it } from "vitest";
import { DOCUMENT_EXPIRY_WARN_DAYS, documentStatus } from "./documents";

const TODAY = "2026-06-14";

describe("documentStatus", () => {
  it("returns no_expiry when there is no expiry date (e.g. GLS Ausweis)", () => {
    expect(documentStatus(null, TODAY)).toBe("no_expiry");
  });
  it("returns expired when the date is in the past", () => {
    expect(documentStatus("2026-06-13", TODAY)).toBe("expired");
  });
  it("returns expiring within the warn window (60 days, spec M9)", () => {
    expect(documentStatus("2026-06-14", TODAY)).toBe("expiring"); // 0 days
    expect(documentStatus("2026-08-13", TODAY)).toBe("expiring"); // 60 days
  });
  it("returns ok beyond the warn window", () => {
    expect(documentStatus("2026-08-14", TODAY)).toBe("ok"); // 61 days
  });
  it("respects a custom warn window", () => {
    expect(documentStatus("2026-06-20", TODAY, 3)).toBe("ok");
    expect(documentStatus("2026-06-16", TODAY, 3)).toBe("expiring");
  });
  it("exposes the default warn window", () => {
    expect(DOCUMENT_EXPIRY_WARN_DAYS).toBe(60);
  });
});
