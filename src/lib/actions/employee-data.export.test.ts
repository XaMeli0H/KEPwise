// Выгрузка DSGVO (ст. 15): годы отпуска (214) входят в ответ, а сбой их
// чтения — отказ, а не выгрузка, молча потерявшая перенос и якорь.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Result = { data: unknown; error: { message: string } | null };
const results: Record<string, Result> = {};
const queried: string[] = [];
const selected: Record<string, string> = {};

function fakeDb() {
  return {
    from(table: string) {
      queried.push(table);
      const builder = {
        select: (cols?: string) => {
          selected[table] = cols ?? "*";
          return builder;
        },
        eq: () => builder,
        order: () => builder,
        limit: () => builder,
        range: () => builder,
        single: () => builder,
        maybeSingle: () => builder,
        then: (resolve: (r: Result) => unknown) => resolve(results[table] ?? { data: [], error: null }),
      };
      return builder;
    },
  };
}

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeDb() }));
// Служебный ключ — только для учёта рабочего времени (232) и только с правом `worktime`.
let adminAllowed = false;
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    if (!adminAllowed) throw new Error("выгрузка идёт под RLS пользователя");
    return fakeDb();
  },
}));
let session: unknown;
vi.mock("@/lib/auth/session", async (orig) => {
  const real = await orig<typeof import("@/lib/auth/session")>();
  return { ...real, getSessionContext: async () => session };
});

const { exportEmployeeData } = await import("./employee-data");

const YEARS = [
  {
    year: 2025,
    entitlement_days: 28,
    adjustment: 0,
    balance_days: null,
    balance_as_of: null,
    carryover_override: null,
    updated_by: null,
    updated_at: "2025-12-01T10:00:00Z",
  },
  {
    year: 2026,
    entitlement_days: 28,
    adjustment: 0,
    balance_days: 12,
    balance_as_of: "2026-03-01",
    carryover_override: 4,
    updated_by: "u1",
    updated_at: "2026-03-01T10:00:00Z",
  },
];

beforeEach(() => {
  adminAllowed = false;
  queried.length = 0;
  for (const k of Object.keys(results)) delete results[k];
  results.employees = { data: { id: "e1", first_name: "Anna" }, error: null };
  results.employee_hr_health = { data: { severe_disability: false }, error: null };
  results.employee_vacation_years = { data: YEARS, error: null };
  session = {
    userId: "u1",
    organization: { id: "org-1", timezone: "Europe/Berlin" },
    membership: { module_access: { hr: "edit" }, is_owner: false },
    isPlatformAdmin: false,
    observerMode: false,
    supportMode: false,
    billing: null,
    scope: { all: false, eligible: false },
  };
});

describe("exportEmployeeData — годы отпуска", () => {
  it("кладёт строки employee_vacation_years в выгрузку", async () => {
    const res = await exportEmployeeData("e1");
    expect(res.ok).toBe(true);
    expect(queried).toContain("employee_vacation_years");
    expect((res.data as { vacationYears: unknown }).vacationYears).toEqual(YEARS);
  });

  it("лет нет — пустой список, не отсутствие ключа", async () => {
    results.employee_vacation_years = { data: [], error: null };
    const res = await exportEmployeeData("e1");
    expect((res.data as { vacationYears: unknown }).vacationYears).toEqual([]);
  });

  it("сбой чтения лет — отказ с кодом, выгрузка не отдаётся", async () => {
    results.employee_vacation_years = { data: null, error: { message: "boom" } };
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await exportEmployeeData("e1");
    spy.mockRestore();
    expect(res).toEqual({ ok: false, error: "errVacationYearsReadFailed" });
  });
});

describe("exportEmployeeData — рабочее время (232)", () => {
  it("с правом `worktime`: дни, ставки, месяцы, настройка учёта и журнал", async () => {
    adminAllowed = true;
    session = { ...(session as object), membership: { module_access: { hr: "edit", worktime: "view" }, is_owner: false } };
    results.worktime_employee_months = { data: [{ month: "2026-09-01", gross_cents: 250000 }], error: null };
    results.worktime_employee_settings = { data: { tracking: false, reason: "GF" }, error: null };
    results.worktime_events = { data: [{ kind: "day_set", work_date: "2026-09-01" }], error: null };
    const res = await exportEmployeeData("e1");
    expect(res.ok).toBe(true);
    const data = res.data as Record<string, unknown>;
    expect(data.worktimeMonths).toEqual([{ month: "2026-09-01", gross_cents: 250000 }]);
    expect(data.worktimeSettings).toEqual({ tracking: false, reason: "GF" });
    expect(data.worktimeJournal).toEqual([{ kind: "day_set", work_date: "2026-09-01" }]);
    expect(data).toHaveProperty("worktimeDays");
    expect(data).toHaveProperty("payTerms");
    // Дни — явными полями: ни служебных uuid (updated_by другого сотрудника), ни «*».
    expect(selected.worktime_days).not.toBe("*");
    for (const col of ["updated_by", "scan_id", "organization_id", "id,"]) expect(selected.worktime_days).not.toContain(col);
    expect(selected.worktime_days).toContain("work_date");
  });

  it("колонки 233: день — часы и код; без времени, Summe и скана", async () => {
    adminAllowed = true;
    session = { ...(session as object), membership: { module_access: { hr: "edit", worktime: "view" }, is_owner: false } };
    await exportEmployeeData("e1");
    const cols = (t: string) => selected[t].split(",").map((c) => c.trim());
    expect(cols("worktime_days")).toEqual(["work_date", "minutes", "code", "absent_minutes", "source", "confirmed", "updated_at"]);
    expect(cols("worktime_employee_months")).not.toContain("written_total_minutes");
    expect(cols("worktime_employee_months")).toEqual(["month", "gross_cents", "paid_on", "note", "added_manually", "updated_at"]);
    expect(cols("worktime_events")).not.toContain("scan_id");
  });

  it("без права `worktime` — ни одного ключа учёта и ни одного чтения его таблиц", async () => {
    const res = await exportEmployeeData("e1");
    expect(res.ok).toBe(true);
    expect(res.data).not.toHaveProperty("worktimeJournal");
    expect(queried.filter((t) => t.startsWith("worktime_"))).toEqual([]);
  });

  it("сбой чтения журнала — отказ, а не выгрузка без него", async () => {
    adminAllowed = true;
    session = { ...(session as object), membership: { module_access: { worktime: "edit", hr: "edit" }, is_owner: false } };
    results.worktime_events = { data: null, error: { message: "boom" } };
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await exportEmployeeData("e1");
    spy.mockRestore();
    expect(res).toEqual({ ok: false, error: "errWorktimeReadFailed" });
  });
});

describe("exportEmployeeData — дни курьера FLEX (245)", () => {
  const DAYS = [
    { plan_date: "2026-10-12", kind: "other_place", label: "Hbf Düsseldorf", note: "ключи у Марка", created_at: "2026-10-09T08:00:00Z", removed_at: null },
    // Снятая запись — тоже данные человека: что стояло и когда убрали.
    { plan_date: "2026-10-12", kind: "frei", label: "", note: "", created_at: "2026-10-08T08:00:00Z", removed_at: "2026-10-09T08:00:00Z" },
  ];
  const withScheduling = () => {
    session = { ...(session as object), membership: { module_access: { hr: "edit", scheduling: "view" }, is_owner: false } };
  };

  it("с правом на «Планировку туров»: все дни человека, живые и снятые, с заметками", async () => {
    withScheduling();
    results.courier_day_entries = { data: DAYS, error: null };
    const res = await exportEmployeeData("e1");
    expect(res.ok).toBe(true);
    expect((res.data as { courierDays: unknown }).courierDays).toEqual(DAYS);
    expect((res.data as { notIncluded: string[] }).notIncluded).not.toContain("courierDays");
    // Явные поля: ни uuid коллег (кто поставил, кто снял), ни служебных ссылок.
    const cols = selected.courier_day_entries.split(",").map((c) => c.trim());
    expect(cols).toEqual(["plan_date", "kind", "label", "note", "created_at", "removed_at"]);
  });

  it("записей нет — пустой список, не отсутствие ключа", async () => {
    withScheduling();
    const res = await exportEmployeeData("e1");
    expect((res.data as { courierDays: unknown }).courierDays).toEqual([]);
  });

  it("кадровик без права на раздел: courierDays — null, а не пустой список, и файл сам говорит, чего в нём нет", async () => {
    const res = await exportEmployeeData("e1");
    expect(res.ok).toBe(true);
    const data = res.data as { courierDays: unknown; notIncluded: string[] };
    // Пустой список был бы враньём «записей нет»; отсутствие ключа — молчанием.
    expect(data.courierDays).toBeNull();
    expect(data.notIncluded).toContain("courierDays");
    expect(queried).not.toContain("courier_day_entries");
  });

  it("платформенный аккаунт заметок дня не получает никогда — даже с открытым входом в фирму", async () => {
    // В заметке бывает «krank bis Fr»: провайдеру её не отдаёт ни лист, ни выгрузка.
    // Политика таблицы его пропускает, поэтому отсекает код, а не база.
    results.courier_day_entries = { data: DAYS, error: null };
    for (const support of [false, true]) {
      queried.length = 0;
      session = { ...(session as object), isPlatformAdmin: true, membership: null, observerMode: support, supportMode: support };
      const res = await exportEmployeeData("e1");
      expect(res.ok).toBe(true);
      const data = res.data as { courierDays: unknown; notIncluded: string[]; notIncludedReason: string | null };
      expect(data.courierDays).toBeNull();
      expect(data.notIncluded).toContain("courierDays");
      expect(queried).not.toContain("courier_day_entries");
      // Причина — тип аккаунта, а не право: и в ответе действия, и в самом файле.
      expect(res.notIncludedReason).toBe("provider");
      expect(data.notIncludedReason).toBe("provider");
      // Ему закрыты все три раздела разом.
      expect(data.notIncluded).toEqual(expect.arrayContaining(["worktimeDays", "courierDays", "severe_disability"]));
    }
  });

  it("сбой чтения — отказ, а не выгрузка без дней", async () => {
    withScheduling();
    results.courier_day_entries = { data: null, error: { message: "boom" } };
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await exportEmployeeData("e1");
    spy.mockRestore();
    expect(res).toEqual({ ok: false, error: "errCourierDaysReadFailed" });
  });
});

describe("exportEmployeeData — файл называет то, чего в нём нет", () => {
  const WORKTIME = ["worktimeDays", "payTerms", "worktimeMonths", "worktimeSettings", "worktimeJournal"];

  it("кадровик без планировки и учёта времени: дни курьера и учёт названы в notIncluded", async () => {
    const res = await exportEmployeeData("e1");
    const data = res.data as { notIncluded: string[] };
    expect(data.notIncluded).toEqual(expect.arrayContaining(["courierDays", ...WORKTIME]));
    // Schwerbehinderung кадровику отдана — в списке её нет.
    expect(data.notIncluded).not.toContain("severe_disability");
    // Когда учёт не отдаётся, не меняется: ключей по-прежнему нет.
    for (const key of WORKTIME) expect(res.data).not.toHaveProperty(key);
    // Причина — право: экран назовёт какое. Она же лежит в файле.
    expect(res.notIncludedReason).toBe("right");
    expect((res.data as { notIncludedReason: string }).notIncludedReason).toBe("right");
  });

  it("всё отдано — список пуст, но есть", async () => {
    adminAllowed = true;
    session = { ...(session as object), membership: { module_access: { hr: "edit", worktime: "view", scheduling: "view" }, is_owner: false } };
    const res = await exportEmployeeData("e1");
    expect((res.data as { notIncluded: string[] }).notIncluded).toEqual([]);
    // Нечего объяснять — причины нет.
    expect(res.notIncludedReason).toBeNull();
    expect((res.data as { notIncludedReason: unknown }).notIncludedReason).toBeNull();
  });

  it("редактор автопарка без кадров: Schwerbehinderung тоже названа", async () => {
    session = { ...(session as object), membership: { module_access: { fleet: "edit" }, is_owner: false } };
    const res = await exportEmployeeData("e1");
    expect(res.data).not.toHaveProperty("severe_disability");
    expect((res.data as { notIncluded: string[] }).notIncluded).toContain("severe_disability");
  });
});
