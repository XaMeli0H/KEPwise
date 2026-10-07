// Отмена ставки минималки: входы проверяются до базы (M7 финального ревью) —
// не-строка не роняет trim(), не-uuid не доходит до запроса с 22P02.
import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: string[] = [];

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/auth/platform-guard", () => ({ requirePlatform: async () => ({ userId: "u-platform" }) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from(table: string) {
      calls.push(table);
      const builder = {
        update: () => builder,
        insert: () => builder,
        eq: () => builder,
        is: () => builder,
        select: () => builder,
        then: (resolve: (r: unknown) => unknown) => resolve({ data: [{ id: "x" }], error: null }),
      };
      return builder;
    },
  }),
}));

const { voidMinimumWageRate } = await import("./platform-minimum-wage");
const ID = "6f1c2b3a-1d2e-4f50-8a9b-0c1d2e3f4a5b";

beforeEach(() => {
  calls.length = 0;
});

describe("voidMinimumWageRate — проверка входов до базы", () => {
  it("id не uuid или не строка → errRecordGone, базы не трогаем", async () => {
    await expect(voidMinimumWageRate("nope", "Tippfehler")).rejects.toMatchObject({ digest: "errRecordGone" });
    await expect(voidMinimumWageRate(42 as unknown as string, "Tippfehler")).rejects.toMatchObject({ digest: "errRecordGone" });
    expect(calls).toEqual([]);
  });

  it("причина не строка или пустая → errReasonRequired, базы не трогаем", async () => {
    await expect(voidMinimumWageRate(ID, null as unknown as string)).rejects.toMatchObject({ digest: "errReasonRequired" });
    await expect(voidMinimumWageRate(ID, { x: 1 } as unknown as string)).rejects.toMatchObject({ digest: "errReasonRequired" });
    await expect(voidMinimumWageRate(ID, "   ")).rejects.toMatchObject({ digest: "errReasonRequired" });
    expect(calls).toEqual([]);
  });

  it("верные входы — отмена и запись в журнал доступа платформы", async () => {
    await voidMinimumWageRate(ID, "Tippfehler");
    expect(calls).toEqual(["minimum_wage_rates", "platform_access_log"]);
  });
});
