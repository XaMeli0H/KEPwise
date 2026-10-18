// Движок напоминаний целиком — на подставной базе.
//
// Зачем: колокольчик спрашивает ленту раз в минуту у каждого, кто работает, и
// до 27.09 движок ходил в базу ступеньками (~25 ожиданий подряд), дважды читал
// организацию и трижды — машины, тащил все рекламации ради просроченных и весь
// журнал склада ради пары позиций с минимумом (ночной прогон 27.09, M4).
// Переделка на волны не должна была поменять НИ ОДНОЙ строки ленты — этот тест
// держит результат на наборе данных, который задевает почти все блоки, и
// заодно форму запросов: пояс и компания из сессии, рекламации без решённых.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { reminderDetail } from "./detail";

type Row = Record<string, unknown>;
type Call = { table: string; ops: [string, unknown[]][] };

const calls: Call[] = [];
let tables: Record<string, Row[]> = {};

// Подставной PostgREST: простые фильтры по колонкам, которые есть в строке,
// применяются; всё остальное (вложенные связи, анти-join) — пропускается.
function fakeClient() {
  return {
    from(table: string) {
      const call: Call = { table, ops: [] };
      calls.push(call);
      const filters: ((r: Row) => boolean)[] = [];
      let single = false;
      const has = (r: Row, c: string) => !c.includes(".") && c in r;
      const b: Record<string, unknown> = {};
      const chain = (name: string, fn?: (...a: unknown[]) => void) => {
        b[name] = (...a: unknown[]) => {
          call.ops.push([name, a]);
          fn?.(...a);
          return b;
        };
      };
      chain("select");
      chain("overrideTypes");
      chain("order");
      chain("range");
      chain("limit");
      chain("or");
      // Узкая выборка гроссбуха отпуска (`.filter(col, op, value)`) — пропускаем.
      chain("filter");
      chain("eq", (c, v) => filters.push((r) => !has(r, c as string) || r[c as string] === v));
      chain("neq", (c, v) => filters.push((r) => !has(r, c as string) || r[c as string] !== v));
      chain("is", (c, v) => filters.push((r) => !has(r, c as string) || (r[c as string] ?? null) === v));
      chain("in", (c, v) =>
        filters.push((r) => !has(r, c as string) || (v as unknown[]).includes(r[c as string])),
      );
      chain("gte", (c, v) => filters.push((r) => !has(r, c as string) || String(r[c as string]) >= String(v)));
      chain("lte", (c, v) => filters.push((r) => !has(r, c as string) || String(r[c as string]) <= String(v)));
      chain("gt", (c, v) => filters.push((r) => !has(r, c as string) || Number(r[c as string]) > Number(v)));
      chain("not", (c, op, v) =>
        filters.push((r) => !has(r, c as string) || !(op === "is" && (r[c as string] ?? null) === v)),
      );
      chain("maybeSingle", () => {
        single = true;
      });
      b.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) => {
        const rows = (tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
        return Promise.resolve({ data: single ? (rows[0] ?? null) : rows, error: null }).then(resolve, reject);
      };
      return b;
    },
    // Руководитель пересчёта (`inventory_count_leader`) — ответ задаёт тест.
    rpc: async (fn: string, args: Record<string, unknown>) => {
      rpcCalls.push({ fn, args });
      if (fn === "complaint_people_names") {
        const ids = args.p_ids as string[];
        return { data: ids.filter((i) => i === "e3").map((id) => ({ id, full_name: "Carl" })), error: null };
      }
      return { data: fn === "inventory_count_leader" ? leaderAnswer : null, error: null };
    },
  };
}

const rpcCalls: { fn: string; args: Record<string, unknown> }[] = [];
let leaderAnswer = true;
// Локации фирмы с подписями — служебным ключом; здесь подставные.
const locationCalls: string[] = [];
vi.mock("@/lib/inventory/locations-server", () => ({
  locationLabelsForHead: async (companyId: string) => {
    locationCalls.push(companyId);
    return [
      { orgId: "head", label: "Zentrale" },
      { orgId: "depot", label: "Depot Süd" },
    ];
  },
}));

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeClient() }));
vi.mock("@/lib/reminders/marktzugang-block", () => ({
  maReminders: async () => [
    {
      key: "ma-reg-not-submitted",
      category: "marktzugang",
      title: "",
      detail: "",
      href: "/marktzugang/lists/BNETZA",
      severity: "red",
      actionRequired: true,
    },
  ],
}));
const inspectionSpy = vi.fn();
vi.mock("@/lib/inspection/query", () => ({
  getInspectionOverview: (...a: unknown[]) => {
    inspectionSpy(...a);
    return Promise.resolve([
      {
        vehicleId: "v1",
        plateNumber: "B-1",
        make: "Ford",
        model: "Transit",
        due: true,
        daysUntil: null,
        nextDue: null,
        lastInspectedOn: null,
      },
    ]);
  },
}));
vi.mock("@/lib/vehicle-tasks/query", () => ({
  getOpenVehicleTasks: async () => [
    { id: "t1", vehicle_id: "v1", plate_number: "B-1", make: "Ford", model: "Transit", title: "Reifen", due_date: "2026-09-01" },
  ],
}));

import { getReminders } from "./query";
import { planKey } from "@/lib/workshop/service-plan";

function fixtures(): Record<string, Row[]> {
  return {
    organizations: [{ id: "org", timezone: "Europe/Berlin", parent_id: null }],
    employees: [
      {
        id: "e1", full_name: "Anna", is_driver: true, archived_at: null, birth_date: "1990-09-30",
        job_role: "driver", onboarding: {}, employed_since: "2026-09-01", internship_started_on: null,
        employed_until: null, organization_id: "org",
      },
      {
        id: "e2", full_name: "Bob", is_driver: true, archived_at: null, birth_date: null,
        job_role: "driver", onboarding: {}, employed_since: "2020-01-01", internship_started_on: null,
        employed_until: null, organization_id: "org",
      },
      {
        // Уволенный водитель: его имя всё ещё нужно рекламации.
        id: "e3", full_name: "Carl", is_driver: true, archived_at: "2026-01-01T00:00:00Z", birth_date: null,
        job_role: "driver", onboarding: {}, employed_since: "2020-01-01", internship_started_on: null,
        employed_until: null, organization_id: "org",
      },
    ],
    vehicles: [
      {
        id: "v1", fleet_number: "1", plate_number: "B-1", make: "Ford", model: "Transit", year: 2020,
        current_odometer: 100000, last_service_odometer: 90000, service_interval_km: 10300,
        vehicle_class: "N1", is_archived: false, organization_id: "org",
      },
      {
        id: "v2", fleet_number: "2", plate_number: "B-2", make: "VW", model: "Crafter", year: 2021,
        current_odometer: 5000, last_service_odometer: null, service_interval_km: 15000,
        vehicle_class: "N2", is_archived: false, organization_id: "org",
      },
      {
        id: "v3", fleet_number: "3", plate_number: "B-3", make: "MB", model: "Sprinter", year: 2018,
        current_odometer: 250000, last_service_odometer: 240000, service_interval_km: 15000,
        vehicle_class: "N1", is_archived: true, organization_id: "org",
      },
    ],
    // Срок ответа GLS (258): конец дня по Берлину = 21:59:59Z летом.
    complaints: [
      // Срок сегодня (27.09) — жёлтая.
      { id: "c1", parcel_number: "P-1", client_task_no: "TSK100", client_tour_no: "T-7", driver_id: "e3", occurred_on: "2026-09-10", status: "open", kind: "not_received", due_at: "2026-09-27T21:59:59.000Z", due_legacy: false, organization_id: "org" },
      // Закрыта и ждёт GLS — напоминаний нет.
      { id: "c2", parcel_number: "P-2", client_task_no: null, client_tour_no: "", driver_id: "e2", occurred_on: "2026-09-01", status: "resolved", kind: "not_received", due_at: "2026-09-02T21:59:59.000Z", due_legacy: false, organization_id: "org" },
      { id: "c3", parcel_number: "P-3", client_task_no: null, client_tour_no: "", driver_id: "e2", occurred_on: "2026-09-25", status: "waiting_client", kind: "not_received", due_at: "2026-09-26T21:59:59.000Z", due_legacy: false, organization_id: "org" },
      // Просрочена — красная; без номера задания в заголовке посылка, без тура — пусто.
      { id: "c4", parcel_number: "P-4", client_task_no: null, client_tour_no: "", driver_id: "e3", occurred_on: "2026-08-25", status: "open", kind: "damaged", due_at: "2026-09-24T21:59:59.000Z", due_legacy: false, organization_id: "org" },
      // Старая запись без пересчёта срока, информационная и без срока — молчат.
      { id: "c5", parcel_number: "P-5", client_task_no: null, client_tour_no: "", driver_id: null, occurred_on: "2026-01-05", status: "open", kind: "not_received", due_at: "2026-01-08T22:59:59.000Z", due_legacy: true, organization_id: "org" },
      { id: "c6", parcel_number: "P-6", client_task_no: null, client_tour_no: "", driver_id: null, occurred_on: "2026-09-20", status: "open", kind: "information", due_at: null, due_legacy: false, organization_id: "org" },
      { id: "c7", parcel_number: "P-7", client_task_no: null, client_tour_no: "", driver_id: null, occurred_on: "2026-09-20", status: "open", kind: "not_received", due_at: null, due_legacy: false, organization_id: "org" },
      // Срок завтра — ещё рано.
      { id: "c8", parcel_number: "P-8", client_task_no: null, client_tour_no: "", driver_id: null, occurred_on: "2026-09-24", status: "open", kind: "not_received", due_at: "2026-09-28T21:59:59.000Z", due_legacy: false, organization_id: "org" },
    ],
    vehicle_documents: [
      { id: "d1", vehicle_id: "v1", doc_type: "tuv_hu", expires_on: "2026-10-10", organization_id: "org" },
      { id: "d2", vehicle_id: "v1", doc_type: "registration", expires_on: null, organization_id: "org" },
      { id: "d3", vehicle_id: "v2", doc_type: "warranty", expires_on: "2026-10-15", organization_id: "org" },
    ],
    insurance_policies: [],
    fines: [
      { id: "f1", vehicle_id: "v3", hearing_due_on: "2026-09-30", payment_due_on: null, forwarded_on: null, paid_on: null, appealed_on: null, voided_at: null, organization_id: "org" },
    ],
    accidents: [
      { id: "a1", vehicle_id: "v3", occurred_at: "2026-09-25T22:30:00Z", insurer_reported_on: null, voided_at: null, organization_id: "org" },
    ],
    ma_documents: [],
    ma_company_profiles: [],
    vehicle_damage_inspections: [],
    workshop_items: [
      { id: "w1", name: "Öl", unit: "l", min_quantity: 5, archived_at: null, company_id: "org" },
      { id: "w2", name: "Filter", unit: "pc", min_quantity: 0, archived_at: null, company_id: "org" },
    ],
    workshop_movements: [
      { id: "m1", item_id: "w1", kind: "in", quantity: 4, company_id: "org" },
      { id: "m2", item_id: "w1", kind: "out", quantity: 1, company_id: "org" },
      { id: "m3", item_id: "w2", kind: "out", quantity: 9, company_id: "org" },
    ],
    repairs: [],
    workshop_equipment: [
      { id: "eq1", name: "Hebebühne", warranty_until: "2026-10-05", uvv_interval_months: 12, status: "active", company_id: "org" },
    ],
    workshop_equipment_checks: [],
    fuel_cards: [{ id: "card1", card_number: "7001", valid_until: null, status: "lost", organization_id: "org" }],
    onboarding_items: [{ key: "k1", item_group: "field", is_active: true, organization_id: "org" }],
    onboarding_group_roles: [],
    staff_briefings: [
      { id: "b1", category: "gesamtunterweisung", job_roles: ["driver"], status: "closed", hire_employee_id: null, organization_id: "org" },
      { id: "b2", category: "fahrer_uvv", job_roles: ["driver"], status: "closed", hire_employee_id: null, organization_id: "org" },
      { id: "b3", category: "brandschutz", job_roles: ["driver"], status: "draft", hire_employee_id: null, organization_id: "org" },
    ],
    staff_briefing_participants: [
      { id: "p1", employee_id: "e2", status: "signed", cycle_months: 12, organization_id: "org",
        staff_briefings: { category: "gesamtunterweisung", briefing_date: "2025-09-01", status: "closed" } },
      { id: "p2", employee_id: "e1", status: "paper", cycle_months: 12, organization_id: "org",
        staff_briefings: { category: "fahrer_uvv", briefing_date: "2025-10-20", status: "closed" } },
      { id: "p3", employee_id: "e2", status: "pending", cycle_months: 12, organization_id: "org",
        staff_briefings: { category: "fahrer_uvv", briefing_date: "2026-09-01", status: "draft" } },
      { id: "p4", employee_id: "e1", status: "signed", cycle_months: 12, organization_id: "org",
        staff_briefings: { category: "datenschutz", briefing_date: "2026-09-02", status: "draft" } },
    ],
    sick_leaves: [
      { id: "s1", employee_id: "e1", starts_on: "2026-09-22", created_at: "2026-09-26T10:00:00Z", created_by: "u1", no_certificate_at: null, organization_id: "org" },
    ],
    service_plan_items: [],
    vehicle_service_points: [],
  };
}

// Лента, которую движок отдавал ДО переделки на волны (27.09) на этих данных:
// ключ, заголовок, подпись, цвет, день в подписи.
const EXPECTED: [string, string, string, string, string | null][] = [
  ["service-v1", "B-1 · Ford Transit", "300 km", "red", null],
  ["complaint-c4", "P-4", "", "red", null],
  ["task-t1", "B-1 · Ford Transit", "Reifen", "red", null],
  ["vdoc-missing-reg", "Zulassung", "1", "red", null],
  ["inspection-v1", "B-1 · Ford Transit", "", "red", null],
  // Marktzugang v2: блок считается в своём модуле (трекеры) и проверен своим
  // тестом; здесь — только что его строки встают на своё место в ленте.
  ["ma-reg-not-submitted", "", "", "red", null],
  ["briefing-gesamtunterweisung-overdue", "", "1", "red", null],
  ["briefing-gesamtunterweisung-never", "", "1", "red", null],
  ["briefing-datenschutz-never", "", "2", "red", null],
  ["briefing-gleichbehandlung-never", "", "2", "red", null],
  ["briefing-ausweispflicht-never", "", "2", "red", null],
  ["briefing-fahrer_uvv-never", "", "1", "red", null],
  ["complaint-c1", "TSK100", "", "yellow", null],
  ["vdoc-d1", "B-1 · Ford Transit", "", "yellow", "2026-10-10"],
  ["vdoc-d3", "B-2 · VW Crafter", "", "yellow", "2026-10-15"],
  ["fine-hearing-f1", "B-3", "", "yellow", "2026-09-30"],
  ["accident-insurer_report-a1", "B-3", "", "yellow", "2026-10-03"],
  ["birthday-e1", "Anna", "", "yellow", "1990-09-30"],
  ["stock-w1", "Öl", "3 / min 5", "yellow", null],
  // Расхода больше, чем прихода: своя строка про закупку, не «ниже минимума».
  // Остаток («-9») уходит числом в detailNumber — формат даёт локаль зрителя (проверено ниже).
  ["stock-negative-w2", "Filter", "", "yellow", null],
  ["warranty-equipment-eq1", "Hebebühne", "", "yellow", "2026-10-05"],
  ["uvv-eq1", "Hebebühne", "", "yellow", null],
  ["card-card1", "7001", "", "yellow", null],
  ["onboarding-open-e1", "Anna", "", "yellow", null],
  // Тема 8 (200): водители без неё — жёлтые до 31.12.2026, не красные. Новичок
  // e1 (с 01.09.2026) — в первом году, до его конца больше 30 дней: спокойно,
  // без строки (DT5); жёлтый — только e2, работавший до выпуска темы.
  ["briefing-fahrer_jahresunterweisung-due-soon", "", "1", "yellow", null],
  ["briefing-fahrer_uvv-due-soon", "", "1", "yellow", null],
  ["sick-note-s1", "", "", "yellow", null],
];

const opsOf = (table: string) => calls.filter((c) => c.table === table);
const hasOp = (c: Call, name: string, ...args: unknown[]) =>
  c.ops.some(([n, a]) => n === name && args.every((x, i) => JSON.stringify(a[i]) === JSON.stringify(x)));

describe("getReminders — движок целиком", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-09-27T10:00:00Z"));
    calls.length = 0;
    rpcCalls.length = 0;
    inspectionSpy.mockClear();
    tables = fixtures();
  });
  afterEach(() => vi.useRealTimers());

  it("лента на наборе данных не меняется", async () => {
    const out = await getReminders("org", "Europe/Berlin", "org");
    expect(out.map((r) => [r.key, r.title, r.detail, r.severity, r.detailDate ?? null])).toEqual(EXPECTED);
    // Поля, которых нет в таблице выше, но на которых держится маршрутизация.
    const sick = out.find((r) => r.key === "sick-note-s1")!;
    expect(sick).toMatchObject({ category: "sick_note", titleParams: { name: "Anna" }, alsoUserIds: ["u1"] });
    expect(out.find((r) => r.key === "stock-negative-w2")).toMatchObject({ detailNumber: -9, detailDigits: 0 });
  });

  it("без пояса и компании дочитывает организацию сам — одним запросом", async () => {
    const out = await getReminders("org-legacy");
    expect(opsOf("organizations")).toHaveLength(1);
    expect(Array.isArray(out)).toBe(true);
  });

  it("Warenschaden: срок поиска и итог прошлого месяца; имя водителя — тем же вызовом, что у рекламаций", async () => {
    tables.warenschaden_claims = [
      // 27.09 — воскресенье; срок «сегодня» — конец 27.09 по Берлину.
      { id: "w1", organization_id: "org", parcel_number: "111", driver_id: "e3", status: "open", search_due_at: "2026-09-27T21:59:59.000Z", received_on: "2026-09-22" },
      { id: "w2", organization_id: "org", parcel_number: "222", driver_id: null, status: "open", search_due_at: "2026-09-20T21:59:59.000Z", received_on: "2026-08-25" },
    ];
    tables.warenschaden_months = [];
    const out = await getReminders("org", "Europe/Berlin", "org");
    const ws = out.filter((r) => r.category === "warenschaden");
    expect(ws.map((r) => [r.key, r.severity, r.detailParams?.driver])).toEqual([
      ["warenschaden-w2", "red", "—"],
      ["warenschaden-w1", "yellow", "Carl"],
      ["warenschaden-month-2026-08", "yellow", undefined],
    ]);
    expect(rpcCalls.filter((c) => c.fn === "complaint_people_names")).toHaveLength(1);
    // В сентябре есть требования и идёт последняя неделя — земля фирмы читается ради
    // праздников, но 27.09 (воскресенье) не последний рабочий день: строки за сентябрь нет.
    expect(opsOf("organizations")).toHaveLength(1);
    tables.warenschaden_months = [{ organization_id: "org", month: "2026-08-01" }];
    const paid = await getReminders("org", "Europe/Berlin", "org");
    expect(paid.some((r) => r.key === "warenschaden-month-2026-08")).toBe(false);
  });

  it("рекламации по сроку GLS: сегодня — жёлтая с TSK, туром и водителем; просроченная — красная; остальные молчат", async () => {
    const out = await getReminders("org", "Europe/Berlin", "org");
    const ids = out.filter((r) => r.category === "complaint").map((r) => r.key).sort();
    expect(ids).toEqual(["complaint-c1", "complaint-c4"]);
    expect(out.find((r) => r.key === "complaint-c1")).toMatchObject({
      title: "TSK100",
      severity: "yellow",
      detailKey: "complaintDueTodayDetail",
      detailParams: { tour: "T-7", driver: "Carl" },
      href: "/complaints/c1",
    });
    expect(out.find((r) => r.key === "complaint-c4")).toMatchObject({
      severity: "red",
      detailKey: "complaintOverdueDetail",
      detailParams: { tour: "—", driver: "Carl" },
    });
  });

  it("пояс и компания из сессии: организацию не перечитывает, пояс доходит до обходов", async () => {
    await getReminders("org", "Europe/Bucharest", "company-1");
    expect(opsOf("organizations")).toHaveLength(0);
    expect(inspectionSpy).toHaveBeenCalledWith("org", "Europe/Bucharest");
    // Регламент — по компании, а не по локации.
    expect(hasOp(opsOf("service_plan_items")[0], "eq", "company_id", "company-1")).toBe(true);
    // Машины — один запрос на весь движок, плюс точечный за госномерами архивных.
    const vehicleCalls = opsOf("vehicles");
    expect(vehicleCalls).toHaveLength(2);
    expect(hasOp(vehicleCalls[1], "in", "id", ["v3"])).toBe(true);
  });

  it("не тащит лишнее: решённые рекламации, чужие движения склада, незасчитанные подписи", async () => {
    await getReminders("org", "Europe/Berlin", "org");
    const complaints = opsOf("complaints")[0];
    expect(hasOp(complaints, "eq", "status", "open")).toBe(true);
    expect(complaints.ops.some(([n, a]) => n === "lte" && a[0] === "due_at")).toBe(true);
    expect(complaints.ops.some(([n]) => n === "range")).toBe(true);
    // Имена водителей — функцией базы (claims не читает employees), только по рекламациям с напоминанием.
    expect(rpcCalls.find((c) => c.fn === "complaint_people_names")?.args).toMatchObject({ p_org: "org", p_ids: ["e3"] });
    // Склад — на фирме (246): по company_id, весь журнал страницами, без списка id позиций.
    expect(hasOp(opsOf("workshop_movements")[0], "eq", "company_id", "org")).toBe(true);
    expect(opsOf("workshop_movements")[0].ops.some(([n]) => n === "range")).toBe(true);
    const participants = opsOf("staff_briefing_participants")[0];
    expect(hasOp(participants, "in", "status", ["signed", "paper"])).toBe(true);
    expect(hasOp(participants, "eq", "staff_briefings.status", "closed")).toBe(true);
    // Профили авторов рекламаций ленте не нужны.
    expect(opsOf("profiles")).toHaveLength(0);
  });

  it("учёт времени: самый ранний день одним чтением; в окне 30 дней — строка про удаление", async () => {
    vi.setSystemTime(new Date("2028-02-10T10:00:00Z"));
    tables.worktime_days = [{ work_date: "2026-02-03", organization_id: "org" }];
    const out = await getReminders("org", "Europe/Berlin", "org");
    const row = out.find((r) => r.key === "worktime-retention-2026-02");
    expect(row).toMatchObject({ category: "worktime", severity: "yellow", titleDate: "2028-03-01" });
    const call = opsOf("worktime_days")[0];
    expect(opsOf("worktime_days")).toHaveLength(1);
    expect(hasOp(call, "eq", "organization_id", "org")).toBe(true);
    expect(hasOp(call, "order", "work_date", { ascending: true })).toBe(true);
    expect(hasOp(call, "limit", 1)).toBe(true);
    const ev = opsOf("worktime_events")[0];
    expect(opsOf("worktime_events")).toHaveLength(1);
    expect(hasOp(ev, "order", "month", { ascending: true })).toBe(true);
    expect(hasOp(ev, "limit", 1)).toBe(true);
  });

  it("учёт времени: самый ранний месяц — по журналу, если он раньше дней (месяц без дней: дата выплаты)", async () => {
    vi.setSystemTime(new Date("2028-01-10T10:00:00Z"));
    tables.worktime_days = [{ work_date: "2026-02-03", organization_id: "org" }];
    tables.worktime_events = [{ month: "2026-01-01", organization_id: "org" }];
    const out = await getReminders("org", "Europe/Berlin", "org");
    expect(out.find((r) => r.category === "worktime")?.key).toBe("worktime-retention-2026-01");
  });

  it("учёт времени: в окне строка адресована и всем активным участникам с правом `worktime`", async () => {
    vi.setSystemTime(new Date("2028-02-10T10:00:00Z"));
    tables.worktime_days = [{ work_date: "2026-02-03", organization_id: "org" }];
    tables.organization_members = [
      { organization_id: "org", user_id: "u-edit", is_active: true, module_access: { worktime: "edit" } },
      { organization_id: "org", user_id: "u-view", is_active: true, module_access: { worktime: "view" } },
      { organization_id: "org", user_id: "u-none", is_active: true, module_access: { worktime: "none" } },
      { organization_id: "org", user_id: "u-off", is_active: false, module_access: { worktime: "edit" } },
      { organization_id: "org", user_id: "u-hr", is_active: true, module_access: { hr: "edit" } },
    ];
    const out = await getReminders("org", "Europe/Berlin", "org");
    expect(out.find((r) => r.category === "worktime")?.alsoUserIds).toEqual(["u-edit", "u-view"]);
  });

  it("учёт времени: свежий учёт — строки нет; зрителю без права (includeWorktime = false) в базу не ходит", async () => {
    tables.worktime_days = [{ work_date: "2026-09-03", organization_id: "org" }];
    const out = await getReminders("org", "Europe/Berlin", "org");
    expect(out.some((r) => r.category === "worktime")).toBe(false);
    // Вне окна участников не читаем: колокольчик не платит лишний запрос.
    expect(opsOf("organization_members")).toHaveLength(0);
    calls.length = 0;
    await getReminders("org", "Europe/Berlin", "org", true, true, true, false);
    expect(opsOf("worktime_days")).toHaveLength(0);
    expect(opsOf("worktime_events")).toHaveLength(0);
  });

  it("остаток отпуска вне окна (сентябрь) не считается и в базу не ходит", async () => {
    await getReminders("org", "Europe/Berlin", "org");
    expect(opsOf("employee_vacation_years")).toHaveLength(0);
    expect(opsOf("leaves")).toHaveLength(0);
  });

  it("в декабре — одна строка про невписанный остаток, по активным с неизвестным переносом", async () => {
    vi.setSystemTime(new Date("2026-12-05T10:00:00Z"));
    tables.employees = [
      // Импорт летом 2026, работает с 2020: перенос в 2027 неизвестен.
      { ...tables.employees[1], created_at: "2026-07-10T08:00:00Z", vacation_days_per_year: 26, vacation_prorated: true },
      // Принят в 2026 — история полная, перенос известен.
      { ...tables.employees[0], created_at: "2026-08-20T08:00:00Z", vacation_days_per_year: 26, vacation_prorated: true },
      // Уходит 31.12 — переносить в 2027 нечего.
      {
        ...tables.employees[1], id: "e4", full_name: "Dora", created_at: "2026-07-10T08:00:00Z",
        vacation_days_per_year: 26, vacation_prorated: true, employed_until: "2026-12-31",
      },
    ];
    tables.organizations = [{ id: "org", timezone: "Europe/Berlin", parent_id: null, vacation_week: "mon_fri", federal_state: "BE" }];
    tables.leaves = [];
    tables.employee_vacation_years = [];
    const out = await getReminders("org", "Europe/Berlin", "org");
    const row = out.find((r) => r.key === "vacation-balance-missing");
    expect(row).toMatchObject({
      category: "vacation",
      titleParams: { count: 1 },
      detailKey: "remVacationBalanceMissingDetail",
      detailParams: { hint: { key: "remVacationBalanceMissingHintDec", params: { year: "2027" } } },
    });
    // Строку года с вписанным остатком напоминание больше не считает.
    tables.employee_vacation_years = [
      { employee_id: "e2", year: 2026, entitlement_days: null, adjustment: 0, balance_days: 10, balance_as_of: "2026-07-10", carryover_override: null, organization_id: "org" },
    ];
    const after = await getReminders("org", "Europe/Berlin", "org");
    expect(after.some((r) => r.key === "birthday-e1" || r.category === "service")).toBe(true);
    expect(after.find((r) => r.key === "vacation-balance-missing")).toBeUndefined();
  });

  it("в декабре у зрителя, которому строка не дойдёт, гроссбух отпуска не читается", async () => {
    vi.setSystemTime(new Date("2026-12-05T10:00:00Z"));
    tables.employees = [
      { ...tables.employees[1], created_at: "2026-07-10T08:00:00Z", vacation_days_per_year: 26, vacation_prorated: true },
    ];
    tables.leaves = [];
    tables.employee_vacation_years = [];
    // Водитель: getReminders(..., includeVacation = false) из routedReminders.
    const out = await getReminders("org", "Europe/Berlin", "org", false);
    expect(opsOf("leaves")).toHaveLength(0);
    expect(opsOf("employee_vacation_years")).toHaveLength(0);
    expect(opsOf("organizations")).toHaveLength(0);
    expect(out.find((r) => r.key === "vacation-balance-missing")).toBeUndefined();
  });

  it("в декабре строка называет человека и ведёт в его карточку", async () => {
    vi.setSystemTime(new Date("2026-12-05T10:00:00Z"));
    tables.employees = [
      { ...tables.employees[1], created_at: "2026-07-10T08:00:00Z", vacation_days_per_year: 26, vacation_prorated: true },
    ];
    tables.organizations = [{ id: "org", timezone: "Europe/Berlin", parent_id: null, vacation_week: "mon_fri", federal_state: "BE" }];
    tables.leaves = [];
    tables.employee_vacation_years = [];
    const out = await getReminders("org", "Europe/Berlin", "org");
    const row = out.find((r) => r.key === "vacation-balance-missing")!;
    expect(row.href).toBe(`/employees/${tables.employees[0].id}`);
    expect(row.detailParams?.names).toBe(tables.employees[0].full_name);
  });

  it("продлённый документ: старая строка того же типа не тревожит, `other` — каждая сама", async () => {
    tables.vehicle_documents = [
      ...tables.vehicle_documents,
      // HU продлён новой строкой: старая (d1, 10.10) вытеснена.
      { id: "d4", vehicle_id: "v1", doc_type: "tuv_hu", expires_on: "2028-10-10", organization_id: "org" },
      // Просроченная страховка, продлённая на год вперёд.
      { id: "d5", vehicle_id: "v2", doc_type: "insurance", expires_on: "2026-09-01", organization_id: "org" },
      { id: "d6", vehicle_id: "v2", doc_type: "insurance", expires_on: "2027-09-01", organization_id: "org" },
      // Две разные бумаги «прочее»: старая истекает — напоминание остаётся.
      { id: "d7", vehicle_id: "v2", doc_type: "other", expires_on: "2026-10-01", organization_id: "org" },
      { id: "d8", vehicle_id: "v2", doc_type: "other", expires_on: "2029-01-01", organization_id: "org" },
    ];
    const out = await getReminders("org", "Europe/Berlin", "org");
    const vdocs = out.filter((r) => r.key.startsWith("vdoc-")).map((r) => r.key);
    expect(vdocs.sort()).toEqual(["vdoc-d3", "vdoc-d7", "vdoc-missing-reg"]);
  });

  it("журнал склада не читается вовсе, когда на складе нет позиций", async () => {
    tables.workshop_items = [];
    await getReminders("org", "Europe/Berlin", "org");
    expect(opsOf("workshop_movements")).toHaveLength(0);
  });

  describe("мастерская после 246–248", () => {
    const planFixture = () => {
      tables.service_plan_items = [
        {
          id: "pi1", title: "Ölwechsel", make_key: planKey("Ford"), model_key: planKey("Transit"),
          year_from: null, year_to: null, interval_km: 10_000, interval_months: null,
          archived_at: null, company_id: "org",
        },
      ];
      tables.vehicle_service_points = [
        { vehicle_id: "v1", item_id: "pi1", last_done_odometer: 92_000, last_done_on: null, skipped_at: null, company_id: "org" },
      ];
    };
    const serviceKeys = (out: { key: string; category: string }[]) =>
      out.filter((r) => r.category === "service").map((r) => r.key);
    const setStatus = (status: string) => {
      tables.vehicles = tables.vehicles.map((v) => (v.id === "v1" ? { ...v, status } : v));
    };

    it("машина «Сломана» или «В ремонте» гасит и пункт регламента, и «скоро ТО»; на базе они возвращаются", async () => {
      planFixture();
      setStatus("out_of_service");
      expect(serviceKeys(await getReminders("org", "Europe/Berlin", "org"))).toEqual([]);
      setStatus("in_maintenance");
      expect(serviceKeys(await getReminders("org", "Europe/Berlin", "org"))).toEqual([]);
      setStatus("at_base");
      expect(serviceKeys(await getReminders("org", "Europe/Berlin", "org"))).toEqual(["service-v1", "plan-v1:pi1"]);
    });

    it("гашение не зависит от права на ремонты: таблица repairs зрителю пуста, статус машины гасит", async () => {
      planFixture();
      tables.repairs = []; // RLS: ответственный за парк без «Мастерской» ничего не видит
      setStatus("out_of_service");
      expect(serviceKeys(await getReminders("org", "Europe/Berlin", "org"))).toEqual([]);
      // Таблицу ремонтов ради гашения не читаем вовсе (кроме гарантий работ).
      expect(opsOf("repairs").every((c) => hasOp(c, "eq", "status", "done"))).toBe(true);
    });

    it("гарантия работ — только у завершённых ремонтов, ссылка на карточку ремонта", async () => {
      tables.repairs = [
        { id: "r1", vehicle_id: "v1", organization_id: "org", status: "done", work_warranty_until: "2026-10-10" },
        { id: "r2", vehicle_id: "v1", organization_id: "org", status: "cancelled", work_warranty_until: "2026-10-10" },
        { id: "r3", vehicle_id: "v1", organization_id: "org", status: "in_progress", work_warranty_until: "2026-10-10" },
      ];
      const out = await getReminders("org", "Europe/Berlin", "org");
      const w = out.filter((r) => r.category === "warranty" && r.key.startsWith("warranty-repair"));
      expect(w.map((r) => [r.key, r.href])).toEqual([["warranty-repair-r1", "/workshop/repairs/r1"]]);
    });

    it("гарантия работ — по фирме: ремонт машины депо виден и под головной организацией, и под самим депо", async () => {
      tables.repairs = [
        { id: "rh", vehicle_id: "v1", organization_id: "org", company_id: "org", status: "done", work_warranty_until: "2026-10-10" },
        { id: "rd", vehicle_id: "vd", organization_id: "depot", company_id: "org", status: "done", work_warranty_until: "2026-10-12" },
        // Чужая фирма не попадает ни под какой локацией.
        { id: "rx", vehicle_id: "vx", organization_id: "other", company_id: "other", status: "done", work_warranty_until: "2026-10-12" },
      ];
      const keys = (o: { key: string }[]) => o.filter((r) => r.key.startsWith("warranty-repair")).map((r) => r.key);
      const head = await getReminders("org", "Europe/Berlin", "org");
      expect(keys(head)).toEqual(["warranty-repair-rh", "warranty-repair-rd"]);
      // Чтение — по компании, как у склада и UVV, а не по активной локации.
      const read = opsOf("repairs").at(-1)!;
      expect(hasOp(read, "eq", "company_id", "org")).toBe(true);
      expect(read.ops.some(([n, a]) => n === "eq" && a[0] === "organization_id")).toBe(false);
      expect(hasOp(read, "eq", "status", "done")).toBe(true);
      const depot = await getReminders("depot", "Europe/Berlin", "org");
      expect(keys(depot)).toEqual(keys(head));
    });

    it("отрицательный остаток — своя строка с ссылкой на позицию, вместо «ниже минимума»", async () => {
      tables.workshop_items = [{ id: "w9", name: "Bremsbelag", unit: "pc", min_quantity: 5, archived_at: null, company_id: "org" }];
      tables.workshop_movements = [{ id: "m9", item_id: "w9", kind: "out", quantity: 2, company_id: "org" }];
      const out = await getReminders("org", "Europe/Berlin", "org");
      const stock = out.filter((r) => r.category === "stock");
      expect(stock).toHaveLength(1);
      expect(stock[0]).toMatchObject({
        key: "stock-negative-w9", severity: "yellow", href: "/workshop/stock/w9",
        detailKey: "wsStockNegative", detail: "", detailNumber: -2, detailDigits: 0,
      });
    });

    it("гарантия работ: машина приходит из PostgREST ОБЪЕКТОМ (связь «многие к одному») — госномер в заголовке", async () => {
      // Настоящая форма ответа на `vehicle:vehicles(...)` у repairs.vehicle_id → vehicles:
      // один объект, не массив. Типы supabase-js без схемы обещают массив — рантайм иной.
      tables.repairs = [
        {
          id: "r1", vehicle_id: "v1", organization_id: "org", status: "done", work_warranty_until: "2026-10-10",
          vehicle: { plate_number: "B-KEP 1001", make: "Ford", model: "Transit" },
        },
        // Массив (так было бы у связи «один ко многим») читается так же — заголовок не пустеет.
        {
          id: "r2", vehicle_id: "v2", organization_id: "org", status: "done", work_warranty_until: "2026-10-11",
          vehicle: [{ plate_number: "B-KEP 1002", make: "VW", model: "Crafter" }],
        },
        // Машину зритель не видит (RLS) — общий заголовок из словаря, а не пустая строка.
        { id: "r3", vehicle_id: "v3", organization_id: "org", status: "done", work_warranty_until: "2026-10-12", vehicle: null },
      ];
      const out = await getReminders("org", "Europe/Berlin", "org");
      const w = out.filter((r) => r.key.startsWith("warranty-repair"));
      expect(w.map((r) => [r.key, r.title, r.titleKey])).toEqual([
        ["warranty-repair-r1", "B-KEP 1001 · Ford Transit", undefined],
        ["warranty-repair-r2", "B-KEP 1002 · VW Crafter", undefined],
        ["warranty-repair-r3", "", "wsWarrantyWorks"],
      ]);
    });

    it("дробные количества: 0,3 − 0,1 − 0,2 — это ноль, строки нет; минус полулитра — числом, формат даёт локаль зрителя", async () => {
      tables.workshop_items = [
        { id: "f1", name: "AdBlue", unit: "liter", min_quantity: 0, archived_at: null, company_id: "org" },
        { id: "f2", name: "Öl", unit: "liter", min_quantity: 0, archived_at: null, company_id: "org" },
      ];
      tables.workshop_movements = [
        { id: "a1", item_id: "f1", kind: "in", quantity: 0.3, company_id: "org" },
        { id: "a2", item_id: "f1", kind: "out", quantity: 0.1, company_id: "org" },
        { id: "a3", item_id: "f1", kind: "out", quantity: 0.2, company_id: "org" },
        { id: "b1", item_id: "f2", kind: "out", quantity: 0.5, company_id: "org" },
      ];
      const stock = (await getReminders("org", "Europe/Berlin", "org")).filter((r) => r.category === "stock");
      // Число уходит частью, а не строкой с точкой: «-0,5» по-русски и по-немецки, «-0.5» по-английски.
      expect(stock.map((r) => [r.key, r.detail, r.detailNumber, r.detailDigits])).toEqual([
        ["stock-negative-f2", "", -0.5, 1],
      ]);
      expect(reminderDetail(stock[0], "de")).toBe("Bestand stimmt nicht – bitte Einkauf erfassen · -0,5");
      expect(reminderDetail(stock[0], "ru")).toMatch(/ · -0,5$/);
      expect(reminderDetail(stock[0], "en")).toMatch(/ · -0\.5$/);
    });

    it("склад и оборудование фирмы — одна строка на позицию под любой локацией", async () => {
      const head = await getReminders("org", "Europe/Berlin", "org");
      const depot = await getReminders("depot", "Europe/Berlin", "org");
      const pick = (o: { key: string; category: string }[]) =>
        o.filter((r) => ["stock", "uvv", "warranty"].includes(r.category)).map((r) => r.key);
      expect(pick(depot)).toEqual(pick(head));
      expect(new Set(pick(depot)).size).toBe(pick(depot).length);
      expect(pick(depot)).toEqual(expect.arrayContaining(["stock-w1", "uvv-eq1", "warranty-equipment-eq1"]));
      // Чтение — по компании, не по организации локации.
      for (const t of ["workshop_items", "workshop_movements", "workshop_equipment", "workshop_equipment_checks"]) {
        expect(hasOp(opsOf(t).at(-1)!, "eq", "company_id", "org")).toBe(true);
        expect(opsOf(t).at(-1)!.ops.some(([n, a]) => n === "eq" && a[0] === "organization_id")).toBe(false);
      }
    });
  });

  describe("«Инвентарь»", () => {
    // Инвентарь общий на фирму (240): движок зовут по депо («depot»), а вещи, места и
    // пересчёты лежат на голове фирмы («head»).
    const stock = (id: string, name: string, quantity: number, min: number | null, extra: Row = {}) => ({
      id, name, quantity, min_quantity: min, kind: "stock", status: "active", organization_id: "head", place_id: "room-lager", ...extra,
    });
    const places = () => [
      { id: "loc-head", kind: "location", name: null, note: null, archived_at: null, location_org_id: "head", parent_place_id: null, organization_id: "head" },
      { id: "room-lager", kind: "room", name: "Lager", note: null, archived_at: null, location_org_id: "head", parent_place_id: "loc-head", organization_id: "head" },
      { id: "garage", kind: "shared", name: "Garage", note: null, archived_at: null, location_org_id: null, parent_place_id: null, organization_id: "head" },
    ];
    beforeEach(() => {
      rpcCalls.length = 0;
      locationCalls.length = 0;
      leaderAnswer = true;
      tables.organizations = [
        { id: "depot", timezone: "Europe/Berlin", parent_id: "head" },
        { id: "head", timezone: "Europe/Berlin", parent_id: null },
      ];
      tables.inventory_places = places();
    });

    it("вещи ниже минимума — одна строка фирмы, перечень по местам; на минимуме и без минимума не в счёт", async () => {
      tables.inventory_items = [
        stock("i1", "Papier A4", 2, 10),
        stock("i2", "Handschuhe", 10, 10),
        stock("i3", "Müllsäcke", 0, 5, { place_id: "garage" }),
        stock("i4", "Kaffee", 1, null),
      ];
      const out = await getReminders("depot", "Europe/Berlin", "head");
      const rows = out.filter((r) => r.category === "inventory");
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        key: "inventory-min",
        titleKey: "remInvBelowMinTitleShort",
        detailKey: "remInvBelowMinDetail",
        detailParams: { items: "Garage: Müllsäcke; Zentrale · Lager: Papier A4" },
      });
      // Вещи и места — по фирме, а не по депо, из которого спросили.
      expect(hasOp(opsOf("inventory_items")[0], "eq", "organization_id", "head")).toBe(true);
      expect(hasOp(opsOf("inventory_places")[0], "eq", "organization_id", "head")).toBe(true);
      expect(locationCalls).toEqual(["head"]);
    });

    it("пересчёт открыт 8 дней — строка руководителю; вещь в нём слепому счёту скрыта, не слепому — с блокировкой", async () => {
      tables.inventory_counts = [
        { id: "c1", title: "Jahresinventur", started_at: "2026-09-19T08:00:00Z", status: "counting", blind_stock: false, organization_id: "head" },
      ];
      tables.inventory_items = [stock("i1", "Papier A4", 2, 10)];
      tables.inventory_count_lines = [{ id: "l1", count_id: "c1", item_id: "i1", withdrawn_at: null, organization_id: "head" }];
      let rows = (await getReminders("depot", "Europe/Berlin", "head")).filter((r) => r.category === "inventory");
      expect(rows.map((r) => r.key).sort()).toEqual(["inventory-min", "inventory-open-c1"]);
      expect(rows.find((r) => r.key === "inventory-min")!.detailKey).toBe("remInvBelowMinLocked");
      expect(rpcCalls).toEqual([{ fn: "inventory_count_leader", args: { p_count: "c1" } }]);

      // Слепой счёт: остаток скрыт в реестре — и в ленте про минимум молчим.
      tables.inventory_counts = [{ ...tables.inventory_counts[0], blind_stock: true }];
      rows = (await getReminders("depot", "Europe/Berlin", "head")).filter((r) => r.category === "inventory");
      expect(rows.map((r) => r.key)).toEqual(["inventory-open-c1"]);
    });

    it("не руководитель пересчёта строки «открыт дольше недели» не получает", async () => {
      leaderAnswer = false;
      tables.inventory_counts = [
        { id: "c1", title: "Jahresinventur", started_at: "2026-09-19T08:00:00Z", status: "counting", blind_stock: false, organization_id: "head" },
      ];
      const rows = (await getReminders("depot", "Europe/Berlin", "head")).filter((r) => r.category === "inventory");
      expect(rows).toEqual([]);
    });

    it("свежий пересчёт — руководителя у базы не спрашивает", async () => {
      tables.inventory_counts = [
        { id: "c1", title: "Jahresinventur", started_at: "2026-09-25T08:00:00Z", status: "counting", blind_stock: false, organization_id: "head" },
      ];
      await getReminders("depot", "Europe/Berlin", "head");
      expect(rpcCalls).toEqual([]);
    });

    it("подписка только для чтения доходит до строк", async () => {
      tables.inventory_items = [stock("i1", "Papier A4", 2, 10)];
      const out = await getReminders("depot", "Europe/Berlin", "head", true, false);
      const row = out.find((r) => r.category === "inventory")!;
      expect(row).toMatchObject({ detailKey: "remInvBelowMinPaid", actionRequired: false });
    });

    it("зритель без права на «Инвентарь»: его чтения не делаются вовсе", async () => {
      tables.inventory_items = [stock("i1", "Papier A4", 2, 10)];
      const out = await getReminders("depot", "Europe/Berlin", "head", true, true, false);
      expect(opsOf("inventory_counts")).toHaveLength(0);
      expect(opsOf("inventory_items")).toHaveLength(0);
      expect(out.some((r) => r.category === "inventory")).toBe(false);
    });

    it("нет вещей и пересчётов — места и локации фирмы не читает", async () => {
      await getReminders("depot", "Europe/Berlin", "head");
      expect(opsOf("inventory_places")).toHaveLength(0);
      expect(locationCalls).toEqual([]);
      expect(opsOf("inventory_count_lines")).toHaveLength(0);
    });
  });
});
