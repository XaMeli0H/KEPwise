// setLeaveStatus (17.11.2026): отказ RLS — ноль строк без ошибки; запись «одобрено»
// в журнал аудита без реальной правки была ложью.
import { beforeEach, describe, expect, it, vi } from "vitest";

let updatedRows: { id: string }[] = [];

function db() {
  const b: Record<string, unknown> = {
    update: () => b,
    eq: () => b,
    select: () => b,
    then: (resolve: (r: { data: unknown; error: null }) => unknown) => resolve({ data: updatedRows, error: null }),
  };
  return { from: () => b };
}

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => db() }));
vi.mock("@/lib/auth/session", () => ({
  getSessionContext: async () => ({ userId: "u1", organization: { id: "org-1", timezone: "Europe/Berlin" } }),
  hasOrgContext: () => true,
  canEditModule: () => true,
}));
const audit = vi.hoisted(() => ({ recordAuditEvent: vi.fn() }));
vi.mock("@/lib/audit/log", () => audit);
vi.mock("@/lib/activity/track-server", () => ({ trackAction: async () => {} }));
vi.mock("./ownership", () => ({ assertOwned: async () => {} }));
vi.mock("@/lib/fuel-audit/km-plan-trigger-server", () => ({ recomputeKmPlanLater: vi.fn() }));

const { setLeaveStatus } = await import("./scheduling");

beforeEach(() => audit.recordAuditEvent.mockClear());

describe("setLeaveStatus", () => {
  it("ноль строк — отказ и никакой записи в журнал", async () => {
    updatedRows = [];
    await expect(setLeaveStatus({ id: "l1", status: "approved" })).rejects.toBeTruthy();
    expect(audit.recordAuditEvent).not.toHaveBeenCalled();
  });
  it("строка обновлена — событие записано", async () => {
    updatedRows = [{ id: "l1" }];
    await setLeaveStatus({ id: "l1", status: "approved" });
    expect(audit.recordAuditEvent).toHaveBeenCalledTimes(1);
  });
});
