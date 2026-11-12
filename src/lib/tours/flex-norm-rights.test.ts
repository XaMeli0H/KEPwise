import { describe, expect, it } from "vitest";
import type { AccessLevel, BillingContext, SessionContext } from "@/types/database";
import { canEditFlexNorm } from "./flex-norm-rights";

const base: SessionContext = {
  userId: "u1",
  email: "a@b.c",
  profile: null,
  membership: null,
  organization: { id: "org1" } as SessionContext["organization"],
  isPlatformAdmin: false,
  observerMode: false,
  supportMode: false,
  supportExpiresAt: null,
  billing: null,
  company: null,
  depots: [], companies: [],
  scope: { all: false, eligible: false },
};
const billing = (accessLevel: AccessLevel): BillingContext => ({
  status: accessLevel === "full" ? "active" : "read_only",
  accessLevel,
  inTrial: false,
  inGrace: false,
  needsPayment: accessLevel !== "full",
  daysLeft: null,
  trialEndsAt: null,
  graceEndsAt: null,
  readOnlySince: null,
  grandfathered: false,
});
const member = (module_access: Record<string, string>, level: AccessLevel = "full") =>
  ({
    ...base,
    billing: billing(level),
    membership: { organization_id: "org1", is_owner: false, module_access, is_active: true },
  }) as unknown as SessionContext;

describe("canEditFlexNorm — кому карточка находки пишет, где менять норму", () => {
  it("«изменять» в планировании или в кадрах — да", () => {
    expect(canEditFlexNorm(member({ scheduling: "edit" }))).toBe(true);
    expect(canEditFlexNorm(member({ hr: "edit" }))).toBe(true);
  });
  it("туры только смотрит — нет: подсказка обещала бы правку, которой нет", () => {
    expect(canEditFlexNorm(member({ scheduling: "view", hr: "view", fuel: "edit" }))).toBe(false);
  });
  it("подписка «только чтение» — нет", () => {
    expect(canEditFlexNorm(member({ scheduling: "edit" }, "read_only"))).toBe(false);
  });
  it("общий вид «Все локации» — нет", () => {
    const all = { ...member({ scheduling: "edit" }), scope: { all: true, eligible: true, orgIds: ["org1", "org2"], access: {} } } as unknown as SessionContext;
    expect(canEditFlexNorm(all)).toBe(false);
  });
});
