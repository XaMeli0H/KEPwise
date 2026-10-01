// src/lib/scheduling/vacation-ledger-server.ts
// Загрузка гроссбуха отпуска (спек 2026-10-01, «Часть 1. Resturlaub») для
// карточки, /scheduling и сохранения формы: одна выборка отпусков на всех
// (readAll — растущая таблица), одна выборка строк лет, праздники земли от
// самого раннего года заведения до следующего года.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { VacationWeek } from "@/types/database";
import { readAll } from "@/lib/supabase/paged";
import { todayIn } from "@/lib/i18n/datetime";
import { holidaysBetween, resolveFederalState } from "./holidays";
import type { VacationLeaveLite } from "./vacation";
import {
  ledgerInputFor,
  startYearOf,
  type LedgerEmployee,
  type VacationLedgerInput,
  type VacationYearRow,
} from "./vacation-ledger";

/**
 * До скольких сотрудников сужаем выборки списком id. Дальше — вся организация:
 * сотня uuid уже ~4 КБ в URL запроса, а список всех сотрудников (/scheduling)
 * и так покрывает организацию почти целиком.
 */
const IN_LIST_LIMIT = 100;

/**
 * Вход гроссбуха на каждого сотрудника. `org.federal_state` — уже разрешённая
 * земля (`resolveFederalState(session.organization, session.company)`), а
 * `vacation_week` — настройка компании (`session.company?.vacation_week ??
 * session.organization.vacation_week`): так же, как считали карточка и /scheduling.
 */
export async function loadVacationLedgers(
  supabase: SupabaseClient,
  org: { id: string; timezone: string; vacation_week: VacationWeek; federal_state: string | null },
  employees: ({ id: string } & LedgerEmployee)[],
  /**
   * Отпуска, уже загруженные страницей (/scheduling читает все отпуска
   * организации через readAll): тогда своей выборки нет. Передавать только
   * полную выборку — без фильтра по датам и видам, иначе остаток занизится.
   */
  preloaded?: { leaves: (VacationLeaveLite & { employee_id: string })[] },
): Promise<Map<string, VacationLedgerInput>> {
  const out = new Map<string, VacationLedgerInput>();
  if (employees.length === 0) return out;

  const year = Number(todayIn(org.timezone).slice(0, 4));
  const startYears = new Map(employees.map((e) => [e.id, startYearOf(e.created_at, org.timezone)]));
  // Цепочка считается от года заведения; карточку могли завести и в будущем году
  // относительно «сегодня» лишь теоретически — берём минимум с текущим.
  const minStart = Math.min(year, ...startYears.values());
  const ids = employees.map((e) => e.id);
  const narrow = ids.length <= IN_LIST_LIMIT;

  // Список id — только для небольшого круга, иначе вся организация. Одним
  // `.filter`, чтобы цепочка запроса осталась одной (сторож unbounded-select
  // читает её до `;` и ищет в ней `.range`); `not.is.null` по employee_id,
  // который not null в обеих таблицах, — фильтр-пустышка.
  const [idOp, idValue] = narrow ? ["in", `(${ids.join(",")})`] : ["not.is", "null"];

  const [leaves, rows] = await Promise.all([
    preloaded
      ? Promise.resolve({ data: preloaded.leaves, error: null })
      : readAll<VacationLeaveLite & { employee_id: string }>((from, to) =>
        supabase
          .from("leaves")
          .select("employee_id, leave_type, status, starts_on, ends_on")
          .eq("organization_id", org.id)
          .eq("leave_type", "vacation")
          .gte("ends_on", `${minStart}-01-01`)
          .filter("employee_id", idOp, idValue)
          .order("starts_on")
          .order("id")
          .range(from, to),
      ),
    readAll<VacationYearRow & { employee_id: string }>((from, to) =>
      supabase
        .from("employee_vacation_years")
        .select("employee_id, year, entitlement_days, adjustment, balance_days, balance_as_of, carryover_override")
        .eq("organization_id", org.id)
        .filter("employee_id", idOp, idValue)
        .order("employee_id")
        .order("year")
        .range(from, to),
    ),
  ]);
  // Тихо посчитанный остаток без части отпусков опаснее отказа: человеку
  // разрешили бы отгулять лишнее.
  if (leaves.error) throw new Error(`vacation ledger: leaves: ${leaves.error.message}`);
  if (rows.error) throw new Error(`vacation ledger: years: ${rows.error.message}`);

  const leavesBy = new Map<string, VacationLeaveLite[]>();
  const wanted = new Set(ids);
  for (const l of leaves.data) {
    // Чужие сотрудники и не-отпуск из общей выборки страницы — мимо.
    if (l.leave_type !== "vacation" || !wanted.has(l.employee_id)) continue;
    const list = leavesBy.get(l.employee_id) ?? [];
    list.push({ leave_type: l.leave_type, status: l.status, starts_on: l.starts_on, ends_on: l.ends_on });
    leavesBy.set(l.employee_id, list);
  }
  const rowsBy = new Map<string, VacationYearRow[]>();
  for (const r of rows.data) {
    const list = rowsBy.get(r.employee_id) ?? [];
    list.push({
      year: r.year,
      entitlement_days: r.entitlement_days,
      adjustment: r.adjustment,
      balance_days: r.balance_days,
      balance_as_of: r.balance_as_of,
      carryover_override: r.carryover_override,
    });
    rowsBy.set(r.employee_id, list);
  }

  // Праздники земли (148): одна карта на всех, от первого года цепочки до
  // следующего года (заявка через Новый год).
  const holidays = new Set(
    holidaysBetween(minStart, year + 1, resolveFederalState({ federal_state: org.federal_state }, null)).keys(),
  );
  for (const e of employees) {
    out.set(
      e.id,
      ledgerInputFor(e, leavesBy.get(e.id) ?? [], rowsBy.get(e.id) ?? [], {
        timezone: org.timezone,
        week: org.vacation_week,
        holidays,
      }),
    );
  }
  return out;
}
