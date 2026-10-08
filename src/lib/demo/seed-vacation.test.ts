// @vitest-environment node
// Публичное демо в декабре (/qa 01.10): все сотрудники заведены «сегодня» при
// давнем договоре, и с 1 декабря перенос в следующий год у каждого был
// «unbekannt» — демо горело жёлтой строкой «Resturlaub nicht eingetragen» на
// всю фирму (решение владельца 29.09: демо без тревог). Засев идёт в фейковую
// базу, а «кого звать» считает тот же код, что колокольчик (vacationMissingPeople).
import { describe, expect, it, vi } from "vitest";

vi.mock("sharp", () => ({
  default: () => ({
    png: () => ({ toBuffer: async () => Buffer.from("") }),
    jpeg: () => ({ toBuffer: async () => Buffer.from("") }),
  }),
}));

const { seedDemoCompany } = await import("./seed");
const { ledgerInputFor, vacationYearBalance } = await import("@/lib/scheduling/vacation-ledger");
const { holidaysBetween } = await import("@/lib/scheduling/holidays");
const { vacationBalanceReminders, vacationMissingPeople, vacationReminderYear } = await import(
  "@/lib/reminders/vacation-block"
);
const { todayIn } = await import("@/lib/i18n/datetime");

type Row = Record<string, unknown>;

/** Фейковый клиент: копит вставки по таблицам, применяет update(...).eq("id", x). */
function fakeAdmin() {
  const tables = new Map<string, Row[]>();
  const rows = (t: string) => tables.get(t) ?? (tables.set(t, []), tables.get(t)!);
  const from = (table: string) => {
    let update: Row | null = null;
    const eqs: Array<[string, unknown]> = [];
    const b: Record<string | symbol, unknown> = new Proxy(
      {},
      {
        get(_t, prop) {
          if (prop === "then") {
            return (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => {
              if (update) {
                for (const r of rows(table)) if (eqs.every(([c, v]) => r[c] === v)) Object.assign(r, update);
              }
              return Promise.resolve({ data: [], error: null }).then(res, rej);
            };
          }
          if (prop === "insert" || prop === "upsert") {
            return (data: Row | Row[]) => {
              rows(table).push(...(Array.isArray(data) ? data : [data]).map((r) => ({ ...r })));
              return b;
            };
          }
          if (prop === "update") {
            return (patch: Row) => {
              update = patch;
              return b;
            };
          }
          if (prop === "eq") {
            return (c: string, v: unknown) => {
              eqs.push([c, v]);
              return b;
            };
          }
          return () => b;
        },
      },
    );
    return b;
  };
  const storage = { from: () => ({ upload: async () => ({ data: {}, error: null }) }) };
  return { admin: { from, storage, rpc: async () => ({ data: null, error: null }) }, tables };
}

async function missingAt(nowIso: string) {
  const now = new Date(nowIso);
  const { admin, tables } = fakeAdmin();
  await seedDemoCompany(admin as never, {
    companyId: "c0000000-0000-4000-8000-000000000001",
    depotId: "d0000000-0000-4000-8000-000000000002",
    hiddenDepotId: "d0000000-0000-4000-8000-000000000005",
    visitorUserId: "u0000000-0000-4000-8000-000000000003",
    ownerUserId: "u0000000-0000-4000-8000-000000000004",
    now,
  });
  const today = todayIn("Europe/Berlin", now);
  const year = Number(today.slice(0, 4));
  const employees = tables.get("employees") ?? [];
  const leaves = tables.get("leaves") ?? [];
  const years = tables.get("employee_vacation_years") ?? [];
  const holidays = new Set(holidaysBetween(year - 2, year + 1, "BE").keys());
  const ledgers = new Map(
    employees.map((e) => [
      e.id as string,
      ledgerInputFor(
        {
          created_at: e.created_at as string,
          vacation_days_per_year: (e.vacation_days_per_year as number | null) ?? null,
          vacation_prorated: Boolean(e.vacation_prorated),
          employed_since: (e.employed_since as string | null) ?? null,
          internship_started_on: (e.internship_started_on as string | null) ?? null,
          employed_until: (e.employed_until as string | null) ?? null,
        },
        leaves
          .filter((l) => l.employee_id === e.id && l.leave_type === "vacation")
          .map((l) => ({
            leave_type: "vacation" as const,
            status: l.status as "approved" | "planned",
            starts_on: l.starts_on as string,
            ends_on: l.ends_on as string,
          })),
        years
          .filter((r) => r.employee_id === e.id)
          .map((r) => ({
            year: r.year as number,
            entitlement_days: null,
            adjustment: 0,
            balance_days: (r.balance_days as number | null) ?? null,
            balance_as_of: (r.balance_as_of as string | null) ?? null,
            carryover_override: (r.carryover_override as number | null) ?? null,
          })),
        { timezone: "Europe/Berlin", week: "mon_fri", holidays },
      ),
    ]),
  );
  const names = new Map(employees.map((e) => [e.id as string, e.full_name as string]));
  const vy = vacationReminderYear(today);
  const missing = vy == null ? [] : vacationMissingPeople(ledgers, names, vy);
  const negative = [...ledgers].filter(([, l]) => (vacationYearBalance(l, year)?.remaining ?? 0) < 0).map(([id]) => names.get(id));
  return { employees, missing, negative, reminders: vacationBalanceReminders({ today, missing }) };
}

describe("демо: остаток отпуска известен у всех в любой месяц", () => {
  it.each(["2026-12-05T10:00:00Z", "2027-02-10T10:00:00Z", "2027-03-31T10:00:00Z", "2026-12-31T20:00:00Z"])(
    "засев %s — строки «Resturlaub nicht eingetragen» нет",
    async (now) => {
      const { employees, missing, negative, reminders } = await missingAt(now);
      // И правдоподобно: ни у кого остаток года не ушёл в минус.
      expect(negative).toEqual([]);
      expect(employees.length).toBeGreaterThan(10);
      expect(missing).toEqual([]);
      expect(reminders).toEqual([]);
    },
    30_000,
  );
});
