// Кузовной ремонт → расход в Веркштате (спек 11.10, Task 11).
//
// Раньше `createBodyRepair` вставлял строку в `repairs` напрямую внутри пустого `catch {}`:
// после 247 у клиентов на `repairs` только SELECT, и вставка молча давала ноль строк. Теперь
// расход идёт через `recordDoneWork` (kind `recorded`, этап «Завершён»), а результат виден
// вызывающему: с правом на мастерскую запись создаётся; без права не пишется ничего, кузовной
// ремонт сохранён, экран получает флаг.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Call = { table: string; op: string; payload?: unknown };
const calls: Call[] = [];

function fakeDb() {
  return {
    from(table: string) {
      let op = "select";
      let payload: unknown;
      let one = false;
      const b: Record<string, unknown> = {
        select: () => b,
        insert: (v: unknown) => {
          op = "insert";
          payload = v;
          return b;
        },
        eq: () => b,
        in: () => b,
        is: () => b,
        single: () => {
          one = true;
          return b;
        },
        maybeSingle: () => {
          one = true;
          return b;
        },
        then: (resolve: (r: { data: unknown; error: null }) => unknown) => {
          calls.push({ table, op, payload });
          return resolve({ data: rowFor(table, op, one), error: null });
        },
      };
      return b;
    },
    storage: { from: () => ({ upload: async () => ({ error: null }) }) },
  };
}

function rowFor(table: string, op: string, one: boolean): unknown {
  if (table === "vehicles") return { id: "v1", fleet_number: "101", plate_number: "B-KW 101", current_odometer: 84_000 };
  if (table === "vehicle_damage_marks") {
    return [
      {
        id: "m1", view: "front", zone_id: "bumper", label: "Бампер", damage_type: "scratch", mark_kind: "point",
        points: null, photo_url: null, inspection_id: "i1",
        vehicle_damage_inspections: { vehicle_id: "v1", status: "submitted" },
      },
    ];
  }
  if (table === "vehicle_damage_repair_items" && op === "select") return [];
  if (table === "vehicle_damage_repairs" && op === "insert") return { id: "br-1" };
  if (table === "organizations") return { timezone: "Europe/Berlin" };
  return one ? null : [];
}

const recordDoneWork = vi.fn();

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeDb() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => fakeDb() }));
vi.mock("@/lib/i18n/deepl", () => ({ translateNote: async () => null }));
vi.mock("@/lib/report/photo-data-urls", () => ({ photoDataUrls: async () => ({}) }));
vi.mock("@/lib/report/damage-report-html", () => ({
  buildInspectionReportFile: () => ({ html: "<html></html>", fileName: "a.html" }),
  buildRepairReportFile: () => ({ html: "<html></html>", fileName: "b.html" }),
}));
vi.mock("@/lib/actions/repairs", () => ({ recordDoneWork: (...a: unknown[]) => recordDoneWork(...a) }));
vi.mock("@/lib/auth/session", () => ({
  getSessionContext: async () => ({
    userId: "u1",
    profile: { locale: "de", full_name: "Mechaniker" },
    organization: { id: "org-1", name: "KEP", timezone: "Europe/Berlin" },
    membership: { module_access: {} },
    isPlatformAdmin: false,
  }),
  canEditModule: () => true,
  editRefusalCode: () => "forbidden",
}));

const { createBodyRepair } = await import("./vehicle-inspection-actions");

const payload = { items: [{ markId: "m1", resolution: "repaired" as const }], note: "Lack", actualCost: 340 };
const forbidden = Object.assign(new Error("forbidden"), { digest: "forbidden" });

beforeEach(() => {
  calls.length = 0;
  recordDoneWork.mockReset();
});

describe("createBodyRepair — расход в Веркштат", () => {
  it("с правом на мастерскую: выполненная работа через recordDoneWork, без прямой вставки в repairs", async () => {
    recordDoneWork.mockResolvedValue({ id: "r1" });
    const result = await createBodyRepair("v1", payload);

    expect(result).toMatchObject({ success: true, inspectionId: "br-1", workshopRecord: "recorded" });
    expect(recordDoneWork).toHaveBeenCalledTimes(1);
    expect(recordDoneWork.mock.calls[0][0]).toMatchObject({
      vehicleId: "v1",
      odometer: 84_000,
      // Причина обязательна (264): кузовной ремонт по отметкам повреждений — «Авария».
      cause: "accident",
      laborCost: 340,
      comment: "Lack",
      parts: [],
    });
    const sent = recordDoneWork.mock.calls[0][0];
    expect(sent.description).toMatch(/^Karosserie-Reparatur: /);
    expect(sent.description.length).toBeGreaterThan("Karosserie-Reparatur: ".length);
    // Дата — день фирмы (YYYY-MM-DD), запчастей нет, ни статуса машины, ни этапа в вызове нет.
    expect(sent.occurredOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(sent.parts).toEqual([]);
    expect(Object.keys(sent).sort()).toEqual(["cause", "comment", "description", "laborCost", "occurredOn", "odometer", "parts", "vehicleId"]);
    // Клиент таблицу ремонтов больше не пишет (247).
    expect(calls.some((c) => c.table === "repairs")).toBe(false);
  });

  it("без права на мастерскую: кузовной ремонт сохранён, в Веркштат ничего, экран получает флаг", async () => {
    recordDoneWork.mockRejectedValue(forbidden);
    const result = await createBodyRepair("v1", payload);

    expect(result).toMatchObject({ success: true, inspectionId: "br-1", workshopRecord: "no_right" });
    expect(calls.some((c) => c.table === "vehicle_damage_repairs" && c.op === "insert")).toBe(true);
    expect(calls.some((c) => c.table === "repairs")).toBe(false);
  });

  it("отказ базы repair_no_access — тоже «нет права», не сбой", async () => {
    recordDoneWork.mockRejectedValue(Object.assign(new Error("repair_no_access"), { digest: "repair_no_access" }));
    const result = await createBodyRepair("v1", payload);
    expect(result).toMatchObject({ success: true, workshopRecord: "no_right" });
  });

  it("сбой записи не роняет кузовной ремонт и не прячется: флаг failed", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    recordDoneWork.mockRejectedValue(new Error("boom"));
    const result = await createBodyRepair("v1", payload);

    expect(result).toMatchObject({ success: true, workshopRecord: "failed" });
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});
