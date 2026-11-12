// Действия плана курьеров FLEX (245) — слой между экраном и базой.
//
// Что держим тестом, потому что типы и сборка этого не видят:
//   • гард: без права «изменять» модуля scheduling ни одно действие не доходит до записи;
//   • подпись считает сервер: номер тура и имя локации из запроса не берутся;
//   • место «из фирмы» — только из её локаций, своё название — 1–60 знаков;
//   • отпуск из формы: отказ `leaveOverlap` раньше любых изменений, подряд идущие
//     дни — одна запись; назначение дня отпуск не снимает, «Отменить» возвращает заметки;
//   • сохранение одной заметки назначения не снимает: в дне с назначением меняется только
//     заметка, остальное уходит в базу как стояло;
//   • помощник на туре не меняет, кто вёл тур: прямого пересчёта аудита топлива нет;
//     отметки и отпуск лишь планируют пересчёт пробега к норме ПОСЛЕ ответа (KS1).
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionContext } from "@/types/database";

const ORG = "11111111-1111-4111-8111-111111111111";
const DEPOT = "22222222-2222-4222-8222-222222222222";
const FOREIGN_ORG = "99999999-9999-4999-8999-999999999999";
const EMP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_EMP = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const FOREIGN_EMP = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const TOUR = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const ARCHIVED_TOUR = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const FOREIGN_TOUR = "ffffffff-ffff-4fff-8fff-ffffffffffff";

// «Сегодня» — среда 14.10.2026 по Берлину.
const NOW = new Date("2026-10-14T10:00:00Z");
const YESTERDAY = "2026-10-13";
const TODAY = "2026-10-14";
const MON = "2026-10-19";
const TUE = "2026-10-20";
const WED = "2026-10-21";
const THU = "2026-10-22";
const FRI = "2026-10-23";

type Row = Record<string, unknown>;
const state: { employees: Row[]; tours: Row[]; leaves: Row[]; courier_day_entries: Row[] } = {
  employees: [],
  tours: [],
  leaves: [],
  courier_day_entries: [],
};
/** Всё, что меняет базу, по порядку: «leaves:insert», «rpc:set_courier_days» … */
const writes: string[] = [];
const rpcCalls: Row[] = [];
const revalidated: string[] = [];
/** Политика отказала в удалении: ноль строк без ошибки. */
let denyDelete = false;
let rpcError: { code: string; message: string } | null = null;
/** Отказ базы не у каждого вызова: функция решает по очереди вызовов. */
let rpcErrorFor: (() => { code: string; message: string } | null) | null = null;
/** Журнал не принял событие «отпуск удалён». */
let auditDeleteFails = false;
let seq = 0;

function fakeDb() {
  return {
    from(table: keyof typeof state) {
      const filters: ((r: Row) => boolean)[] = [];
      let op: "select" | "insert" | "delete" = "select";
      let payload: Row | null = null;
      let one = false;
      const run = () => {
        if (op === "insert") {
          writes.push(`${table}:insert`);
          const row = { id: `${table}-${++seq}`, ...payload };
          state[table].push(row);
          return { data: one ? row : [row], error: null };
        }
        if (op === "delete") {
          writes.push(`${table}:delete`);
          if (denyDelete) return { data: [], error: null };
          const gone = state[table].filter((r) => filters.every((f) => f(r)));
          state[table] = state[table].filter((r) => !gone.includes(r));
          return { data: gone.map((r) => ({ id: r.id })), error: null };
        }
        const rows = state[table].filter((r) => filters.every((f) => f(r)));
        return { data: one ? (rows[0] ?? null) : rows, error: null };
      };
      const b = {
        select: () => b,
        insert: (row: Row) => { op = "insert"; payload = row; return b; },
        delete: () => { op = "delete"; return b; },
        eq: (col: string, v: unknown) => { filters.push((r) => r[col] === v); return b; },
        in: (col: string, vs: unknown[]) => { filters.push((r) => vs.includes(r[col])); return b; },
        is: (col: string, v: unknown) => { filters.push((r) => (r[col] ?? null) === v); return b; },
        lte: (col: string, v: string) => { filters.push((r) => String(r[col]) <= v); return b; },
        gte: (col: string, v: string) => { filters.push((r) => String(r[col]) >= v); return b; },
        order: () => b,
        limit: () => b,
        single: () => { one = true; return b; },
        maybeSingle: () => { one = true; return b; },
        then: (resolve: (r: { data: unknown; error: null }) => unknown) => resolve(run()),
      };
      return b;
    },
    /** set_courier_days (245): снять живые строки дней и, если задан вид, поставить новые. */
    async rpc(name: string, args: Row) {
      writes.push(`rpc:${name}`);
      rpcCalls.push({ name, ...args });
      const failure = rpcError ?? rpcErrorFor?.() ?? null;
      if (failure) return { data: null, error: failure };
      const dates = args.p_dates as string[];
      state.courier_day_entries = state.courier_day_entries.filter(
        (e) => !(e.organization_id === args.p_org && e.employee_id === args.p_employee && dates.includes(e.plan_date as string)),
      );
      if (args.p_kind === null) return { data: 0, error: null };
      for (const plan_date of dates) {
        state.courier_day_entries.push({
          id: `cde-${++seq}`,
          organization_id: args.p_org,
          employee_id: args.p_employee,
          plan_date,
          kind: args.p_kind,
          tour_id: args.p_tour,
          place_org_id: args.p_place_org,
          label: args.p_label,
          note: args.p_note,
          removed_at: null,
        });
      }
      return { data: dates.length, error: null };
    },
  };
}

vi.mock("next/cache", () => ({ revalidatePath: (p: string) => void revalidated.push(p) }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeDb() }));
// Служебного ключа у действий плана нет: локации фирмы читает firmLocations (ниже).
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    throw new Error("действия плана курьеров пишут клиентом пользователя");
  },
}));

let session: SessionContext | null;
vi.mock("@/lib/auth/session", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth/session")>()),
  getSessionContext: async () => session,
}));

/** Локации фирмы, кроме активной; головная без названия локации — с пустым именем. */
let locations: { id: string; name: string }[] = [];
/** Список локаций не прочитался: нет служебного ключа или запрос упал. */
let locationsFail = false;
vi.mock("@/lib/tourenplanung/courier-load", () => ({
  firmLocations: async () => {
    if (locationsFail) throw new Error("firm locations: boom");
    return locations;
  },
}));

const recordAuditEvent = vi.fn<(e: { action: string; payload: Row }) => Promise<void>>(async (e) => {
  if (auditDeleteFails && e.action === "deleted") throw new Error("audit_log insert failed: boom");
});
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: (e: { action: string; payload: Row }) => recordAuditEvent(e) }));

// Настоящий хелпер под шпионом: и число вызовов, и его проверка пересечения.
vi.mock("@/lib/scheduling/leave-create-server", async (orig) => {
  const real = await orig<typeof import("@/lib/scheduling/leave-create-server")>();
  return { ...real, createLeaveRow: vi.fn(real.createLeaveRow) };
});

// Пересчёт пробега к норме — после ответа; здесь важно лишь, что и с какими днями он запланирован.
const kmTrigger = vi.hoisted(() => ({ recomputeKmPlanLater: vi.fn() }));
vi.mock("@/lib/fuel-audit/km-plan-trigger-server", () => kmTrigger);

const { createLeaveRow } = await import("@/lib/scheduling/leave-create-server");
const { setCourierDays, removeCourierDays, setCourierLeave, undoCourierLeave } = await import("./courier-plan");

function dispatcher(access: Record<string, string> = { scheduling: "edit" }): SessionContext {
  return {
    userId: "u1",
    organization: { id: ORG, name: "Kep GmbH", parent_id: null, location_name: "Köln", timezone: "Europe/Berlin" },
    company: { id: ORG, name: "Kep GmbH" },
    depots: [],
    membership: { is_owner: false, module_access: access },
    isPlatformAdmin: false,
    observerMode: false,
    supportMode: false,
    billing: null,
    scope: { all: false, eligible: false },
  } as unknown as SessionContext;
}

const digest = async (run: Promise<unknown>) => run.then(() => "ok", (e: { digest?: string }) => e.digest ?? `throw:${String(e)}`);
const lastRpc = () => rpcCalls[rpcCalls.length - 1];
const entry = (plan_date: string, over: Row = {}): Row => ({
  id: `cde-${++seq}`,
  organization_id: ORG,
  employee_id: EMP,
  plan_date,
  kind: "own_depot",
  tour_id: null,
  place_org_id: ORG,
  label: "Köln",
  note: "",
  removed_at: null,
  ...over,
});
const live = () =>
  state.courier_day_entries
    .map(({ plan_date, kind, label, note }) => ({ plan_date, kind, label, note }))
    .sort((a, b) => String(a.plan_date).localeCompare(String(b.plan_date)));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  session = dispatcher();
  locations = [{ id: DEPOT, name: "Düsseldorf" }];
  state.employees = [
    { id: EMP, organization_id: ORG, employed_since: "2025-01-01", internship_started_on: null, employed_until: null, archived_at: null },
    { id: OTHER_EMP, organization_id: ORG, employed_since: "2025-01-01", internship_started_on: null, employed_until: null, archived_at: null },
    { id: FOREIGN_EMP, organization_id: FOREIGN_ORG, employed_since: null, internship_started_on: null, employed_until: null, archived_at: null },
  ];
  state.tours = [
    { id: TOUR, organization_id: ORG, tour_number: "6405", is_active: true },
    { id: ARCHIVED_TOUR, organization_id: ORG, tour_number: "6499", is_active: false },
    { id: FOREIGN_TOUR, organization_id: FOREIGN_ORG, tour_number: "0001", is_active: true },
  ];
  state.leaves = [];
  state.courier_day_entries = [];
  writes.length = 0;
  rpcCalls.length = 0;
  revalidated.length = 0;
  denyDelete = false;
  rpcError = null;
  rpcErrorFor = null;
  auditDeleteFails = false;
  locationsFail = false;
  recordAuditEvent.mockClear();
  vi.mocked(createLeaveRow).mockClear();
  kmTrigger.recomputeKmPlanLater.mockClear();
});

describe("гард", () => {
  it("без права scheduling: edit — отказ, ни одного запроса записи", async () => {
    const all = () => [
      setCourierDays({ employeeId: EMP, dates: [MON], kind: "frei" }),
      removeCourierDays({ employeeId: EMP, dates: [MON] }),
      setCourierLeave({ employeeId: EMP, dates: [MON], leaveType: "vacation" }),
      undoCourierLeave({ employeeId: EMP, leaveIds: ["l-1"], restore: [] }),
    ];
    // Чтение раздела и чужое право «изменять» записи не открывают.
    const withoutEdit: Record<string, string>[] = [{ scheduling: "view" }, { hr: "edit", fleet: "edit" }];
    for (const access of withoutEdit) {
      session = dispatcher(access);
      for (const run of all()) expect(await digest(run)).toBe("Forbidden");
    }
    session = null;
    for (const run of all()) expect(await digest(run)).toBe("Unauthorized");
    expect(writes).toEqual([]);
    expect(revalidated).toEqual([]);
  });

  it.each([
    ["setCourierDays", () => setCourierDays({ employeeId: EMP, dates: [MON], kind: "frei" })],
    ["removeCourierDays", () => removeCourierDays({ employeeId: EMP, dates: [MON] })],
    ["setCourierLeave", () => setCourierLeave({ employeeId: EMP, dates: [MON], leaveType: "vacation" })],
    ["undoCourierLeave", () => undoCourierLeave({ employeeId: EMP, leaveIds: ["l-mine"], restore: [] })],
  ])("аккаунт платформы: %s отказывает и в сеансе поддержки, записи нет", async (_name, run) => {
    // Всё, чем действие могло бы поживиться: запись дня с заметкой и свой отпуск.
    state.courier_day_entries = [entry(MON, { note: "krank bis Fr" })];
    state.leaves = [{ id: "l-mine", organization_id: ORG, employee_id: EMP, leave_type: "vacation", starts_on: MON, ends_on: MON, created_by: "u1" }];
    const provider = (over: Row) => ({ ...dispatcher(), isPlatformAdmin: true, ...over }) as unknown as SessionContext;
    const sessions = [
      // Сеанс поддержки в чужой фирме: право записи есть, членства нет.
      provider({ membership: null, observerMode: true, supportMode: true }),
      // Провайдер — член этой же фирмы с правом планировки.
      provider({ observerMode: false, supportMode: false }),
    ];
    for (const s of sessions) {
      session = s;
      expect(await digest(run())).toBe("cdProviderReadOnly");
    }
    expect(writes).toEqual([]);
    expect(revalidated).toEqual([]);
    expect(live()).toEqual([{ plan_date: MON, kind: "own_depot", label: "Köln", note: "krank bis Fr" }]);
    expect(state.leaves).toHaveLength(1);
  });

  it("общий вид «Все локации» — выбери локацию, записи нет", async () => {
    session = { ...dispatcher(), scope: { all: true, eligible: true, orgIds: [ORG], access: {} } } as unknown as SessionContext;
    expect(await digest(setCourierDays({ employeeId: EMP, dates: [MON], kind: "frei" }))).toBe("allLocPickToEdit");
    expect(writes).toEqual([]);
  });

  it("сотрудник другой фирмы или без id — отказ до записи", async () => {
    expect(await digest(setCourierDays({ employeeId: FOREIGN_EMP, dates: [MON], kind: "frei" }))).toBe("employee_not_found");
    expect(await digest(removeCourierDays({ employeeId: FOREIGN_EMP, dates: [MON] }))).toBe("employee_not_found");
    expect(await digest(setCourierLeave({ employeeId: FOREIGN_EMP, dates: [MON], leaveType: "vacation" }))).toBe("employee_not_found");
    expect(await digest(undoCourierLeave({ employeeId: FOREIGN_EMP, leaveIds: ["l-1"], restore: [] }))).toBe("employee_not_found");
    // Пустой id assertOwned пропускает как «необязательную ссылку» — здесь он обязателен.
    expect(await digest(setCourierDays({ employeeId: "", dates: [MON], kind: "frei" }))).toBe("employee_not_found");
    expect(writes).toEqual([]);
  });
});

describe("setCourierDays", () => {
  it("tour_help: label берётся из тура, а не из запроса", async () => {
    await setCourierDays({
      employeeId: EMP,
      dates: [MON],
      kind: "tour_help",
      tourId: TOUR,
      placeOrgId: FOREIGN_ORG,
      placeLabel: "подделка",
      ...({ label: "подделка" } as object),
    });
    expect(lastRpc()).toMatchObject({
      name: "set_courier_days",
      p_org: ORG,
      p_employee: EMP,
      p_dates: [MON],
      p_kind: "tour_help",
      p_tour: TOUR,
      p_place_org: null,
      p_label: "6405",
      p_note: "",
    });
    expect(revalidated).toEqual(["/tourenplanung"]);
  });

  it("tour_help: чужой, архивный или не названный тур — отказ, записи нет", async () => {
    const base = { employeeId: EMP, dates: [MON], kind: "tour_help" as const };
    expect(await digest(setCourierDays({ ...base, tourId: FOREIGN_TOUR }))).toBe("tour_not_found");
    // Причина — словами формы курьера («выбери другой»), а не экрана туров («не заводи новый»).
    expect(await digest(setCourierDays({ ...base, tourId: ARCHIVED_TOUR }))).toBe("cdTourArchived:6499");
    expect(await digest(setCourierDays({ ...base, tourId: null }))).toBe("error");
    expect(writes).toEqual([]);
  });

  it("own_depot: место — своя локация, подпись — её имя; без имени — название компании", async () => {
    await setCourierDays({ employeeId: EMP, dates: [MON], kind: "own_depot", placeOrgId: DEPOT, placeLabel: "подделка" });
    expect(lastRpc()).toMatchObject({ p_kind: "own_depot", p_tour: null, p_place_org: ORG, p_label: "Köln" });

    session = dispatcher();
    (session.organization as unknown as Row).location_name = null;
    await setCourierDays({ employeeId: EMP, dates: [MON], kind: "own_depot" });
    expect(lastRpc()).toMatchObject({ p_place_org: ORG, p_label: "Kep GmbH" });

    // Депо: подпись — его имя, длинное режется до 60 знаков (ограничение колонки).
    session = dispatcher();
    Object.assign(session.organization as unknown as Row, { id: ORG, parent_id: "head", name: "D".repeat(80) });
    await setCourierDays({ employeeId: EMP, dates: [MON], kind: "own_depot" });
    expect(lastRpc().p_label).toBe("D".repeat(60));
  });

  it("other_place: локация фирмы — подпись из списка локаций, а не из запроса", async () => {
    await setCourierDays({ employeeId: EMP, dates: [MON], kind: "other_place", placeOrgId: DEPOT, placeLabel: "подделка" });
    expect(lastRpc()).toMatchObject({ p_kind: "other_place", p_tour: null, p_place_org: DEPOT, p_label: "Düsseldorf" });

    // Головная без названия локации приходит с пустым именем — подпись берём у компании.
    locations = [{ id: DEPOT, name: "" }];
    await setCourierDays({ employeeId: EMP, dates: [MON], kind: "other_place", placeOrgId: DEPOT });
    expect(lastRpc().p_label).toBe("Kep GmbH");
  });

  it("other_place: список локаций не прочитался — отказ с причиной, а не голая ошибка", async () => {
    locationsFail = true;
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await digest(setCourierDays({ employeeId: EMP, dates: [MON], kind: "other_place", placeOrgId: DEPOT }));
    spy.mockRestore();
    expect(res).toBe("errSaveFailed");
    expect(writes).toEqual([]);
  });

  it("other_place: placeOrgId не из фирмы — отказ", async () => {
    const base = { employeeId: EMP, dates: [MON], kind: "other_place" as const };
    expect(await digest(setCourierDays({ ...base, placeOrgId: FOREIGN_ORG, placeLabel: "Berlin" }))).toBe("errRecordGone");
    // Своя локация — это «своё депо», в списке других мест её нет.
    expect(await digest(setCourierDays({ ...base, placeOrgId: ORG }))).toBe("errRecordGone");
    expect(writes).toEqual([]);
  });

  it("other_place: пустое название — errPlaceEmpty; 61 знак — отказ", async () => {
    const base = { employeeId: EMP, dates: [MON], kind: "other_place" as const };
    expect(await digest(setCourierDays(base))).toBe("errPlaceEmpty");
    expect(await digest(setCourierDays({ ...base, placeLabel: "   \n " }))).toBe("errPlaceEmpty");
    // Слишком длинное — своя причина: «впиши название» человеку с названием в поле было бы неправдой.
    expect(await digest(setCourierDays({ ...base, placeLabel: "x".repeat(61) }))).toBe("errPlaceTooLong");
    expect(writes).toEqual([]);

    // Ровно 60 — проходит; пробелы по краям и подряд идущие внутри схлопываются.
    await setCourierDays({ ...base, placeLabel: "x".repeat(60) });
    expect(lastRpc().p_label).toBe("x".repeat(60));
    await setCourierDays({ ...base, placeLabel: "  Hbf \t  Düsseldorf \n" });
    expect(lastRpc()).toMatchObject({ p_place_org: null, p_label: "Hbf Düsseldorf" });
  });

  it("заметка 501 знак — errNoteTooLong", async () => {
    const base = { employeeId: EMP, dates: [MON], kind: "frei" as const };
    expect(await digest(setCourierDays({ ...base, note: "n".repeat(501) }))).toBe("errNoteTooLong");
    expect(await digest(setCourierLeave({ employeeId: EMP, dates: [MON], leaveType: "vacation", note: "n".repeat(501) }))).toBe(
      "errNoteTooLong",
    );
    expect(writes).toEqual([]);

    await setCourierDays({ ...base, note: `  ${"n".repeat(500)}  ` });
    expect(lastRpc()).toMatchObject({ p_kind: "frei", p_label: "", p_note: "n".repeat(500) });
  });

  it("повторный вызов с теми же аргументами не бросает", async () => {
    const input = { employeeId: EMP, dates: [MON, TUE], kind: "other_place" as const, placeLabel: "Hbf", note: "ключи у Марка" };
    await setCourierDays(input);
    await setCourierDays(input);
    // Замена, а не дубль: одна живая строка на курьера в день.
    expect(live()).toEqual([
      { plan_date: MON, kind: "other_place", label: "Hbf", note: "ключи у Марка" },
      { plan_date: TUE, kind: "other_place", label: "Hbf", note: "ключи у Марка" },
    ]);
    await removeCourierDays({ employeeId: EMP, dates: [MON, TUE] });
    await removeCourierDays({ employeeId: EMP, dates: [MON, TUE] });
    expect(live()).toEqual([]);
  });

  it("дни, когда человек в фирме не работает, отбрасываются; не осталось ни одного — errNotWorkingThen", async () => {
    state.employees[0].employed_until = MON;
    await setCourierDays({ employeeId: EMP, dates: [MON, TUE, THU], kind: "frei" });
    expect(lastRpc().p_dates).toEqual([MON]);
    expect(await digest(setCourierDays({ employeeId: EMP, dates: [TUE, THU], kind: "frei" }))).toBe("errNotWorkingThen");

    state.employees[0] = { ...state.employees[0], employed_until: null, employed_since: TUE };
    expect(await digest(setCourierDays({ employeeId: EMP, dates: [MON], kind: "frei" }))).toBe("errNotWorkingThen");
  });

  it("только заметка: пустая — снимает запись дня, непустая — пишет вид note", async () => {
    state.courier_day_entries = [entry(MON, { kind: "note", label: "", place_org_id: null, note: "старое" })];
    await setCourierDays({ employeeId: EMP, dates: [MON], kind: "note", note: "  " });
    expect(lastRpc()).toMatchObject({ p_kind: null, p_dates: [MON] });
    expect(live()).toEqual([]);

    await setCourierDays({ employeeId: EMP, dates: [MON], kind: "note", note: " опоздает " });
    expect(lastRpc()).toMatchObject({ p_kind: "note", p_tour: null, p_place_org: null, p_label: "", p_note: "опоздает" });
  });

  describe("только заметка не снимает назначение (решение 44)", () => {
    const full = () =>
      state.courier_day_entries
        .map(({ plan_date, kind, tour_id, place_org_id, label, note }) => ({ plan_date, kind, tour_id, place_org_id, label, note }))
        .sort((a, b) => String(a.plan_date).localeCompare(String(b.plan_date)));

    it("ср «депо Köln», заметка «позвонить» на вт и ср: среда остаётся «депо Köln» с заметкой, вторник — только заметка", async () => {
      state.courier_day_entries = [entry(WED, { kind: "other_place", place_org_id: null, label: "депо Köln" })];
      await setCourierDays({ employeeId: EMP, dates: [TUE, WED], kind: "note", note: "позвонить" });
      expect(full()).toEqual([
        { plan_date: TUE, kind: "note", tour_id: null, place_org_id: null, label: "", note: "позвонить" },
        { plan_date: WED, kind: "other_place", tour_id: null, place_org_id: null, label: "депо Köln", note: "позвонить" },
      ]);
      // По вызову базы на каждый вид записи, дни не пересекаются.
      expect(rpcCalls.map((c) => [c.p_kind, c.p_dates])).toEqual([["other_place", [WED]], ["note", [TUE]]]);
      expect(revalidated).toEqual(["/tourenplanung"]);
    });

    it("каждое назначение переписывается как стояло: вид, тур, место и подпись — из строки базы", async () => {
      state.courier_day_entries = [
        entry(MON, { kind: "tour_help", tour_id: TOUR, place_org_id: null, label: "6405" }),
        entry(TUE, { kind: "own_depot", place_org_id: ORG, label: "Köln" }),
        entry(WED, { kind: "other_place", place_org_id: DEPOT, label: "Düsseldorf alt" }),
        entry(THU, { kind: "frei", place_org_id: null, label: "" }),
        entry(FRI, { kind: "own_depot", place_org_id: ORG, label: "Köln" }),
      ];
      await setCourierDays({ employeeId: EMP, dates: [MON, TUE, WED, THU, FRI], kind: "note", note: "ключ у вахтёра" });
      expect(full()).toEqual([
        { plan_date: MON, kind: "tour_help", tour_id: TOUR, place_org_id: null, label: "6405", note: "ключ у вахтёра" },
        { plan_date: TUE, kind: "own_depot", tour_id: null, place_org_id: ORG, label: "Köln", note: "ключ у вахтёра" },
        // Подпись — снимок того дня, а не нынешнее имя локации («Düsseldorf»): база приняла бы только её.
        { plan_date: WED, kind: "other_place", tour_id: null, place_org_id: DEPOT, label: "Düsseldorf alt", note: "ключ у вахтёра" },
        { plan_date: THU, kind: "frei", tour_id: null, place_org_id: null, label: "", note: "ключ у вахтёра" },
        { plan_date: FRI, kind: "own_depot", tour_id: null, place_org_id: ORG, label: "Köln", note: "ключ у вахтёра" },
      ]);
      // Одинаковые назначения — одним вызовом: «своё депо» на вт и пт.
      expect(rpcCalls.map((c) => [c.p_kind, c.p_dates])).toEqual([
        ["tour_help", [MON]], ["own_depot", [TUE, FRI]], ["other_place", [WED]], ["frei", [THU]],
      ]);
    });

    it("запись на туре, который убрали в архив: заметка правится, запись остаётся на том же туре", async () => {
      state.courier_day_entries = [entry(MON, { kind: "tour_help", tour_id: ARCHIVED_TOUR, place_org_id: null, label: "6499", note: "старое" })];
      await setCourierDays({ employeeId: EMP, dates: [MON], kind: "note", note: "новое" });
      expect(full()).toEqual([{ plan_date: MON, kind: "tour_help", tour_id: ARCHIVED_TOUR, place_org_id: null, label: "6499", note: "новое" }]);
    });

    it("записи, приехавшие с переведённым сотрудником, уходят в базу как стояли — без сверки с нынешней локацией", async () => {
      // Прошлая неделя, до перевода: тур прежней локации, «своё депо» прежней локации, «другое
      // место», которым была нынешняя, и тур, который с тех пор удалили (ссылка обнулена).
      const [d1, d2, d3, d4] = ["2026-10-05", "2026-10-06", "2026-10-07", "2026-10-08"];
      state.courier_day_entries = [
        entry(d1, { kind: "tour_help", tour_id: FOREIGN_TOUR, place_org_id: null, label: "0001" }),
        entry(d2, { kind: "own_depot", place_org_id: DEPOT, label: "Düsseldorf" }),
        entry(d3, { kind: "other_place", place_org_id: ORG, label: "Köln" }),
        entry(d4, { kind: "tour_help", tour_id: null, place_org_id: null, label: "6400" }),
      ];
      await setCourierDays({ employeeId: EMP, dates: [d1, d2, d3, d4], kind: "note", note: "сверено" });
      expect(full()).toEqual([
        { plan_date: d1, kind: "tour_help", tour_id: FOREIGN_TOUR, place_org_id: null, label: "0001", note: "сверено" },
        { plan_date: d2, kind: "own_depot", tour_id: null, place_org_id: DEPOT, label: "Düsseldorf", note: "сверено" },
        { plan_date: d3, kind: "other_place", tour_id: null, place_org_id: ORG, label: "Köln", note: "сверено" },
        { plan_date: d4, kind: "tour_help", tour_id: null, place_org_id: null, label: "6400", note: "сверено" },
      ]);
    });

    it("пустая заметка: у назначения стирается заметка, само оно остаётся; день без назначения очищается", async () => {
      state.courier_day_entries = [
        entry(MON, { note: "ключи у Марка" }),
        entry(TUE, { kind: "note", place_org_id: null, label: "", note: "позвонить" }),
        entry(WED),
      ];
      await setCourierDays({ employeeId: EMP, dates: [MON, TUE, WED], kind: "note", note: "" });
      expect(live()).toEqual([
        { plan_date: MON, kind: "own_depot", label: "Köln", note: "" },
        { plan_date: WED, kind: "own_depot", label: "Köln", note: "" },
      ]);
      // Среда уже без заметки — её строку не переписываем.
      expect(rpcCalls.map((c) => [c.p_kind, c.p_dates])).toEqual([["own_depot", [MON]], [null, [TUE]]]);
    });

    it("та же заметка у назначения — базу не зовём вовсе", async () => {
      state.courier_day_entries = [entry(MON, { note: "ключи у Марка" })];
      await setCourierDays({ employeeId: EMP, dates: [MON], kind: "note", note: "ключи у Марка" });
      expect(rpcCalls).toEqual([]);
    });

    it("назначение в день, когда человек в фирме уже не работает, заметка не трогает", async () => {
      state.employees[0].employed_until = MON;
      state.courier_day_entries = [entry(TUE)];
      await setCourierDays({ employeeId: EMP, dates: [MON, TUE], kind: "note", note: "позвонить" });
      expect(live()).toEqual([
        { plan_date: MON, kind: "note", label: "", note: "позвонить" },
        { plan_date: TUE, kind: "own_depot", label: "Köln", note: "" },
      ]);
    });

    it("сохранение с видом по-прежнему заменяет то, что стояло", async () => {
      state.courier_day_entries = [entry(WED, { kind: "other_place", place_org_id: null, label: "депо Köln", note: "старое" })];
      await setCourierDays({ employeeId: EMP, dates: [TUE, WED], kind: "frei", note: "" });
      expect(live()).toEqual([
        { plan_date: TUE, kind: "frei", label: "", note: "" },
        { plan_date: WED, kind: "frei", label: "", note: "" },
      ]);
    });

    it("вторая группа не записалась — отказ виден, экран перечитывается: первая уже в базе", async () => {
      state.courier_day_entries = [entry(WED)];
      let calls = 0;
      const realRpcError = () => (++calls === 2 ? { code: "XX000", message: "boom" } : null);
      // Первый вызов (назначение среды) проходит, второй (заметка вторника) падает.
      rpcErrorFor = realRpcError;
      expect(await digest(setCourierDays({ employeeId: EMP, dates: [TUE, WED], kind: "note", note: "позвонить" }))).toBe("errSaveFailed");
      rpcErrorFor = null;
      expect(live()).toEqual([{ plan_date: WED, kind: "own_depot", label: "Köln", note: "позвонить" }]);
      expect(revalidated).toEqual(["/tourenplanung"]);
    });
  });

  it("дни: не ISO, несуществующая дата, пусто или больше семи — отказ; повторы схлопываются", async () => {
    const run = (dates: unknown) => digest(setCourierDays({ employeeId: EMP, dates: dates as string[], kind: "frei" }));
    expect(await run([])).toBe("error");
    expect(await run(["19.10.2026"])).toBe("error");
    expect(await run(["2026-02-30"])).toBe("error");
    expect(await run([MON, null])).toBe("error");
    expect(await run("2026-10-19")).toBe("error");
    expect(await run(["2026-10-19", "2026-10-20", "2026-10-21", "2026-10-22", "2026-10-23", "2026-10-24", "2026-10-25", "2026-10-26"])).toBe("error");
    expect(writes).toEqual([]);
    await setCourierDays({ employeeId: EMP, dates: [TUE, MON, TUE], kind: "frei" });
    expect(lastRpc().p_dates).toEqual([MON, TUE]);
  });

  it("неизвестный вид — отказ; отказ базы доходит объяснением, а не «сохранено»", async () => {
    expect(await digest(setCourierDays({ employeeId: EMP, dates: [MON], kind: "leave" as never }))).toBe("error");
    expect(writes).toEqual([]);
    // Триггер вставки (245) отвечает одним текстом на любую чужую ссылку.
    rpcError = { code: "42501", message: "courier_day_entries: bad reference" };
    expect(await digest(setCourierDays({ employeeId: EMP, dates: [MON], kind: "frei" }))).toBe("errNoRightsHere");
    // Право отозвали между открытием формы и сохранением: функция отказывает и снятию, а не отвечает нулём.
    rpcError = { code: "42501", message: "no_right" };
    expect(await digest(removeCourierDays({ employeeId: EMP, dates: [MON] }))).toBe("errNoRightsHere");
    rpcError = { code: "P0001", message: "bad_input" };
    expect(await digest(setCourierDays({ employeeId: EMP, dates: [MON], kind: "frei" }))).toBe("errSaveFailed");
    expect(revalidated).toEqual([]);
  });
});

describe("setCourierLeave", () => {
  it("setCourierLeave: вчерашняя дата — errLeavePastHere", async () => {
    expect(await digest(setCourierLeave({ employeeId: EMP, dates: [YESTERDAY, TODAY], leaveType: "vacation" }))).toBe("errLeavePastHere");
    expect(writes).toEqual([]);
    // Сегодня — можно.
    const res = await setCourierLeave({ employeeId: EMP, dates: [TODAY], leaveType: "unpaid" });
    expect(res.leaveIds).toHaveLength(1);
    expect(state.leaves[0]).toMatchObject({ leave_type: "unpaid", starts_on: TODAY, ends_on: TODAY, status: "approved" });
  });

  it("setCourierLeave: leaveOverlap — set_courier_days не вызывался", async () => {
    // Четверг занят отпуском из «Отпусков»: отказ раньше, чем создан отпуск на пн–вт.
    state.leaves = [{ id: "l-old", organization_id: ORG, employee_id: EMP, leave_type: "vacation", starts_on: THU, ends_on: "2026-10-30" }];
    state.courier_day_entries = [entry(MON)];
    expect(await digest(setCourierLeave({ employeeId: EMP, dates: [MON, TUE, THU], leaveType: "vacation" }))).toBe("leaveOverlap");
    expect(writes).toEqual([]);
    expect(rpcCalls).toEqual([]);
    expect(state.leaves).toHaveLength(1);
    expect(live()).toHaveLength(1);
  });

  it("setCourierLeave: пн, вт, чт — два вызова createLeaveRow", async () => {
    const res = await setCourierLeave({ employeeId: EMP, dates: [THU, MON, TUE], leaveType: "vacation", note: " к врачу не пишем " });
    expect(createLeaveRow).toHaveBeenCalledTimes(2);
    expect(vi.mocked(createLeaveRow).mock.calls.map((c) => c[2])).toEqual([
      { employee_id: EMP, leave_type: "vacation", starts_on: MON, ends_on: TUE, status: "approved", note: "", source: "courier_plan" },
      { employee_id: EMP, leave_type: "vacation", starts_on: THU, ends_on: THU, status: "approved", note: "", source: "courier_plan" },
    ]);
    expect(res.leaveIds).toEqual(state.leaves.map((l) => l.id));
    expect(res.restore).toEqual([]);
    // Автор — из сессии; в журнал уходит источник «план курьеров».
    expect(state.leaves[0]).toMatchObject({ organization_id: ORG, created_by: "u1" });
    expect(recordAuditEvent.mock.calls.map((c) => c[0].payload.source)).toEqual(["courier_plan", "courier_plan"]);
    // Заметка при отпуске хранится записью «только заметка» на эти дни — и только там.
    expect(lastRpc()).toMatchObject({ p_kind: "note", p_dates: [MON, TUE, THU], p_note: "к врачу не пишем", p_label: "" });
    expect(revalidated.sort()).toEqual(["/scheduling", "/tourenplanung"]);
  });

  it("отпуск назначений не снимает: пн–пт «депо Köln» с заметками остаются живыми и без изменений (решение владельца 11.10)", async () => {
    // Неделя вперёд от «сегодня»: пн–пт 19–23.10.
    const week = [MON, TUE, WED, THU, FRI];
    state.courier_day_entries = [
      ...week.map((d) => entry(d, { kind: "other_place", place_org_id: null, label: "депо Köln", note: `заметка ${d}` })),
      entry(MON, { employee_id: OTHER_EMP }),
    ];
    const before = structuredClone(state.courier_day_entries);
    const res = await setCourierLeave({ employeeId: EMP, dates: week, leaveType: "vacation" });
    expect(state.leaves).toHaveLength(1);
    expect(state.leaves[0]).toMatchObject({ starts_on: MON, ends_on: FRI });
    // Ни одна запись не тронута — база не звалась вовсе, возвращать нечего.
    expect(state.courier_day_entries).toEqual(before);
    expect(rpcCalls).toEqual([]);
    expect(res.restore).toEqual([]);

    // Отпуск удалили в «Отпусках» (плашки уже нет): записи как стояли — день снова «депо Köln».
    state.leaves = [];
    expect(state.courier_day_entries).toEqual(before);
  });

  it("заметка при отпуске: у назначения меняется только заметка, в день без назначения ложится «только заметка»; restore — что было", async () => {
    state.courier_day_entries = [
      entry(MON, { note: "ключи у Марка" }),
      entry(TUE, { kind: "note", place_org_id: null, label: "", note: "позвонить" }),
      entry(THU),
      entry(MON, { employee_id: OTHER_EMP }),
    ];
    const res = await setCourierLeave({ employeeId: EMP, dates: [MON, TUE, WED], leaveType: "vacation", note: "отпросился" });
    expect(live().filter((e) => e.plan_date !== THU)).toEqual([
      { plan_date: MON, kind: "own_depot", label: "Köln", note: "" }, // чужой курьер — не тронут
      { plan_date: MON, kind: "own_depot", label: "Köln", note: "отпросился" },
      { plan_date: TUE, kind: "note", label: "", note: "отпросился" },
      { plan_date: WED, kind: "note", label: "", note: "отпросился" },
    ]);
    // Четверг вне отпуска — как был.
    expect(live().find((e) => e.plan_date === THU)).toEqual({ plan_date: THU, kind: "own_depot", label: "Köln", note: "" });
    expect(res.restore).toEqual([
      { date: MON, kind: "own_depot", tourId: null, placeOrgId: ORG, label: "Köln", note: "ключи у Марка" },
      { date: TUE, kind: "note", tourId: null, placeOrgId: null, label: "", note: "позвонить" },
    ]);
  });

  it("без заметки: прежняя запись «только заметка» дня отпуска снимается и возвращается в restore, назначения не тронуты", async () => {
    state.courier_day_entries = [
      entry(MON, { note: "ключи у Марка" }),
      entry(TUE, { kind: "note", place_org_id: null, label: "", note: "позвонить" }),
    ];
    const res = await setCourierLeave({ employeeId: EMP, dates: [MON, TUE], leaveType: "vacation" });
    expect(live()).toEqual([{ plan_date: MON, kind: "own_depot", label: "Köln", note: "ключи у Марка" }]);
    expect(rpcCalls.map((c) => [c.p_kind, c.p_dates])).toEqual([[null, [TUE]]]);
    expect(res.restore).toEqual([{ date: TUE, kind: "note", tourId: null, placeOrgId: null, label: "", note: "позвонить" }]);
  });

  it("план не записался после создания отпуска — отпуск убирается, человек видит причину", async () => {
    rpcError = { code: "XX000", message: "boom" };
    // С заметкой: без неё и без прежних заметок отпуск план не пишет вовсе.
    expect(await digest(setCourierLeave({ employeeId: EMP, dates: [MON, THU], leaveType: "vacation", note: "отпросился" }))).toBe("errSaveFailed");
    expect(state.leaves).toEqual([]);
    expect(revalidated.sort()).toEqual(["/scheduling", "/tourenplanung"]);
    expect(recordAuditEvent.mock.calls.map((c) => c[0].action)).toEqual(["created", "created", "deleted", "deleted"]);
  });

  it("откат не снял отпуска — id уходят в лог, человек видит исходную причину, экраны перечитываются", async () => {
    rpcError = { code: "XX000", message: "boom" };
    denyDelete = true;
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await digest(setCourierLeave({ employeeId: EMP, dates: [MON, THU], leaveType: "vacation", note: "отпросился" }));
    const logged = spy.mock.calls.map((c) => c.map(String).join(" ")).join("\n");
    spy.mockRestore();
    expect(res).toBe("errSaveFailed");
    // Политика отказала в удалении (ноль строк без ошибки): отпуска остались — это не тишина.
    expect(state.leaves).toHaveLength(2);
    for (const l of state.leaves) expect(logged).toContain(String(l.id));
    expect(revalidated.sort()).toEqual(["/scheduling", "/tourenplanung"]);
  });

  it("отказ между проверками и первой записью отпуска — экраны всё равно перечитываются", async () => {
    // Гонка: отпуск на эти дни успели поставить между предпроверкой и вставкой.
    vi.mocked(createLeaveRow).mockRejectedValueOnce(Object.assign(new Error("leaveOverlap"), { digest: "leaveOverlap" }));
    expect(await digest(setCourierLeave({ employeeId: EMP, dates: [MON], leaveType: "vacation" }))).toBe("leaveOverlap");
    expect(state.leaves).toEqual([]);
    expect(revalidated.sort()).toEqual(["/scheduling", "/tourenplanung"]);
  });

  it("вид отпуска не из двух — отказ", async () => {
    expect(await digest(setCourierLeave({ employeeId: EMP, dates: [MON], leaveType: "other" as never }))).toBe("error");
    expect(writes).toEqual([]);
  });
});

describe("undoCourierLeave", () => {
  it("undoCourierLeave: возвращает restore теми же kind/label/note", async () => {
    state.courier_day_entries = [
      entry(MON, { note: "ключи у Марка" }),
      entry(TUE, { kind: "other_place", place_org_id: null, label: "Hbf Düsseldorf", note: "" }),
    ];
    const before = live();
    const done = await setCourierLeave({ employeeId: EMP, dates: [MON, TUE], leaveType: "vacation", note: "отпросился" });
    expect(done.restore).toHaveLength(2);
    expect(state.leaves).toHaveLength(1);
    // Назначения отпуск не снял — сменилась только заметка; её отмена и вернёт.
    expect(live().map((e) => [e.kind, e.note])).toEqual([["own_depot", "отпросился"], ["other_place", "отпросился"]]);

    revalidated.length = 0;
    await undoCourierLeave({ employeeId: EMP, leaveIds: done.leaveIds, restore: done.restore });
    expect(state.leaves).toEqual([]);
    expect(live()).toEqual(before);
    expect(recordAuditEvent.mock.calls.at(-1)?.[0]).toMatchObject({ action: "deleted", payload: { source: "courier_plan" } });
    expect(revalidated.sort()).toEqual(["/scheduling", "/tourenplanung"]);
  });

  it("отмена никогда не снимает назначение, оставленное отпуском: ни пустым restore, ни подменённым", async () => {
    state.courier_day_entries = [entry(MON, { note: "ключи у Марка" }), entry(TUE)];
    const done = await setCourierLeave({ employeeId: EMP, dates: [MON, TUE, WED], leaveType: "vacation", note: "отпросился" });
    expect(live().map((e) => [e.plan_date, e.kind, e.note])).toEqual([
      [MON, "own_depot", "отпросился"], [TUE, "own_depot", "отпросился"], [WED, "note", "отпросился"],
    ]);
    // Запрос «верни» без единой записи (плашка потеряла данные, запрос собран руками):
    // назначения стоят, уходит только заметка-одиночка среды, записанная с отпуском.
    await undoCourierLeave({ employeeId: EMP, leaveIds: done.leaveIds, restore: [] });
    expect(state.leaves).toEqual([]);
    expect(live().map((e) => [e.plan_date, e.kind, e.note])).toEqual([[MON, "own_depot", "отпросился"], [TUE, "own_depot", "отпросился"]]);
  });

  it("в дне с назначением из запроса берётся одна заметка: вид, тур и место — те, что стоят в базе", async () => {
    state.courier_day_entries = [entry(MON, { kind: "tour_help", tour_id: FOREIGN_TOUR, place_org_id: null, label: "0001", note: "старая" })];
    const done = await setCourierLeave({ employeeId: EMP, dates: [MON], leaveType: "vacation", note: "отпросился" });
    await undoCourierLeave({
      employeeId: EMP,
      leaveIds: done.leaveIds,
      // Подменённый вид и место: взять из запроса можно только заметку.
      restore: [{ date: MON, kind: "other_place", tourId: null, placeOrgId: FOREIGN_ORG, label: "подделка", note: "старая" }],
    });
    // Тур прежней локации сотрудника (не этой фирмы-локации) — запись уходит в базу как стояла.
    expect(lastRpc()).toMatchObject({ p_kind: "tour_help", p_tour: FOREIGN_TOUR, p_place_org: null, p_label: "0001", p_note: "старая" });
    expect(live()).toEqual([{ plan_date: MON, kind: "tour_help", label: "0001", note: "старая" }]);
  });

  it("отмена на следующий день (вкладка осталась открытой): заметка назначения прошедшего дня возвращается как стояла", async () => {
    // Запись приехала с переведённым сотрудником: «своё депо» прежней локации.
    state.courier_day_entries = [entry(TODAY, { kind: "own_depot", place_org_id: DEPOT, label: "Düsseldorf", note: "до 14" })];
    const done = await setCourierLeave({ employeeId: EMP, dates: [TODAY], leaveType: "unpaid", note: "отпросился" });
    vi.setSystemTime(new Date("2026-10-15T07:00:00Z"));
    await undoCourierLeave({ employeeId: EMP, leaveIds: done.leaveIds, restore: done.restore });
    expect(state.leaves).toEqual([]);
    expect(lastRpc()).toMatchObject({ p_dates: [TODAY], p_kind: "own_depot", p_place_org: DEPOT, p_label: "Düsseldorf", p_note: "до 14" });
  });

  it("заметка, записанная вместе с отпуском, уходит вместе с ним", async () => {
    const done = await setCourierLeave({ employeeId: EMP, dates: [MON], leaveType: "vacation", note: "отпросился" });
    expect(live()).toEqual([{ plan_date: MON, kind: "note", label: "", note: "отпросился" }]);
    await undoCourierLeave({ employeeId: EMP, leaveIds: done.leaveIds, restore: done.restore });
    expect(live()).toEqual([]);
  });

  it("в дне без назначения отмена назначений не создаёт: из запроса возвращается только заметка", async () => {
    // Назначение отпуск не снимает, так что «вернуть» его нечему: если его нет, его убрал
    // человек (коллега в «Отсутствуют»), и подставленный запрос его не воскрешает.
    const done = await setCourierLeave({ employeeId: EMP, dates: [MON, TUE, WED], leaveType: "vacation" });
    await undoCourierLeave({
      employeeId: EMP,
      leaveIds: done.leaveIds,
      restore: [
        { date: MON, kind: "tour_help", tourId: TOUR, placeOrgId: null, label: "подделка", note: "" },
        { date: TUE, kind: "other_place", tourId: null, placeOrgId: DEPOT, label: "подделка", note: "" },
        { date: WED, kind: "note", tourId: null, placeOrgId: null, label: "", note: "была заметка" },
      ],
    });
    expect(state.leaves).toEqual([]);
    expect(live()).toEqual([{ plan_date: WED, kind: "note", label: "", note: "была заметка" }]);
  });

  it("чужой отпуск, длинный отпуск и отпуск другого вида не удаляются", async () => {
    state.leaves = [
      { id: "l-other-emp", organization_id: ORG, employee_id: OTHER_EMP, leave_type: "vacation", starts_on: MON, ends_on: MON },
      { id: "l-foreign", organization_id: FOREIGN_ORG, employee_id: EMP, leave_type: "vacation", starts_on: MON, ends_on: MON },
      { id: "l-long", organization_id: ORG, employee_id: EMP, leave_type: "vacation", starts_on: "2026-11-02", ends_on: "2026-11-20", created_by: "u1" },
      { id: "l-kind", organization_id: ORG, employee_id: EMP, leave_type: "other", starts_on: THU, ends_on: THU, created_by: "u1" },
    ];
    for (const id of ["l-other-emp", "l-foreign", "l-missing"]) {
      expect(await digest(undoCourierLeave({ employeeId: EMP, leaveIds: [id], restore: [] }))).toBe("errRecordGone");
    }
    for (const id of ["l-long", "l-kind"]) {
      expect(await digest(undoCourierLeave({ employeeId: EMP, leaveIds: [id], restore: [] }))).toBe("errNoRightsHere");
    }
    expect(state.leaves).toHaveLength(4);
    expect(writes).toEqual([]);
  });

  it("отпуск, который поставил другой человек, этим путём не удаляется", async () => {
    // «Отменить» — это «верни моё только что сделанное», а не второй способ удалять отпуска.
    state.leaves = [
      { id: "l-colleague", organization_id: ORG, employee_id: EMP, leave_type: "vacation", starts_on: MON, ends_on: MON, created_by: "u2" },
      { id: "l-import", organization_id: ORG, employee_id: EMP, leave_type: "vacation", starts_on: THU, ends_on: THU, created_by: null },
    ];
    for (const id of ["l-colleague", "l-import"]) {
      expect(await digest(undoCourierLeave({ employeeId: EMP, leaveIds: [id], restore: [] }))).toBe("errRecordGone");
    }
    expect(state.leaves).toHaveLength(2);
    expect(writes).toEqual([]);
  });

  it("журнал не принял событие об удалении — назначение всё равно возвращено, а действие отказывает", async () => {
    state.courier_day_entries = [entry(MON, { note: "ключи у Марка" })];
    const before = live();
    const done = await setCourierLeave({ employeeId: EMP, dates: [MON, TUE], leaveType: "vacation", note: "отпросился" });
    auditDeleteFails = true;
    revalidated.length = 0;
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await digest(undoCourierLeave({ employeeId: EMP, leaveIds: done.leaveIds, restore: done.restore }));
    spy.mockRestore();
    // Не «успех»: запись журнала потеряна, и человек должен об этом узнать.
    expect(res).toBe("errLeaveUndoNotLogged");
    // Но и не полусделанное: отпуска нет, назначение на месте, его заметка — прежняя.
    expect(state.leaves).toEqual([]);
    expect(live()).toEqual(before);
    expect(revalidated.sort()).toEqual(["/scheduling", "/tourenplanung"]);
  });

  it("restore на день вне отпуска или с плохими данными — отказ до удаления отпуска", async () => {
    const done = await setCourierLeave({ employeeId: EMP, dates: [MON], leaveType: "vacation" });
    writes.length = 0;
    const undo = (restore: unknown[]) =>
      digest(undoCourierLeave({ employeeId: EMP, leaveIds: done.leaveIds, restore: restore as never }));
    const frei = { kind: "frei", tourId: null, placeOrgId: null, label: "", note: "" };
    expect(await undo([{ ...frei, date: THU }])).toBe("error");
    expect(await undo([{ ...frei, date: MON }, { ...frei, date: MON }])).toBe("error");
    expect(await undo([{ ...frei, date: MON, kind: "note", note: "n".repeat(501) }])).toBe("errNoteTooLong");
    expect(await undo([{ ...frei, date: MON, kind: "note", note: "  " }])).toBe("error");
    expect(writes).toEqual([]);
    expect(state.leaves).toHaveLength(1);
  });

  it("чужой тур и чужая локация в restore не записываются: в дне без назначения назначение не создаётся", async () => {
    const done = await setCourierLeave({ employeeId: EMP, dates: [MON, TUE], leaveType: "vacation" });
    writes.length = 0;
    await undoCourierLeave({
      employeeId: EMP,
      leaveIds: done.leaveIds,
      restore: [
        { date: MON, kind: "other_place", tourId: null, placeOrgId: FOREIGN_ORG, label: "Berlin", note: "" },
        { date: TUE, kind: "tour_help", tourId: FOREIGN_TOUR, placeOrgId: null, label: "0001", note: "" },
      ] as never,
    });
    expect(state.leaves).toEqual([]);
    expect(live()).toEqual([]);
  });

  it("политика отказала в удалении (ноль строк) — errNoRightsHere, план не трогаем", async () => {
    const done = await setCourierLeave({ employeeId: EMP, dates: [MON], leaveType: "vacation" });
    writes.length = 0;
    denyDelete = true;
    expect(await digest(undoCourierLeave({ employeeId: EMP, leaveIds: done.leaveIds, restore: done.restore }))).toBe("errNoRightsHere");
    expect(writes).toEqual(["leaves:delete"]);
  });

  it("список отпусков пуст или длиннее недели — отказ", async () => {
    expect(await digest(undoCourierLeave({ employeeId: EMP, leaveIds: [], restore: [] }))).toBe("error");
    expect(await digest(undoCourierLeave({ employeeId: EMP, leaveIds: Array.from({ length: 8 }, (_, i) => `l-${i}`), restore: [] }))).toBe("error");
    expect(writes).toEqual([]);
  });
});

describe("createLeaveRow — общий хелпер «Отпусков» и формы курьера", () => {
  it("без источника запись журнала прежняя; с источником — он в payload", async () => {
    const db = fakeDb() as never;
    const base = { employee_id: EMP, leave_type: "vacation" as const, starts_on: MON, ends_on: TUE, status: "planned" as const, note: "" };
    const id = await createLeaveRow(db, session as never, base);
    expect(state.leaves[0]).toMatchObject({ id, status: "planned", created_by: "u1", organization_id: ORG });
    expect(recordAuditEvent.mock.calls[0][0]).toMatchObject({
      entityType: "leave",
      entityId: id,
      action: "created",
      payload: { employee_id: EMP, leave_type: "vacation", starts_on: MON, ends_on: TUE },
    });
    expect(recordAuditEvent.mock.calls[0][0].payload).not.toHaveProperty("source");
    // Второй раз на те же дни — отказ, строка не пишется.
    await expect(createLeaveRow(db, session as never, { ...base, source: "courier_plan" })).rejects.toMatchObject({ digest: "leaveOverlap" });
    expect(state.leaves).toHaveLength(1);
  });
});

describe("помощник на туре не меняет, кто вёл тур", () => {
  it("ни одно действие не ждёт пересчёта аудита: только отложенный пересчёт пробега к норме", () => {
    for (const file of ["src/lib/actions/courier-plan.ts", "src/lib/scheduling/leave-create-server.ts", "src/lib/tourenplanung/require-server.ts"]) {
      const src = readFileSync(file, "utf8").replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, "");
      expect(src, file).not.toMatch(/recomputeFindingsQuietly|recomputeFindings\b|findings-server/);
    }
  });
});

describe("пересчёт пробега к норме после листа курьеров (KS1)", () => {
  const calls = () => kmTrigger.recomputeKmPlanLater.mock.calls.map((c) => c.slice(0, 5));
  it("Frei на два дня — пересчёт этих дней запланирован", async () => {
    await setCourierDays({ employeeId: EMP, dates: [TUE, MON], kind: "frei" });
    expect(calls()).toEqual([[ORG, "Europe/Berlin", TODAY, "courier-plan", [{ from: MON, to: TUE }]]]);
  });
  it("«Убрать» — тоже", async () => {
    await removeCourierDays({ employeeId: EMP, dates: [WED] });
    expect(calls()).toEqual([[ORG, "Europe/Berlin", TODAY, "courier-plan", [{ from: WED, to: WED }]]]);
  });
  it("отпуск из формы и его «Отменить» — по пересчёту на дни отпуска", async () => {
    const { leaveIds, restore } = await setCourierLeave({ employeeId: EMP, dates: [MON, TUE], leaveType: "vacation" });
    await undoCourierLeave({ employeeId: EMP, leaveIds, restore });
    expect(calls().map((c) => c[4])).toEqual([[{ from: MON, to: TUE }], [{ from: MON, to: TUE }]]);
  });
  it("только заметка — без пересчёта: отметки дня она не меняет", async () => {
    await setCourierDays({ employeeId: EMP, dates: [MON], kind: "note", note: "позвонить" });
    expect(kmTrigger.recomputeKmPlanLater).not.toHaveBeenCalled();
  });
  it("отказ гарда — без пересчёта", async () => {
    session = dispatcher({ scheduling: "view" });
    await digest(setCourierDays({ employeeId: EMP, dates: [MON], kind: "frei" }));
    expect(kmTrigger.recomputeKmPlanLater).not.toHaveBeenCalled();
  });
});
