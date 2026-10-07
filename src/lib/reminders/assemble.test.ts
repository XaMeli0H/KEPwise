import { describe, expect, it } from "vitest";
import { assembleReminders } from "./assemble";
import { companyLinkReminders } from "./company-link-block";
import type { Reminder } from "./query";

const access: Reminder = {
  key: "dismissed-access-e1", category: "security", title: "X", detail: "", href: "/settings/team",
  severity: "red", actionRequired: true,
};
const routed: Reminder = {
  key: "birthday-e1", category: "birthday", title: "Y", detail: "", href: "/e", severity: "yellow", actionRequired: false,
};
const links = (canWrite: boolean) =>
  companyLinkReminders({
    isOwner: true,
    canWrite,
    links: [{ id: "l1", status: "proposed", otherCompany: { id: "c2", name: "Nord" }, myConfirmedAt: null }],
  });
const hidden = (key: string) => [{ reminder_key: key, expires_on: "2026-12-31" }];

describe("лента зрителя: отметка «скрыто» и связка фирм", () => {
  it("информационная строка связки (подписка «только чтение») скрывается отметкой", () => {
    const out = assembleReminders({ dismissedAccess: [], links: links(false), routed: [routed], hidden: hidden("company-link-l1"), today: "2026-10-08" });
    expect(out.map((r) => r.key)).toEqual(["birthday-e1"]);
  });

  it("без отметки связка показывается первой среди маршрутизированных", () => {
    const out = assembleReminders({ dismissedAccess: [access], links: links(true), routed: [routed], hidden: [], today: "2026-10-08" });
    expect(out.map((r) => r.key)).toEqual(["dismissed-access-e1", "company-link-l1", "birthday-e1"]);
  });

  it("«уволен, а вход открыт» отметкой не прячется", () => {
    const out = assembleReminders({ dismissedAccess: [access], links: [], routed: [], hidden: hidden("dismissed-access-e1"), today: "2026-10-08" });
    expect(out).toHaveLength(1);
  });

  it("истёкшая отметка не скрывает", () => {
    const out = assembleReminders({ dismissedAccess: [], links: links(false), routed: [], hidden: [{ reminder_key: "company-link-l1", expires_on: "2026-10-01" }], today: "2026-10-08" });
    expect(out).toHaveLength(1);
  });
});
