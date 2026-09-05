import { describe, expect, it } from "vitest";
import {
  cardHealth,
  daysUntilExpiry,
  maskCardNumber,
  needsAttention,
  limitProgress,
  monthStart,
  normProgress,
  overspendPct,
} from "./logic";

const today = "2026-09-05";

describe("daysUntilExpiry", () => {
  it("counts days, negative when past", () => {
    expect(daysUntilExpiry("2026-09-20", today)).toBe(15);
    expect(daysUntilExpiry("2026-09-01", today)).toBe(-4);
    expect(daysUntilExpiry(null, today)).toBeNull();
  });
});

describe("cardHealth", () => {
  it("status wins over expiry date", () => {
    expect(cardHealth("blocked", "2027-01-01", today)).toBe("blocked");
    expect(cardHealth("lost", "2027-01-01", today)).toBe("lost");
    expect(cardHealth("archived", "2020-01-01", today)).toBe("archived");
  });
  it("derives expiry state for active cards", () => {
    expect(cardHealth("active", "2027-01-01", today)).toBe("ok");
    expect(cardHealth("active", "2026-09-20", today)).toBe("expiring");
    expect(cardHealth("active", "2026-08-01", today)).toBe("expired");
    expect(cardHealth("active", null, today)).toBe("ok");
  });
  it("respects the warning window", () => {
    expect(cardHealth("active", "2026-10-04", today, 30)).toBe("expiring");
    expect(cardHealth("active", "2026-10-06", today, 30)).toBe("ok");
  });
});

describe("needsAttention", () => {
  it("flags everything except ok and archived", () => {
    expect(needsAttention("ok")).toBe(false);
    expect(needsAttention("archived")).toBe(false);
    expect(needsAttention("expiring")).toBe(true);
    expect(needsAttention("expired")).toBe(true);
    expect(needsAttention("blocked")).toBe(true);
    expect(needsAttention("lost")).toBe(true);
  });
});

describe("maskCardNumber", () => {
  it("shows only the last four digits", () => {
    expect(maskCardNumber("7008123456789012")).toBe("•••• 9012");
    expect(maskCardNumber("9012")).toBe("9012");
  });
});

describe("overspendPct / normProgress", () => {
  it("computes deviation from the norm", () => {
    expect(overspendPct(12.4, 9.8)).toBe(27);
    expect(overspendPct(8.9, 9.5)).toBe(-6);
    expect(overspendPct(9.5, 9.5)).toBe(0);
  });
  it("is null without actual or norm", () => {
    expect(overspendPct(null, 9.5)).toBeNull();
    expect(overspendPct(9.5, null)).toBeNull();
    expect(overspendPct(9.5, 0)).toBeNull();
  });
  it("progress is the share of the norm used", () => {
    expect(normProgress(9.5, 9.5)).toBe(100);
    expect(normProgress(12.4, 9.8)).toBe(127);
    expect(normProgress(null, 9.5)).toBeNull();
  });
});

describe("monthStart / limitProgress", () => {
  it("month start is the 1st of the current month", () => {
    expect(monthStart("2026-09-05")).toBe("2026-09-01");
    expect(monthStart("2026-01-31")).toBe("2026-01-01");
  });
  it("limit progress is the share used", () => {
    expect(limitProgress(100, 200)).toBe(50);
    expect(limitProgress(240, 200)).toBe(120);
    expect(limitProgress(0, 200)).toBe(0);
    expect(limitProgress(50, null)).toBeNull();
  });
});
