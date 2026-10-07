import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc }) }));

import { sweepWorktime } from "./retention-server";

describe("sweepWorktime — ночное удаление по сроку хранения", () => {
  beforeEach(() => rpc.mockReset());

  it("зовёт функцию базы с границей «два года назад» по дате Берлина", async () => {
    rpc.mockResolvedValue({ data: { organizations: 0, logged: 0, days: 0, employee_months: 0, months: 0, events: 0 }, error: null });
    await sweepWorktime(new Date("2028-03-01T03:00:00Z"));
    expect(rpc).toHaveBeenCalledWith("worktime_purge_expired", { p_before: "2026-03-01" });
  });

  it("складывает счётчики; аудит пишет сама база, ошибок нет", async () => {
    rpc.mockResolvedValue({
      data: { organizations: 2, logged: 2, days: 30, employee_months: 4, months: 2, events: 11 },
      error: null,
    });
    expect(await sweepWorktime(new Date("2026-03-01T03:00:00Z"))).toEqual({ orgs: 2, deleted: 47, errors: 0 });
  });

  it("удалили, а строк аудита меньше, чем организаций, — сбой", async () => {
    rpc.mockResolvedValue({ data: { organizations: 2, logged: 1, days: 3 }, error: null });
    const r = await sweepWorktime(new Date("2026-03-01T03:00:00Z"));
    expect(r.errors).toBe(1);
  });

  it("ошибка базы — счётчик errors, а не исключение и не зелёный прогон", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "boom" } });
    expect(await sweepWorktime(new Date("2026-03-01T03:00:00Z"))).toEqual({ orgs: 0, deleted: 0, errors: 1 });
  });
});
