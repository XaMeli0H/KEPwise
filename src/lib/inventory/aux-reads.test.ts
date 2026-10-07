// Вспомогательные чтения не роняют главный экран: профили принтеров (карточка вещи,
// экран наклеек) и отметки «наклеено» (закрытие пересчёта) при сбое базы пишут в лог и
// отдают пустое — экран открывается без принтеров / без предупреждения про наклейку.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let fail = false;
let rows: unknown[] = [];

function fakeDb() {
  const builder = {
    select: () => builder,
    eq: () => builder,
    in: () => builder,
    not: () => builder,
    order: () => builder,
    limit: () => builder,
    range: () => builder,
    then: (resolve: (r: { data: unknown; error: { message: string } | null }) => unknown) =>
      resolve(fail ? { data: null, error: { message: "boom" } } : { data: rows, error: null }),
  };
  // Клиент — не thenable: иначе `await createClient()` сразу «выполнит» запрос.
  return { from: () => builder };
}

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeDb() }));

const { loadLabelProfiles } = await import("./label-profiles-server");
const { itemsWithLabelApplied } = await import("./count-query");

const session = {
  organization: { id: "org-1", parent_id: null },
  company: { id: "org-1" },
} as unknown as import("@/lib/auth/session").OrgSessionContext;

let errSpy: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  fail = false;
  rows = [];
  errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => errSpy.mockRestore());

describe("loadLabelProfiles", () => {
  it("сбой чтения — пустой список и строка в логе, без исключения", async () => {
    fail = true;
    await expect(loadLabelProfiles(session)).resolves.toEqual([]);
    expect(errSpy).toHaveBeenCalled();
  });

  it("строки есть — tape_mm числом", async () => {
    rows = [{ id: "p1", name: "Büro", model: "PT-P750W", tape_mm: "24.0", updated_at: "x" }];
    await expect(loadLabelProfiles(session)).resolves.toEqual([
      { id: "p1", name: "Büro", model: "PT-P750W", tape_mm: 24, updated_at: "x" },
    ]);
  });
});

describe("itemsWithLabelApplied", () => {
  it("сбой чтения — пустое множество и строка в логе, без исключения", async () => {
    fail = true;
    const out = await itemsWithLabelApplied(session, ["i1", "i2"]);
    expect(out.size).toBe(0);
    expect(errSpy).toHaveBeenCalled();
  });

  it("строки есть — их id во множестве", async () => {
    rows = [{ id: "i2" }];
    expect([...(await itemsWithLabelApplied(session, ["i1", "i2"]))]).toEqual(["i2"]);
  });
});
