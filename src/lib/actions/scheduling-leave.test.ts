// addLeave (ночной аудит 27.09, S1-M4 / L8): второй отпуск на те же дни
// списывал их из остатка дважды — теперь отказ `leaveOverlap`, строка не
// пишется; пустые даты и конец раньше начала — свои коды.
import { beforeEach, describe, expect, it, vi } from "vitest";

let overlap: { id: string }[] = [];
const inserts: string[] = [];

function db() {
  return {
    from(table: string) {
      let op = "select";
      const b = {
        select: () => b,
        insert: () => { op = "insert"; inserts.push(table); return b; },
        eq: () => b,
        lte: () => b,
        gte: () => b,
        limit: () => b,
        single: () => b,
        then: (resolve: (r: { data: unknown; error: null }) => unknown) =>
          resolve({ data: op === "insert" ? { id: "l-1" } : overlap, error: null }),
      };
      return b;
    },
  };
}

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => db() }));
vi.mock("@/lib/auth/session", () => ({
  getSessionContext: async () => ({ userId: "u1", organization: { id: "org-1", timezone: "Europe/Berlin" } }),
  hasOrgContext: () => true,
  canEditModule: (_s: unknown, m: string) => m === "hr",
}));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: vi.fn() }));
vi.mock("@/lib/activity/track-server", () => ({ trackAction: async () => {} }));
vi.mock("./ownership", () => ({ assertOwned: async () => {} }));
const kmTrigger = vi.hoisted(() => ({ recomputeKmPlanLater: vi.fn() }));
vi.mock("@/lib/fuel-audit/km-plan-trigger-server", () => kmTrigger);

const { addLeave } = await import("./scheduling");
const input = { employee_id: "e1", leave_type: "vacation" as const, starts_on: "2026-10-05", ends_on: "2026-10-09" };

beforeEach(() => {
  overlap = [];
  inserts.length = 0;
  kmTrigger.recomputeKmPlanLater.mockClear();
});

describe("addLeave", () => {
  it("кадровик без планирования записывает отпуск", async () => {
    await addLeave(input);
    expect(inserts).toEqual(["leaves"]);
  });

  it("отпуск записан — пересчёт пробега к норме на его дни запланирован (KS1)", async () => {
    await addLeave(input);
    expect(kmTrigger.recomputeKmPlanLater).toHaveBeenCalledTimes(1);
    expect(kmTrigger.recomputeKmPlanLater.mock.calls[0][0]).toBe("org-1");
    expect(kmTrigger.recomputeKmPlanLater.mock.calls[0][4]).toEqual([{ from: "2026-10-05", to: "2026-10-09" }]);
  });

  it("отказ (пересечение) — без пересчёта", async () => {
    overlap = [{ id: "l-0" }];
    await expect(addLeave(input)).rejects.toBeTruthy();
    expect(kmTrigger.recomputeKmPlanLater).not.toHaveBeenCalled();
  });

  it("поверх существующего — leaveOverlap, строка не пишется", async () => {
    overlap = [{ id: "l-0" }];
    await expect(addLeave(input)).rejects.toMatchObject({ digest: "leaveOverlap" });
    expect(inserts).toEqual([]);
  });

  it("конец раньше начала и пустые даты — коды, а не пятисотка", async () => {
    await expect(addLeave({ ...input, ends_on: "2026-10-01" })).rejects.toMatchObject({ digest: "invalid_date_range" });
    await expect(addLeave({ ...input, ends_on: "" })).rejects.toMatchObject({ digest: "errFieldMissing" });
    expect(inserts).toEqual([]);
  });
});
