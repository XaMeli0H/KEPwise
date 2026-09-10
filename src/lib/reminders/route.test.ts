import { describe, it, expect } from "vitest";
import { visibleReminders, type Reminder } from "./query";

const r = (category: Reminder["category"]): Reminder => ({
  key: category,
  category,
  title: "",
  detail: "",
  href: "",
  severity: "yellow",
  actionRequired: false,
});

const resp = [
  { category: "fuel" as const, member_id: "m-fuel" },
  { category: "claims" as const, member_id: "m-claims" },
];

describe("visibleReminders", () => {
  it("routes a category to its responsible member", () => {
    const out = visibleReminders([r("fuel"), r("complaint")], {
      responsibilities: resp,
      viewerMemberId: "m-fuel",
      ownerMemberId: "owner",
    });
    expect(out.map((x) => x.category)).toEqual(["fuel"]);
  });

  it("unassigned categories go to the owner", () => {
    // inspection has no responsible → owner; viewer is owner
    const out = visibleReminders([r("inspection"), r("fuel")], {
      responsibilities: resp,
      viewerMemberId: "owner",
      ownerMemberId: "owner",
    });
    expect(out.map((x) => x.category)).toEqual(["inspection"]);
  });

  it("shows nothing to a member with no responsibilities and not owner", () => {
    const out = visibleReminders([r("fuel"), r("inspection")], {
      responsibilities: resp,
      viewerMemberId: "m-nobody",
      ownerMemberId: "owner",
    });
    expect(out).toEqual([]);
  });

  it("personal categories (security) are never routed via responsibilities", () => {
    // даже владельцу — security добавляется адресно на странице, не через фильтр
    const out = visibleReminders([r("security"), r("fuel")], {
      responsibilities: resp,
      viewerMemberId: "owner",
      ownerMemberId: "owner",
    });
    expect(out).toEqual([]);
  });

  it("returns empty when viewer has no member id", () => {
    expect(visibleReminders([r("fuel")], { responsibilities: resp, viewerMemberId: null, ownerMemberId: "owner" })).toEqual([]);
  });
});

describe("visibleReminders — адресное напоминание", () => {
  const addressed = (memberId: string | null): Reminder => ({
    ...r("onboarding"),
    key: `onboarding-${memberId}`,
    memberId,
  });

  it("напоминание с адресатом идёт ему, а не ответственному за категорию", () => {
    // Пункты приёма назначают поимённо: одежду выдаёт кладовщик, сканер —
    // мастер. Слать оба кадровику значит слать их в никуда.
    const out = visibleReminders([addressed("m-store")], {
      responsibilities: [{ category: "hr" as const, member_id: "m-hr" }],
      viewerMemberId: "m-store",
      ownerMemberId: "owner",
    });
    expect(out).toHaveLength(1);
  });

  it("чужому адресату не показывается, даже если он ответственный за категорию", () => {
    const out = visibleReminders([addressed("m-store")], {
      responsibilities: [{ category: "hr" as const, member_id: "m-hr" }],
      viewerMemberId: "m-hr",
      ownerMemberId: "owner",
    });
    expect(out).toHaveLength(0);
  });

  it("без адресата работает прежняя маршрутизация по категории", () => {
    const out = visibleReminders([addressed(null)], {
      responsibilities: [{ category: "hr" as const, member_id: "m-hr" }],
      viewerMemberId: "m-hr",
      ownerMemberId: "owner",
    });
    expect(out).toHaveLength(1);
  });
});
