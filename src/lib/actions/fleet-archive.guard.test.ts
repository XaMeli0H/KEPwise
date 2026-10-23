// Ночной аудит 27.09, автопарк: архив/возврат машины (H2), пробег из формы (M5),
// статус из формы (M5), «Вернуть в парк» без права (M4).
//
// Supabase — записывающая заглушка: каждая таблица отдаёт настроенные строки, а
// каждое update/insert запоминается с полезной нагрузкой. Так видно не только
// «отказал ли экшен», но и ЧТО он попытался записать — именно там жила ошибка:
// возврат из архива оставлял на машине водителя, который уже ездит на другой.
import { beforeEach, describe, expect, it, vi } from "vitest";

// Первый вызов в файле подгружает модуль действий автопарка целиком; на CI под нагрузкой
// полного прогона это уходило за 5 с (5,0 с — 17.10 и 18.10), локально — доли секунды.
// Глобальный конфиг не трогаем — медленный только этот файл.
vi.setConfig({ testTimeout: 20_000 });

type Call = { table: string; op: string; payload?: unknown; filters: [string, unknown][] };
const calls: Call[] = [];
/** Что отдаёт select по таблице: одна строка (maybeSingle/single) или список. */
const rows: Record<string, unknown> = {};
let canEdit = true;
const syncCalls: unknown[][] = [];
const pointCalls: unknown[] = [];

function fakeDb() {
  return {
    from(table: string) {
      const call: Call = { table, op: "select", filters: [] };
      let one = false;
      const builder = {
        select: () => builder,
        insert: (payload: unknown) => { call.op = "insert"; call.payload = payload; return builder; },
        update: (payload: unknown) => { call.op = "update"; call.payload = payload; return builder; },
        delete: () => { call.op = "delete"; return builder; },
        eq: (k: string, v: unknown) => { call.filters.push([k, v]); return builder; },
        neq: (k: string, v: unknown) => { call.filters.push([`!${k}`, v]); return builder; },
        is: () => builder,
        in: () => builder,
        order: () => builder,
        limit: () => builder,
        range: () => builder,
        single: () => { one = true; return builder; },
        maybeSingle: () => { one = true; return builder; },
        then: (resolve: (r: { data: unknown; error: null }) => unknown) => {
          calls.push(call);
          if (call.op === "update" || call.op === "insert") return resolve({ data: [{ id: "row" }], error: null });
          const r = rows[call.op === "select" ? table : ""];
          // Поиск «занят ли водитель другой машиной» узнаём по фильтру водителя.
          if (table === "vehicles" && call.filters.some(([k]) => k === "assigned_employee_id")) {
            return resolve({ data: rows["vehicles:busy"] ?? null, error: null });
          }
          return resolve({ data: one ? (Array.isArray(r) ? r[0] : r) ?? null : r ?? [], error: null });
        },
      };
      return builder;
    },
    rpc: async () => ({ data: rows["rpc:replacement"] ?? null, error: null }),
  };
}

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeDb() }));
vi.mock("@/lib/activity/track-server", () => ({ trackAction: vi.fn(), errorResult: (c: string) => c }));
vi.mock("@/lib/fleet/assignment-server", () => ({
  // С 265 история догоняет машину (rpc vehicle_assignment_follow): аргументы —
  // (db, orgId, vehicleId, opts), водителя она берёт из самой машины.
  followVehicleAssignment: vi.fn(async (...args: unknown[]) => { syncCalls.push(args); return true; }),
}));
vi.mock("@/lib/fleet/odometer-point", async (orig) => ({
  ...(await orig<typeof import("@/lib/fleet/odometer-point")>()),
  insertOdometerPoint: vi.fn(async (_db: unknown, p: unknown) => { pointCalls.push(p); return null; }),
  insertOdometerPointWithId: vi.fn(async (_db: unknown, p: unknown) => { pointCalls.push(p); return { error: null, id: "pt1" }; }),
}));
const writeTrace = vi.fn<(...a: unknown[]) => Promise<null>>(async () => null);
vi.mock("@/lib/fleet/odometer-trace-server", () => ({ writeOdometerTrace: (...a: unknown[]) => writeTrace(...a) }));
vi.mock("@/lib/import/catalog", () => ({ recordVehicleCatalog: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({
  getSessionContext: async () => ({
    userId: "u1",
    profile: { locale: "ru" },
    organization: { id: "org-1", timezone: "Europe/Berlin" },
    membership: { module_access: {} },
    isPlatformAdmin: false,
  }),
  hasOrgContext: () => true,
  // Отказ гарда правки (U3): в этих тестах общего режима нет — код как есть.
  refuseEdit: (_s: unknown, code = "Forbidden") => Object.assign(new Error(code), { name: "ActionError", digest: code }),
  editRefusalCode: (_s: unknown, code = "Forbidden") => code,
  canEditModule: () => canEdit,
  isAdmin: () => false,
}));

process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
const { signSnapshot } = await import("@/lib/telematics/odometer-snapshot");
const { archiveVehicle, restoreVehicle, updateVehicle, recordOdometer, releaseVehicleFromEmployee } = await import("./fleet");

const updatesOf = (table: string) => calls.filter((c) => c.table === table && c.op === "update");

beforeEach(() => {
  calls.length = 0;
  syncCalls.length = 0;
  pointCalls.length = 0;
  writeTrace.mockClear();
  for (const k of Object.keys(rows)) delete rows[k];
  canEdit = true;
});

describe("вывод из парка (H2)", () => {
  it("без предложенной замены водитель снимается и с колонки, как в журнале", async () => {
    rows.vehicles = { assigned_employee_id: "e1", plate_number: "B-KW 7" };
    rows["rpc:replacement"] = null;
    await archiveVehicle("v1");
    const [upd] = updatesOf("vehicles");
    expect(upd.payload).toMatchObject({ is_archived: true, assigned_employee_id: null });
    // Машина уже без водителя — история догоняет её (закрывает открытую строку).
    expect(syncCalls[0]?.[2]).toBe("v1");
  });

  it("с предложенной заменой имя остаётся «ожидает пересадки»", async () => {
    rows.vehicles = { assigned_employee_id: "e1", plate_number: "B-KW 7" };
    rows["rpc:replacement"] = "v2";
    await archiveVehicle("v1");
    const [upd] = updatesOf("vehicles");
    expect(upd.payload).not.toHaveProperty("assigned_employee_id");
  });
});

describe("возврат в парк (H2, M4)", () => {
  it("водитель уже ездит на другой машине — снимается, индекс 025 не роняет возврат", async () => {
    rows.vehicles = { id: "v1", is_archived: true, assigned_employee_id: "e1" };
    rows.employees = { is_active: true };
    rows["vehicles:busy"] = { id: "v9" };
    const r = await restoreVehicle("v1");
    expect(r).toEqual({ ok: true });
    expect(updatesOf("vehicles")[0].payload).toMatchObject({ is_archived: false, assigned_employee_id: null });
    expect(syncCalls).toEqual([]);
  });

  it("свободный работающий водитель возвращается С открытой строкой журнала", async () => {
    rows.vehicles = { id: "v1", is_archived: true, assigned_employee_id: "e1" };
    rows.employees = { is_active: true };
    rows["vehicles:busy"] = null;
    const r = await restoreVehicle("v1");
    expect(r).toEqual({ ok: true });
    expect(updatesOf("vehicles")[0].payload).not.toHaveProperty("assigned_employee_id");
    expect(syncCalls).toHaveLength(1);
    // Водитель остаётся на машине — история открывает строку по ней (265).
    expect(syncCalls[0][2]).toBe("v1");
  });

  it("уволенный водитель снимается", async () => {
    rows.vehicles = { id: "v1", is_archived: true, assigned_employee_id: "e1" };
    rows.employees = { is_active: false };
    await restoreVehicle("v1");
    expect(updatesOf("vehicles")[0].payload).toMatchObject({ assigned_employee_id: null });
  });

  it("без права записи в автопарк — отказ словами и ни одного запроса (M4)", async () => {
    canEdit = false;
    const r = await restoreVehicle("v1");
    expect(r.ok).toBe(false);
    expect(r.error).toBe("Forbidden");
    expect(calls).toEqual([]);
  });
});

describe("форма машины и «Внести пробег» (M5)", () => {
  const form = {
    plate_number: "B-KW 1", vehicle_type: "van", vehicle_class: "N1", make: "Ford", model: "Transit",
    current_odometer: 90_000, last_service_odometer: 0, service_interval_km: 15000,
    status: "out_of_service", fuel_type: "diesel",
    has_fire_extinguisher: true, has_cargo_net: true, has_blaue_mappe: true,
  } as unknown as Parameters<typeof updateVehicle>[1];

  it("статус из формы не пишется: смена статуса — только с событием в истории", async () => {
    rows.vehicles = { current_odometer: 90_000 };
    await updateVehicle("v1", form);
    const [upd] = updatesOf("vehicles");
    expect(upd.payload).not.toHaveProperty("status");
  });

  it("пробег ниже текущего — отказ с объяснением, точка не пишется", async () => {
    rows.vehicles = { current_odometer: 120_000 };
    const r = await updateVehicle("v1", form);
    expect(r).toEqual({ ok: false, error: "odoBelowCurrent" });
    expect(pointCalls).toEqual([]);
    expect(updatesOf("vehicles")).toEqual([]);
  });

  it("пробег выше потолка — отказ до записи", async () => {
    rows.vehicles = { current_odometer: 1000 };
    const r = await updateVehicle("v1", { ...form, current_odometer: 123_456_789 });
    expect(r).toEqual({ ok: false, error: "odoBadReading" });
    expect(pointCalls).toEqual([]);
  });

  it("«Внести пробег» ниже текущего кидает ActionError с кодом, а не сырой Error", async () => {
    rows.vehicles = { current_odometer: 120_000 };
    await expect(recordOdometer("v1", 100_000)).rejects.toMatchObject({ digest: "odoBelowCurrent" });
    expect(pointCalls).toEqual([]);
  });
});

// Решение владельца 16.10: забрать или поменять машину — только актом (возврат или
// замена) с пробегом, фото и подписями. Прямой вызов экшена, которым карточка
// сотрудника снимала машину выбором «—», не снимает ничего.
describe("снять машину с сотрудника без акта — закрыто (16.10)", () => {
  it("машина закреплена — отказ с объяснением, ни записи, ни журнала закреплений", async () => {
    rows["vehicles:busy"] = { id: "v1" };
    const r = await releaseVehicleFromEmployee("e1");
    expect(r).toEqual({ ok: false, error: "vehicleReleaseViaHandover" });
    expect(updatesOf("vehicles")).toEqual([]);
    expect(calls.filter((c) => c.op !== "select")).toEqual([]);
    expect(syncCalls).toEqual([]);
  });

  it("машины нет — снимать нечего, ok без записей", async () => {
    const r = await releaseVehicleFromEmployee("e1");
    expect(r).toEqual({ ok: true });
    expect(calls.filter((c) => c.op !== "select")).toEqual([]);
  });

  it("без права записи в автопарк — отказ и ни одного запроса", async () => {
    canEdit = false;
    const r = await releaseVehicleFromEmployee("e1");
    expect(r).toEqual({ ok: false, error: "Forbidden" });
    expect(calls).toEqual([]);
  });

  it("форма машины не снимает и не меняет водителя, что бы ни прислал клиент", async () => {
    rows.vehicles = { current_odometer: 90_000 };
    for (const driver of [null, "e2"]) {
      calls.length = 0;
      await updateVehicle("v1", { plate_number: "B-KW 1", current_odometer: 90_000, assigned_employee_id: driver } as unknown as Parameters<typeof updateVehicle>[1]);
      const [upd] = updatesOf("vehicles");
      expect(upd.payload).not.toHaveProperty("assigned_employee_id");
    }
    expect(syncCalls).toEqual([]);
  });
});

// След источника пробега (спек 2026-10-17): «Внести пробег» — серверная форма без клиентского
// кода, поэтому признак «число с трекера» считает сервер (комментарий у recordOdometer).
describe("«Внести пробег»: след источника", () => {
  const snap = (km: number) => signSnapshot("v1", { km, at: "2026-10-18T08:00:00Z" });

  it("число равно снимку и решение fill — filled, процесс manual, id точки", async () => {
    rows.vehicles = { current_odometer: 120_000 };
    await recordOdometer("v1", 120_400, "", { token: snap(120_400) });
    expect(writeTrace).toHaveBeenCalledTimes(1);
    expect(writeTrace).toHaveBeenCalledWith(
      expect.objectContaining({ process: "manual", recordId: "pt1", vehicleId: "v1", odometer: 120_400, filled: true, orgId: "org-1" }),
    );
  });

  it("число исправлено руками — filled false (токен всё равно передан)", async () => {
    rows.vehicles = { current_odometer: 120_000 };
    const token = snap(120_400);
    await recordOdometer("v1", 120_450, "", { token });
    expect(writeTrace).toHaveBeenCalledWith(expect.objectContaining({ filled: false, token }));
  });

  it("скачок (jump) — не filled даже при равенстве числа снимку", async () => {
    rows.vehicles = { current_odometer: 100_000 };
    await recordOdometer("v1", 120_400, "", { token: snap(120_400) });
    expect(writeTrace).toHaveBeenCalledWith(expect.objectContaining({ filled: false }));
  });

  it("чужой/битый токен — filled false", async () => {
    rows.vehicles = { current_odometer: 120_000 };
    await recordOdometer("v1", 120_400, "", { token: "garbage" });
    expect(writeTrace).toHaveBeenCalledWith(expect.objectContaining({ filled: false }));
  });

  it("без токена след всё равно пишется как ручной", async () => {
    rows.vehicles = { current_odometer: 120_000 };
    await recordOdometer("v1", 120_400);
    expect(writeTrace).toHaveBeenCalledWith(expect.objectContaining({ process: "manual", filled: false }));
  });

  it("отказ odoBelowCurrent — следа нет", async () => {
    rows.vehicles = { current_odometer: 120_000 };
    await expect(recordOdometer("v1", 100_000, "", { token: snap(100_000) })).rejects.toMatchObject({ digest: "odoBelowCurrent" });
    expect(writeTrace).not.toHaveBeenCalled();
  });
});
