import { describe, expect, it } from "vitest";
import type { VehicleDfz, VehicleDfzEvent } from "@/types/database";
import { dfzReminders, type DfzReminderInput } from "./dfz-block";
import { reminderDetail, reminderTitle } from "./detail";

const TODAY = "2026-11-10";

function dfz(vehicle_id: string, state: VehicleDfz["state"], qr_issued_on: string | null = null): VehicleDfz {
  return {
    vehicle_id,
    organization_id: "org",
    state,
    qr_issued_on,
    activated_on: state === "active" ? "2026-11-01" : null,
    invalidated_on: null,
    holder_note: "",
    note: "",
    updated_at: "2026-11-01T00:00:00Z",
    updated_by: null,
  };
}

let seq = 0;
function ev(
  vehicle_id: string,
  kind: VehicleDfzEvent["kind"],
  employee_id: string,
  occurred_on: string,
  extra: Partial<VehicleDfzEvent> = {},
): VehicleDfzEvent {
  seq += 1;
  return {
    id: `ev${String(seq).padStart(3, "0")}`,
    organization_id: "org",
    vehicle_id,
    kind,
    employee_id,
    occurred_on,
    link_sent: false,
    relief_until: null,
    handover_id: null,
    parent_event_id: null,
    note: "",
    source: "human",
    recorded_by: null,
    created_at: `${occurred_on}T08:00:${String(seq % 60).padStart(2, "0")}Z`,
    voided_at: null,
    voided_by: null,
    void_reason: null,
    ...extra,
  };
}

const veh = (id: string, assigned: string | null, is_archived = false) => ({
  id,
  plate_number: `B-${id}`,
  assigned_employee_id: assigned,
  is_archived,
});
const emp = (id: string, extra: Partial<DfzReminderInput["employees"][number]> = {}) => ({
  id,
  full_name: `Name ${id}`,
  termination_type: null,
  employed_until: null,
  archived_at: null,
  ...extra,
});

function run(i: Partial<DfzReminderInput>) {
  return dfzReminders({ today: TODAY, dfz: [], events: [], vehicles: [], employees: [], ...i });
}
const keys = (r: ReturnType<typeof run>) => r.map((x) => x.key).sort();

describe("dfzReminders", () => {
  it("active, водитель закреплён, копии нет → dfz-missing", () => {
    const r = run({ dfz: [dfz("v1", "active")], vehicles: [veh("v1", "e1")], employees: [emp("e1")] });
    expect(keys(r)).toEqual(["dfz-missing-v1-e1"]);
    expect(r[0]).toMatchObject({
      category: "dfz",
      severity: "yellow",
      actionRequired: false,
      href: "/fleet/v1#veh-dfz",
      title: "B-v1",
      detailKey: "remDfzMissing",
    });
  });

  it("copy_waived по паре → тишина", () => {
    const r = run({
      dfz: [dfz("v1", "active")],
      events: [ev("v1", "copy_waived", "e1", "2026-11-02")],
      vehicles: [veh("v1", "e1")],
      employees: [emp("e1")],
    });
    expect(r).toEqual([]);
  });

  it("копию отозвали сегодня у закреплённого → в день события тишина", () => {
    const r = run({
      dfz: [dfz("v1", "active")],
      events: [ev("v1", "copy_issued", "e1", "2026-11-02"), ev("v1", "copy_revoked", "e1", TODAY)],
      vehicles: [veh("v1", "e1")],
      employees: [emp("e1")],
    });
    expect(r).toEqual([]);
  });

  it("машина не active → dfz-missing нет", () => {
    const r = run({ dfz: [dfz("v1", "invalid")], vehicles: [veh("v1", "e1")], employees: [emp("e1")] });
    expect(r).toEqual([]);
  });

  it("pending 2 дня → dfz-unconfirmed", () => {
    const r = run({
      dfz: [dfz("v1", "active")],
      events: [ev("v1", "copy_issued", "e1", "2026-11-08")],
      vehicles: [veh("v1", "e1")],
      employees: [emp("e1")],
    });
    expect(keys(r)).toEqual(["dfz-unconfirmed-v1-e1"]);
    expect(r[0]).toMatchObject({ severity: "yellow", detailKey: "remDfzUnconfirmed", detailParams: { name: "Name e1" } });
  });

  it("pending с сегодняшнего дня → тишина; подтверждённая → тишина", () => {
    expect(
      run({
        dfz: [dfz("v1", "active")],
        events: [ev("v1", "copy_issued", "e1", TODAY)],
        vehicles: [veh("v1", "e1")],
        employees: [emp("e1")],
      }),
    ).toEqual([]);
    expect(
      run({
        dfz: [dfz("v1", "active")],
        events: [ev("v1", "copy_issued", "e1", "2026-11-01"), ev("v1", "copy_confirmed", "e1", "2026-11-02")],
        vehicles: [veh("v1", "e1")],
        employees: [emp("e1")],
      }),
    ).toEqual([]);
  });

  it("copy_issued сегодня у незакреплённого → тишина", () => {
    const r = run({
      dfz: [dfz("v1", "active")],
      events: [
        ev("v1", "copy_issued", "e1", "2026-11-01"),
        ev("v1", "copy_confirmed", "e1", "2026-11-01"),
        ev("v1", "copy_issued", "e2", TODAY),
      ],
      vehicles: [veh("v1", "e1")],
      employees: [emp("e1"), emp("e2")],
    });
    expect(r).toEqual([]);
  });

  it("копия у незакреплённого с прошлых дней → dfz-stray", () => {
    const r = run({
      dfz: [dfz("v1", "active")],
      events: [ev("v1", "copy_issued", "e2", "2026-11-05"), ev("v1", "copy_confirmed", "e2", "2026-11-05")],
      vehicles: [veh("v1", "e1")],
      employees: [emp("e1"), emp("e2")],
    });
    expect(keys(r)).toEqual(["dfz-missing-v1-e1", "dfz-stray-v1-e2"]);
    expect(r.find((x) => x.key === "dfz-stray-v1-e2")).toMatchObject({
      detailKey: "remDfzStray",
      detailParams: { name: "Name e2" },
      href: "/fleet/v1#veh-dfz",
    });
  });

  it("Review 4: подмена до завтра → сегодня тишина, послезавтра stray", () => {
    const input: Partial<DfzReminderInput> = {
      dfz: [dfz("v1", "active")],
      events: [
        ev("v1", "copy_issued", "e2", "2026-11-05", { relief_until: "2026-11-11" }),
        ev("v1", "copy_confirmed", "e2", "2026-11-05"),
      ],
      vehicles: [veh("v1", null)],
      employees: [emp("e2")],
    };
    expect(run(input)).toEqual([]);
    expect(dfzReminders({ ...(input as DfzReminderInput), today: "2026-11-11" })).toEqual([]);
    expect(keys(dfzReminders({ ...(input as DfzReminderInput), today: "2026-11-12" }))).toEqual(["dfz-stray-v1-e2"]);
  });

  it("Review 3: увольнение назначено на будущее, копия на руках, машина за ним → тишина", () => {
    const r = run({
      dfz: [dfz("v1", "active")],
      events: [ev("v1", "copy_issued", "e1", "2026-11-01"), ev("v1", "copy_confirmed", "e1", "2026-11-01")],
      vehicles: [veh("v1", "e1")],
      employees: [emp("e1", { termination_type: "employer", employed_until: "2026-11-30" })],
    });
    expect(r).toEqual([]);
  });

  it("уволенный, машина за ним всё ещё числится → ждём акта, тишина", () => {
    const r = run({
      dfz: [dfz("v1", "active")],
      events: [ev("v1", "copy_issued", "e1", "2026-11-01"), ev("v1", "copy_confirmed", "e1", "2026-11-01")],
      vehicles: [veh("v1", "e1")],
      employees: [emp("e1", { employed_until: "2026-11-05" })],
    });
    expect(r).toEqual([]);
  });

  it("уволенный держит копию незакреплённой машины → только dfz-stray с пометкой", () => {
    const r = run({
      dfz: [dfz("v1", "active")],
      events: [ev("v1", "copy_issued", "e2", "2026-11-01"), ev("v1", "copy_confirmed", "e2", "2026-11-01")],
      vehicles: [veh("v1", null)],
      employees: [emp("e2", { employed_until: "2026-11-05" })],
    });
    expect(keys(r)).toEqual(["dfz-stray-v1-e2"]);
    expect(r[0].detailKey).toBe("remDfzStrayDismissed");
  });

  it("архивный сотрудник с копией под подменой → dfz-dismissed на карточку сотрудника", () => {
    const r = run({
      dfz: [dfz("v1", "active")],
      events: [
        ev("v1", "copy_issued", "e2", "2026-11-01", { relief_until: "2026-11-20" }),
        ev("v1", "copy_confirmed", "e2", "2026-11-01"),
      ],
      vehicles: [veh("v1", null)],
      employees: [emp("e2", { archived_at: "2026-11-06T10:00:00Z" })],
    });
    expect(keys(r)).toEqual(["dfz-dismissed-e2"]);
    expect(r[0]).toMatchObject({
      title: "Name e2",
      href: "/employees/e2#emp-dfz",
      detailKey: "remDfzDismissed",
      detailParams: { count: 1 },
      severity: "yellow",
      actionRequired: false,
    });
  });

  it("архив + active → один dfz-archived с держателями, без stray/missing", () => {
    const r = run({
      dfz: [dfz("v1", "active")],
      events: [ev("v1", "copy_issued", "e2", "2026-11-01"), ev("v1", "copy_issued", "e3", "2026-11-01")],
      vehicles: [veh("v1", "e1", true)],
      employees: [emp("e1"), emp("e2"), emp("e3", { employed_until: "2026-11-01" })],
    });
    expect(keys(r)).toEqual(["dfz-archived-v1"]);
    expect(r[0]).toMatchObject({
      severity: "yellow",
      detailKey: "remDfzArchived",
      detailParams: { names: "Name e2, Name e3" },
      href: "/fleet/v1#veh-dfz",
    });
  });

  it("архив + qr_issued (даже свежий) → dfz-archived «отметь QR неиспользованным»", () => {
    const r = run({ dfz: [dfz("v1", "qr_issued", "2026-11-09")], vehicles: [veh("v1", null, true)] });
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ key: "dfz-archived-v1", detailKey: "remDfzArchivedQr" });
    expect(r[0].detailParams).toBeUndefined();
  });

  it("держатель другой локации (имени нет) → «Сотрудник другой локации», не пусто", () => {
    const r = run({
      dfz: [dfz("v1", "active"), dfz("v2", "active")],
      events: [ev("v1", "copy_issued", "eX", "2026-11-01"), ev("v2", "copy_issued", "eX", "2026-11-01")],
      vehicles: [veh("v1", null), veh("v2", null, true)],
      employees: [],
    });
    const stray = r.find((x) => x.key === "dfz-stray-v1-eX")!;
    expect(stray.detailParams).toEqual({ name: { key: "dfzOtherLocationEmployee" } });
    expect(reminderDetail(stray, "ru")).toContain("Сотрудник другой локации");
    const archived = r.find((x) => x.key === "dfz-archived-v2")!;
    expect(reminderDetail(archived, "ru")).toContain("Сотрудник другой локации");
    expect(reminderDetail(archived, "ru")).not.toContain("—");
    for (const x of r) expect(reminderTitle(x, "ru")).not.toBe("");
  });

  it("закреплённый водитель ушёл (последний день прошёл / архив) → dfz-missing нет", () => {
    const base = { dfz: [dfz("v1", "active")], vehicles: [veh("v1", "e1")] };
    expect(run({ ...base, employees: [emp("e1", { employed_until: "2026-11-09" })] })).toEqual([]);
    expect(run({ ...base, employees: [emp("e1", { archived_at: "2026-11-05T00:00:00Z" })] })).toEqual([]);
    expect(keys(run({ ...base, employees: [emp("e1", { employed_until: "2026-11-10" })] }))).toEqual(["dfz-missing-v1-e1"]);
  });

  it("архив + invalid → тишина", () => {
    expect(run({ dfz: [dfz("v1", "invalid")], vehicles: [veh("v1", null, true)] })).toEqual([]);
  });

  it("QR 8 дней → expiring yellow, 11 дней → expired yellow, 3 дня → тишина", () => {
    const exp = run({ dfz: [dfz("v1", "qr_issued", "2026-11-02")], vehicles: [veh("v1", null)] });
    expect(exp).toHaveLength(1);
    expect(exp[0]).toMatchObject({
      key: "dfz-qr-v1-2026-11-02",
      severity: "yellow",
      actionRequired: false,
      detailKey: "remDfzQrExpiring",
      detailParams: { days: 2 },
    });
    expect(reminderDetail(exp[0], "de")).toContain("2 Tage");
    expect(reminderDetail(exp[0], "pl")).toContain("2 dni");
    const gone = run({ dfz: [dfz("v1", "qr_issued", "2026-10-30")], vehicles: [veh("v1", null)] });
    expect(gone[0]).toMatchObject({ key: "dfz-qr-v1-2026-10-30", severity: "yellow", detailKey: "remDfzQrExpired" });
    expect(run({ dfz: [dfz("v1", "qr_issued", "2026-11-07")], vehicles: [veh("v1", null)] })).toEqual([]);
  });

  it("отменённые события не считаются", () => {
    const r = run({
      dfz: [dfz("v1", "active")],
      events: [ev("v1", "copy_waived", "e1", "2026-11-02", { voided_at: "2026-11-03T00:00:00Z" })],
      vehicles: [veh("v1", "e1")],
      employees: [emp("e1")],
    });
    expect(keys(r)).toEqual(["dfz-missing-v1-e1"]);
  });
});
