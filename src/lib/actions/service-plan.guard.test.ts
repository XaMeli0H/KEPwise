// Регламент — часть мастерской, а мастерская общая на фирму (246/247): правку решает
// право «Мастерская» в ЛЮБОЙ организации фирмы, а «Все локации» её не закрывают.
// До этой правки действия регламента смотрели на активную локацию: вкладка показывала
// рабочие поля (её права считает workshopPageRights по фирме), а каждое сохранение
// заканчивалось отказом.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionContext } from "@/types/database";

const COMPANY = "11111111-1111-4111-8111-111111111111";
const SUED = "22222222-2222-4222-8222-222222222222";
const VEHICLE = "33333333-3333-4333-8333-333333333333";
const ITEM = "44444444-4444-4444-8444-444444444444";

/** Что отвечает `edit_company_ids('maintenance')` — фирмы, где у человека есть правка. */
let editCompanies: string[] = [];
/** Таблицы, до которых действие дошло. */
const tables: string[] = [];
const revalidated: string[] = [];
/** Что ушло в upsert — чтобы увидеть, какие колонки действие трогает. */
const upserts: Record<string, unknown>[] = [];
let fleet: { vehicle_id: string; plate: string; current_odometer: number }[] = [];

function db() {
  return {
    rpc: async (fn: string) => {
      if (fn === "edit_company_ids") return { data: editCompanies, error: null };
      if (fn === "workshop_repair_vehicles") return { data: fleet, error: null };
      return { data: [], error: null };
    },
    from(table: string) {
      tables.push(table);
      const b: Record<string, unknown> = {};
      for (const m of ["select", "update", "insert", "eq"]) b[m] = () => b;
      b.upsert = (row: Record<string, unknown>) => {
        upserts.push(row);
        return b;
      };
      b.maybeSingle = async () => ({ data: { id: ITEM }, error: null });
      b.then = (resolve: (v: unknown) => unknown) => resolve({ data: [{ id: ITEM, vehicle_id: VEHICLE }], error: null });
      return b;
    },
  };
}

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({
  revalidatePath: (path: string, type?: string) => revalidated.push(type ? `${path}|${type}` : path),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => db() }));
vi.mock("@/lib/activity/track-server", () => ({ trackAction: async () => {} }));
const writeTrace = vi.fn<(p: Record<string, unknown>) => Promise<null>>(async () => null);
vi.mock("@/lib/fleet/odometer-trace-server", () => ({
  writeOdometerTrace: (p: Record<string, unknown>) => writeTrace(p),
}));
/** Подпись проверяется отдельно (odometer-snapshot.test); здесь токен "km:<n>" значит «снимок на n км». */
vi.mock("@/lib/telematics/odometer-snapshot", () => ({
  verifySnapshot: (token: string | null | undefined) =>
    token?.startsWith("km:") ? { km: Number(token.slice(3)), at: "2026-10-18T08:00:00.000Z" } : null,
}));

let session: SessionContext;
vi.mock("@/lib/auth/session", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth/session")>()),
  getSessionContext: async () => session,
}));

const plan = await import("./service-plan");
const { servicePointRecordId } = await import("@/lib/workshop/service-point-record");

function member(over: {
  access?: Record<string, string>;
  owner?: boolean;
  all?: boolean;
  readOnly?: boolean;
}): SessionContext {
  return {
    userId: "u1",
    organization: { id: SUED, parent_id: COMPANY, is_demo: false, timezone: "Europe/Berlin" },
    company: { id: COMPANY },
    depots: [
      { id: COMPANY, name: "", isHead: true },
      { id: SUED, name: "Süd", isHead: false },
    ],
    membership: { is_owner: Boolean(over.owner), module_access: over.access ?? {} },
    isPlatformAdmin: false,
    observerMode: false,
    supportMode: false,
    billing: over.readOnly ? { accessLevel: "read_only" } : null,
    scope: over.all ? { all: true, eligible: true, orgIds: [COMPANY, SUED], access: {} } : { all: false, eligible: true },
  } as unknown as SessionContext;
}

const calls: [string, () => Promise<unknown>][] = [
  ["saveServicePlanItem", () =>
    plan.saveServicePlanItem({ make: "VW", model: "Crafter", title: "Öl", icon: "oil" as never, intervalKm: 30000, intervalMonths: null })],
  ["setServicePlanItemArchived", () => plan.setServicePlanItemArchived(ITEM, true)],
  ["setServicePoint", () => plan.setServicePoint({ vehicleId: VEHICLE, itemId: ITEM, odometer: 1000 })],
  ["setServicePointSkipped", () => plan.setServicePointSkipped({ vehicleId: VEHICLE, itemId: ITEM, skipped: true })],
];

beforeEach(() => {
  editCompanies = [];
  tables.length = 0;
  revalidated.length = 0;
  writeTrace.mockClear();
  fleet = [{ vehicle_id: VEHICLE, plate: "B-KE 1", current_odometer: 50_000 }];
});

describe("регламент: право решает фирма, а не активная локация", () => {
  it.each(calls)("%s — право только в другом депо фирмы: разрешено", async (_n, run) => {
    session = member({ access: {} });
    editCompanies = [COMPANY];
    expect(await run()).toMatchObject({ ok: true });
    expect(tables.length).toBeGreaterThan(0);
  });

  it.each(calls)("%s — «Все локации»: разрешено", async (_n, run) => {
    session = member({ owner: true, all: true });
    expect(await run()).toMatchObject({ ok: true });
    expect(tables.length).toBeGreaterThan(0);
  });

  it.each(calls)("%s — только просмотр: отказ forbidden до базы", async (_n, run) => {
    session = member({ access: { maintenance: "view" } });
    await expect(run()).rejects.toMatchObject({ digest: "forbidden" });
    expect(tables).toEqual([]);
  });

  it.each(calls)("%s — подписка «только чтение»: свой код, до базы", async (_n, run) => {
    session = member({ owner: true, readOnly: true });
    await expect(run()).rejects.toMatchObject({ digest: "subscription_read_only" });
    expect(tables).toEqual([]);
  });
});

describe("регламент: пробег машины и обновление экранов", () => {
  beforeEach(() => {
    session = member({ access: {} });
    editCompanies = [COMPANY];
  });

  it("пробег машины берётся из функции мастерской, а не из таблицы машин", async () => {
    // Мастер из другого депо `vehicles` не читает: прямое чтение дало бы «записи нет».
    expect(await plan.setServicePoint({ vehicleId: VEHICLE, itemId: ITEM, odometer: 1000 })).toEqual({ ok: true });
    expect(tables).not.toContain("vehicles");
  });

  it("сохранение одного километража не затирает ранее проставленную дату", async () => {
    upserts.length = 0;
    await plan.setServicePoint({ vehicleId: VEHICLE, itemId: ITEM, odometer: 1000 });
    expect(upserts).toHaveLength(1);
    expect(upserts[0]).not.toHaveProperty("last_done_on");
    expect(upserts[0].last_done_odometer).toBe(1000);
  });

  it("переданная дата записывается", async () => {
    upserts.length = 0;
    await plan.setServicePoint({ vehicleId: VEHICLE, itemId: ITEM, odometer: 1000, doneOn: "2026-10-01" });
    expect(upserts[0].last_done_on).toBe("2026-10-01");
  });

  it("точка выше текущего пробега — отказ", async () => {
    expect(await plan.setServicePoint({ vehicleId: VEHICLE, itemId: ITEM, odometer: 50_001 })).toEqual({
      ok: false,
      error: "errServicePointAhead",
    });
  });

  it("машины нет в мастерской фирмы — «записи нет»", async () => {
    fleet = [];
    expect(await plan.setServicePoint({ vehicleId: VEHICLE, itemId: ITEM, odometer: 1 })).toEqual({
      ok: false,
      error: "errRecordGone",
    });
  });

  it("сохранение обновляет дерево мастерской, а не адрес-редирект", async () => {
    await plan.setServicePlanItemArchived(ITEM, true);
    await plan.setServicePoint({ vehicleId: VEHICLE, itemId: ITEM, odometer: 1000 });
    expect(revalidated).not.toContain("/workshop/service-plan");
    expect(revalidated).toContain("/workshop|layout");
    expect(revalidated).toContain(`/fleet/${VEHICLE}`);
  });
});

describe("регламент: показание трекера выше пробега машины (спек 2026-10-17)", () => {
  beforeEach(() => {
    session = member({ access: {} });
    editCompanies = [COMPANY];
  });

  it("с токеном на current+300 и тем же числом — ok и след service_point", async () => {
    const res = await plan.setServicePoint({
      vehicleId: VEHICLE,
      itemId: ITEM,
      odometer: 50_300,
      trackerToken: "km:50300",
      trackerFilled: true,
    });
    expect(res).toEqual({ ok: true });
    expect(writeTrace).toHaveBeenCalledWith({
      orgId: SUED,
      vehicleId: VEHICLE,
      process: "service_point",
      recordId: servicePointRecordId(VEHICLE, ITEM),
      odometer: 50_300,
      token: "km:50300",
      filled: true,
      recordedBy: "u1",
    });
  });

  it("без токена current+300 — отказ, следа нет", async () => {
    expect(await plan.setServicePoint({ vehicleId: VEHICLE, itemId: ITEM, odometer: 50_300 })).toEqual({
      ok: false,
      error: "errServicePointAhead",
    });
    expect(writeTrace).not.toHaveBeenCalled();
  });

  it("токен на current+300, а число current+400 — отказ", async () => {
    expect(
      await plan.setServicePoint({ vehicleId: VEHICLE, itemId: ITEM, odometer: 50_400, trackerToken: "km:50300" }),
    ).toEqual({ ok: false, error: "errServicePointAhead" });
    expect(writeTrace).not.toHaveBeenCalled();
  });

  it("токен чужой машины/битый не поднимает потолок", async () => {
    expect(
      await plan.setServicePoint({ vehicleId: VEHICLE, itemId: ITEM, odometer: 50_300, trackerToken: "garbage" }),
    ).toEqual({ ok: false, error: "errServicePointAhead" });
  });

  it("снимок-выброс (скачок от 5 000 км) потолок не поднимает", async () => {
    expect(
      await plan.setServicePoint({ vehicleId: VEHICLE, itemId: ITEM, odometer: 55_000, trackerToken: "km:55000" }),
    ).toEqual({ ok: false, error: "errServicePointAhead" });
    expect(
      await plan.setServicePoint({ vehicleId: VEHICLE, itemId: ITEM, odometer: 54_999, trackerToken: "km:54999" }),
    ).toEqual({ ok: true });
  });

  it("очистка точки (null) следа не пишет", async () => {
    expect(await plan.setServicePoint({ vehicleId: VEHICLE, itemId: ITEM, odometer: null })).toEqual({ ok: true });
    expect(writeTrace).not.toHaveBeenCalled();
  });
});
