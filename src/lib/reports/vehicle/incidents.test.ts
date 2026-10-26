// @vitest-environment node
// ДТП и штрафы в досье машины (решение владельца 28.09): свои разделы, право
// «ДТП и штрафы» в локации машины; без права — пометка, а не ошибка и не «0».
import { describe, expect, it, vi } from "vitest";
import type { SessionContext } from "@/types/database";
import { messages } from "@/lib/i18n/messages";
import { buildAccidents, buildFines, vehicleFinesTotal, vehicleOwnFaultCount, voidedAsOf } from "./build-incidents";
import { vehicleDossierRightsByOrg } from "./rights-server";
import { buildVehicleDossier } from "./build";
import { collectVehicleDossier } from "./collect-server";
import { exportVehicleDossier, type DossierExportDeps } from "./export-server";
import { ctxFixture, dossierFixture } from "./fixtures";

// Голова компании — запрос служебным клиентом; здесь компания всегда та же, что у сборщика.
vi.mock("@/lib/fuel-audit/fuel-org-server", () => ({ fuelHeadOf: async (id: string) => id }));
import { parseDossierParams, VEHICLE_SECTIONS, type DossierParams } from "./params";
import type { VehicleAccidentRow, VehicleFineRow } from "./data";

const base: DossierParams = {
  vehicleId: "veh", period: { from: null, to: null }, locale: "ru", format: "pdf",
  attachments: "none", showNames: true, sections: ["accidents", "fines"],
};

const accident = (over: Partial<VehicleAccidentRow> = {}): VehicleAccidentRow => ({
  id: "acc1", occurred_at: "2026-05-10T08:00:00Z", driver_id: "a", fault: "ours",
  insurer_reported_on: "2026-05-11", settled_on: null, report_path: null, voided_at: null, ...over,
});
const fine = (over: Partial<VehicleFineRow> = {}): VehicleFineRow => ({
  id: "f1", occurred_at: "2026-06-01T10:00:00Z", kind: "speeding", amount: 70, authority: "Stadt Berlin",
  case_number: "AZ-1", driver_id: "b", driver_name: "", driver_unresolved: false, forwarded_on: null, paid_on: null,
  appealed_on: null, voided_at: null, ...over,
});

describe("реестр разделов", () => {
  it("ДТП и штрафы — свои разделы, внутренние, личные и только при праве incidents", () => {
    for (const id of ["accidents", "fines"] as const) {
      const s = VEHICLE_SECTIONS.find((x) => x.id === id)!;
      expect(s).toMatchObject({ internal: true, personal: true, needs: "incidents" });
      expect(messages.de[s.descKey as keyof typeof messages.de]).toBeTruthy();
    }
  });

  it("адрес с разделами ДТП и штрафов разбирается в порядке реестра", () => {
    const p = parseDossierParams(new URLSearchParams("vehicle=6f1c2a4e-1b7d-4c1a-9f3e-2d5b8a7c9e10&sections=fines,accidents,damage"), "de");
    expect("error" in p ? p : p.sections).toEqual(["damage", "accidents", "fines"]);
  });
});

describe("построители", () => {
  it("без права — пометка «нет права», ни строки таблицы, ни «пусто»", () => {
    const data = dossierFixture({ incidentsAllowed: false, accidents: [accident()], fines: [fine()] });
    for (const sec of [buildAccidents(data, base, ctxFixture(true)), buildFines(data, base, ctxFixture(true))]) {
      expect(sec.blocks).toEqual([{ kind: "note", text: "rptNoIncidentsRight" }]);
    }
  });

  it("с правом и без записей — «в KEPwise не внесено»", () => {
    const data = dossierFixture({ incidentsAllowed: true });
    expect(buildAccidents(data, base, ctxFixture()).blocks[0]).toMatchObject({ kind: "empty", reason: "not_recorded" });
    expect(buildFines(data, base, ctxFixture()).blocks[0]).toMatchObject({ kind: "empty", reason: "not_recorded" });
  });

  it("записи есть, но не в периоде — «за период записей нет»", () => {
    const data = dossierFixture({ incidentsAllowed: true, accidents: [accident()], fines: [fine()] });
    const p = { ...base, period: { from: "2026-08-01", to: "2026-08-31" } };
    expect(buildAccidents(data, p, ctxFixture()).blocks[0]).toMatchObject({ kind: "empty", reason: "none_in_period" });
    expect(buildFines(data, p, ctxFixture()).blocks[0]).toMatchObject({ kind: "empty", reason: "none_in_period" });
  });

  it("ДТП: таблица с водителем и счёт «по нашей вине»; аннулированное вне счёта", () => {
    const rows = [accident(), accident({ id: "acc2", voided_at: "2026-05-12T00:00:00Z" }), accident({ id: "acc3", fault: "third_party" })];
    const sec = buildAccidents(dossierFixture({ incidentsAllowed: true, accidents: rows }), base, ctxFixture(true));
    const table = sec.blocks[0] as { kind: string; rows: unknown[][] };
    expect(table.kind).toBe("table");
    expect(table.rows).toHaveLength(3);
    expect(table.rows[0][1]).toBe("Anna Nowak");
    expect(vehicleOwnFaultCount(rows)).toBe(1);
    expect(sec.blocks).toContainEqual({ kind: "note", text: "rptAccOwnFault(n=1)" });
    expect(sec.blocks).toContainEqual({ kind: "note", text: "rptVoidedOutOfTotals" });
    expect(sec.blocks).toContainEqual({ kind: "note", text: "rptAccNoThirdPartyVehicle" });
  });

  it("имена водителей скрыты — «Водитель N», как в остальном досье", () => {
    const sec = buildAccidents(dossierFixture({ incidentsAllowed: true, accidents: [accident()] }), base, ctxFixture(false));
    expect((sec.blocks[0] as { rows: unknown[][] }).rows[0][1]).not.toBe("Anna Nowak");
  });

  it("штрафы: сумма без аннулированных и писем без суммы", () => {
    const rows = [fine(), fine({ id: "f2", amount: 30, voided_at: "2026-06-02T00:00:00Z" }), fine({ id: "f3", amount: null })];
    expect(vehicleFinesTotal(rows)).toBe(70);
    const sec = buildFines(dossierFixture({ incidentsAllowed: true, fines: rows }), base, ctxFixture(true));
    expect((sec.blocks[0] as { rows: unknown[][] }).rows).toHaveLength(3);
    expect(sec.blocks.some((b) => b.kind === "note" && b.text.startsWith("rptFinesTotal"))).toBe(true);
  });

  it("досье целиком: разделы ДТП и штрафов стоят после повреждений", () => {
    const { document } = buildVehicleDossier(dossierFixture({ incidentsAllowed: true }), { ...base, sections: ["fines", "damage", "accidents", "odometer"] }, ctxFixture());
    expect(document.sections.map((s) => s.id)).toEqual(["damage", "accidents", "fines", "odometer"]);
  });
});

// ─── Сборщик: без права строки ДТП и штрафов не читаются вовсе ─────────────

function fakeDb() {
  const tables: string[] = [];
  const builder = (table: string) => {
    tables.push(table);
    const b: Record<string, unknown> = {};
    const self = () => b;
    Object.assign(b, {
      select: self, order: self, range: self, limit: self, eq: self, neq: self, in: self, is: self, lt: self, or: self, not: self,
      maybeSingle: async () => ({ data: table === "vehicles" ? { id: "veh", organization_id: "org-a", is_archived: false } : null, error: null }),
      then: (res: (v: unknown) => unknown) =>
        Promise.resolve(table === "organizations"
          ? { data: [{ id: "org-a", name: "A", location_name: null, parent_id: "co", timezone: "Europe/Berlin" }, { id: "co", name: "Co", location_name: null, parent_id: null, timezone: "Europe/Berlin" }], error: null }
          : { data: [], error: null }).then(res),
    });
    return b;
  };
  return { db: { from: builder } as never, tables };
}

describe("сборщик", () => {
  it("без права ДТП и штрафы не запрашиваются, даже если разделы отмечены", async () => {
    const { db, tables } = fakeDb();
    const data = await collectVehicleDossier(db, { orgIds: ["org-a"], companyId: "co" }, base, { incidents: false });
    expect(tables).not.toContain("accidents");
    expect(tables).not.toContain("fines");
    expect(data?.incidentsAllowed).toBe(false);
  });

  it("право по умолчанию — нет (забытый аргумент не открывает ДТП)", async () => {
    const { db, tables } = fakeDb();
    await collectVehicleDossier(db, { orgIds: ["org-a"], companyId: "co" }, base);
    expect(tables).not.toContain("accidents");
  });

  it("с правом — читаются только отмеченные разделы", async () => {
    const { db, tables } = fakeDb();
    const data = await collectVehicleDossier(db, { orgIds: ["org-a"], companyId: "co" }, { ...base, sections: ["fines"] }, { incidents: true });
    expect(tables).toContain("fines");
    expect(tables).not.toContain("accidents");
    expect(data?.incidentsAllowed).toBe(true);
  });
});

// ─── Выгрузка: право спрашивается в локации машины и доходит до сборщика ────

const VEH = "6f1c2a4e-1b7d-4c1a-9f3e-2d5b8a7c9e10";
const session = {
  userId: "u1", profile: { locale: "de" }, organization: { id: "org1", timezone: "Europe/Berlin" },
  company: { id: "org1", name: "KEP" }, membership: { is_owner: true, module_access: {} },
  depots: [{ id: "org1" }], isPlatformAdmin: false,
} as unknown as SessionContext;

function exportDeps(over: Partial<DossierExportDeps> = {}): DossierExportDeps {
  const bucket = {
    upload: vi.fn(async () => ({ data: {}, error: null })),
    createSignedUrl: vi.fn(async () => ({ data: { signedUrl: "https://s/x" }, error: null })),
    list: vi.fn(async () => ({ data: [], error: null })),
    remove: vi.fn(async () => ({ data: [], error: null })),
  };
  return {
    adminDb: vi.fn(() => ({ storage: { from: () => bucket } }) as never),
    reportOrgIds: vi.fn(async () => ["org1"]),
    collect: vi.fn(async () => dossierFixture()),
    loadImages: vi.fn(async () => ({ images: {}, shownPhotos: 0, totalPhotos: 0, failed: [], failedPhotos: [] })),
    audit: vi.fn(async () => true),
    track: vi.fn(async () => undefined),
    renderPdf: vi.fn(async () => Buffer.from("%PDF")),
    renderXlsx: vi.fn(async () => Buffer.from("PK")),
    now: () => new Date("2026-09-28T10:00:00Z"),
    uuid: () => "11111111-2222-4333-8444-555555555555",
    ...over,
  };
}

describe("выгрузка", () => {
  it("разделы ДТП/штрафов отмечены — право спрашивается и уходит в сборщик", async () => {
    const incidentsRights = vi.fn(async () => ({ incidents: true }));
    const d = exportDeps({ incidentsRights });
    const r = await exportVehicleDossier(session, new URLSearchParams(`vehicle=${VEH}&sections=accidents`), d);
    expect(r.status).toBe(200);
    expect(incidentsRights).toHaveBeenCalledWith(expect.anything(), session, VEH, ["org1"]);
    expect((d.collect as ReturnType<typeof vi.fn>).mock.calls[0][3]).toEqual({ incidents: true });
  });

  it("разделы не отмечены — право не спрашивается, сборщику уходит «нет права»", async () => {
    const incidentsRights = vi.fn(async () => ({ incidents: true }));
    const d = exportDeps({ incidentsRights });
    await exportVehicleDossier(session, new URLSearchParams(`vehicle=${VEH}&sections=damage`), d);
    expect(incidentsRights).not.toHaveBeenCalled();
    expect((d.collect as ReturnType<typeof vi.fn>).mock.calls[0][3]).toEqual({ incidents: false });
  });

  it("без права в локации машины — файл всё равно выгружается (не 403)", async () => {
    const d = exportDeps({ incidentsRights: vi.fn(async () => ({ incidents: false })) });
    const r = await exportVehicleDossier(session, new URLSearchParams(`vehicle=${VEH}&sections=accidents,fines`), d);
    expect(r.status).toBe(200);
  });
});

// T6 (/qa 28.09): статус — сегодняшний, и это сказано; сумма — на конец периода.
describe("ДТП и штрафы: состояние на конец периода", () => {
  const past = { ...base, period: { from: "2026-06-01", to: "2026-06-30" } };

  it("период закончился раньше сегодня — столбец состояния помечен «на сегодня»", () => {
    const data = dossierFixture({ incidentsAllowed: true, accidents: [accident({ occurred_at: "2026-06-10T08:00:00Z" })], fines: [fine()] });
    const acc = buildAccidents(data, past, ctxFixture()).blocks[0] as { columns: string[] };
    const fin = buildFines(data, past, ctxFixture()).blocks[0] as { columns: string[] };
    expect(acc.columns).toContain("rptColStatus (rptAsOfToday)");
    expect(fin.columns).toContain("rptColStatus (rptAsOfToday)");
  });

  it("период по сегодня — без пометки", () => {
    const data = dossierFixture({ incidentsAllowed: true, fines: [fine()] });
    const fin = buildFines(data, base, ctxFixture()).blocks[0] as { columns: string[] };
    expect(fin.columns).toContain("rptColStatus");
  });

  it("штраф аннулирован ПОСЛЕ периода — в сумме периода он ещё есть", () => {
    const rows = [fine(), fine({ id: "f2", amount: 30, voided_at: "2026-08-02T00:00:00Z" })];
    const ctx = ctxFixture();
    expect(vehicleFinesTotal(rows, voidedAsOf("2026-06-30", ctx.day))).toBe(100);
    expect(vehicleFinesTotal(rows)).toBe(70);
    const sec = buildFines(dossierFixture({ incidentsAllowed: true, fines: rows }), past, ctx);
    const total = sec.blocks.find((b) => b.kind === "note" && b.text.startsWith("rptFinesTotal")) as { text: string } | undefined;
    expect(total?.text).toContain("100");
    expect(sec.blocks.some((b) => b.kind === "note" && b.text === "rptVoidedOutOfTotals")).toBe(false);
  });
});

// R5 (/qa 28.09): экран берёт право локации выбранной машины — как файл.
describe("права досье по локациям", () => {
  const sessionOf = (over: Record<string, unknown> = {}) =>
    ({ userId: "u1", isPlatformAdmin: false, ...over }) as unknown as SessionContext;
  const dbWith = (rows: unknown[], error: unknown = null) =>
    ({ from: () => ({ select: () => ({ eq: () => ({ in: async () => ({ data: rows, error }) }) }) }) }) as never;

  it("у каждой локации своё право; нет членства — нет права", async () => {
    const r = await vehicleDossierRightsByOrg(
      dbWith([
        { organization_id: "head", is_owner: false, is_active: true, module_access: { incidents: "view" } },
        { organization_id: "depot", is_owner: false, is_active: true, module_access: { fleet: "edit" } },
      ]),
      sessionOf(),
      ["head", "depot", "other"],
    );
    expect(r).toEqual({ head: { incidents: true }, depot: { incidents: false }, other: { incidents: false } });
  });

  it("сбой чтения — прав нет нигде (fail-closed)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await vehicleDossierRightsByOrg(dbWith([], { message: "down" }), sessionOf(), ["head"]);
    expect(r).toEqual({ head: { incidents: false } });
  });
});
