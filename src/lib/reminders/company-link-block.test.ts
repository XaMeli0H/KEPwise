import { describe, expect, it } from "vitest";
import type { CompanyLinkView } from "@/lib/actions/company-links";
import { companyLinkReminders } from "./company-link-block";
import { reminderDetail, reminderTitle } from "./detail";

const link = (over: Partial<CompanyLinkView> = {}): CompanyLinkView => ({
  id: "l1",
  status: "proposed",
  otherCompany: { id: "c2", name: "Nord Logistik GmbH" },
  myConfirmedAt: null,
  otherConfirmedAt: null,
  proposedAt: "2026-10-07T09:00:00Z",
  ...over,
});
const base = { isOwner: true, canWrite: true };

describe("напоминание «Платформа предлагает связать фирму»", () => {
  it("владелец стороны без подтверждения получает жёлтую строку company-link-<id>", () => {
    const [r] = companyLinkReminders({ ...base, links: [link()] });
    expect(r.key).toBe("company-link-l1");
    expect(r.severity).toBe("yellow");
    expect(r.href).toBe("/settings/linked");
    expect(r.actionRequired).toBe(true);
  });

  it("подпись называет вторую фирму на языке зрителя", () => {
    const [r] = companyLinkReminders({ ...base, links: [link()] });
    expect(reminderTitle(r, "de")).toContain("Nord Logistik GmbH");
    expect(reminderTitle(r, "ru")).toContain("Nord Logistik GmbH");
    expect(reminderTitle(r, "ru")).toContain("Платформа предлагает");
    expect(reminderDetail(r, "ru")).not.toBe("");
  });

  it("не владелец строки не получает", () => {
    expect(companyLinkReminders({ ...base, isOwner: false, links: [link()] })).toEqual([]);
  });

  it("активная, отклонённая и разорванная связки строк не дают", () => {
    for (const status of ["active", "declined", "dissolved"] as const) {
      expect(companyLinkReminders({ ...base, links: [link({ status, myConfirmedAt: "2026-10-08T10:00:00Z" })] })).toEqual([]);
    }
  });

  it("наша сторона уже подтвердила, ждём вторую — строки нет", () => {
    expect(companyLinkReminders({ ...base, links: [link({ myConfirmedAt: "2026-10-08T10:00:00Z" })] })).toEqual([]);
  });

  it("по строке на каждую ожидающую связку", () => {
    const out = companyLinkReminders({
      ...base,
      links: [link({ id: "l1" }), link({ id: "l2", otherCompany: { id: "c3", name: "Süd GmbH" } }), link({ id: "l3", status: "active" })],
    });
    expect(out.map((r) => r.key)).toEqual(["company-link-l1", "company-link-l2"]);
  });

  it("подписка только для чтения: строка есть, но не требует действия и объясняет причину", () => {
    const [r] = companyLinkReminders({ ...base, canWrite: false, links: [link()] });
    expect(r.actionRequired).toBe(false);
    expect(r.detailKey).toBe("remLinkProposedPaid");
  });
});
