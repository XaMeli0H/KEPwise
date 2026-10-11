// src/lib/tourenplanung/courier-load.ts — загрузка дней курьеров FLEX.
//
// «День», месячный лист и выгрузка читают одно и то же: доску за период (как
// `loadPeriod`), живые записи дней курьеров и рабочие дни фирмы. Растущая
// таблица — через readAll (PostgREST режет на тысяче молча). Спек
// 2026-10-11-flex-courier-day-plan, § 4.2, § 5, § 6.3.
import "server-only";
import type { OrgSessionContext } from "@/lib/auth/session";
import { roundDays } from "@/lib/personnel/card-form";
import { DSGVO_DELETED_REASON } from "@/lib/reports/people";
import { holidaysBetween } from "@/lib/scheduling/holidays";
import { vacationYearBalance } from "@/lib/scheduling/vacation-ledger";
import { loadVacationLedgers } from "@/lib/scheduling/vacation-ledger-server";
import { createAdminClient } from "@/lib/supabase/admin";
import { readAll } from "@/lib/supabase/paged";
import type { createClient } from "@/lib/supabase/server";
import type { CourierDayEntry, FederalState, TourPlanEntry, VacationWeek } from "@/types/database";
import { buildBoard, type Board, type BoardInput } from "./board";
import { courierDays, workdaySet, type CourierDay } from "./courier";
import { loadPeriod } from "./load";
import { addDays } from "./week";

type Db = Awaited<ReturnType<typeof createClient>>;

export interface CourierPeriod {
  days: CourierDay[];
  board: Board;
  /** Входы доски (после `hideSick`): страница строит из них более узкую неделю без второй загрузки. */
  input: BoardInput;
  earlier: TourPlanEntry[];
  workdays: Set<string>;
  /**
   * Начало учёта: день самой ранней ЖИВОЙ записи, сделанной в этой локации; null — таких нет
   * («учёт ещё не начат»). Снятая запись не в счёт (решение владельца 11.10): иначе одна
   * ошибочная клетка в прошлом месяце, сразу убранная, навсегда сдвигала бы начало назад, и
   * все рабочие дни с неё стояли бы «не заполнено» — в том числе в файле заказчику. Обратная
   * сторона: сняли самую раннюю запись — начало переезжает вперёд, к следующей живой.
   * Записи, приехавшие с переведённым курьером, не в счёт (245, `origin_org_id`): иначе
   * история его прежней локации сдвигала бы начало учёта новой.
   */
  trackingFrom: string | null;
}

/** Подпись под ограничение колонки `label` (60 знаков) — так же режет её действие при записи. */
const LABEL_MAX = 60;

/**
 * Имя локации тем же правилом, каким подпись ставится при записи (`courier-plan.ts`):
 * у депо — `name`, у головной — её `location_name`, а без него — название компании.
 */
function liveName(o: { name: string; parent_id: string | null; location_name: string | null }): string {
  const name = o.parent_id === null ? (o.location_name ?? "").trim() || o.name : o.name;
  return Array.from(name.trim()).slice(0, LABEL_MAX).join("").trim();
}

export async function loadCourierPeriod(
  supabase: Db,
  /** `parent_id` — чтобы найти локации своей компании; без него справочник имён — только сама локация и её депо. */
  org: { id: string; timezone: string; parent_id?: string | null },
  dates: string[],
  today: string,
  opts: { week: VacationWeek; state: FederalState | null; hideSick?: boolean },
): Promise<CourierPeriod> {
  const first = dates[0];
  const last = dates[dates.length - 1];
  const companyId = org.parent_id ?? org.id;
  const [period, entries, tracking, places, erasedRead] = await Promise.all([
    // strict: сбой чтения (больничные!) — отказ, а не лист, где больной день стал обычным с заметкой.
    loadPeriod(supabase, org.id, dates, today, { tz: org.timezone, strict: true }),
    readAll((a, b) =>
      supabase
        .from("courier_day_entries")
        // Без created_by/removed_by: записи уезжают в клиентский payload, а id аккаунтов коллег там ни к чему.
        .select("id, organization_id, plan_date, employee_id, kind, tour_id, place_org_id, label, note, created_at, removed_at")
        .eq("organization_id", org.id)
        .is("removed_at", null)
        .gte("plan_date", first)
        .lte("plan_date", last)
        .order("plan_date")
        .order("id")
        .range(a, b),
    ),
    // Первая живая запись, сделанная в этой локации: до неё в листе «нет данных», а не
    // «не назначен». Снятые не считаются — ошибочная и тут же убранная запись начало учёта не
    // двигает. Приехавшие с переведённым человеком (origin другой) не считаются тоже.
    supabase
      .from("courier_day_entries")
      .select("plan_date")
      .eq("organization_id", org.id)
      .eq("origin_org_id", org.id)
      .is("removed_at", null)
      .order("plan_date")
      .limit(1),
    // Живые имена локаций своей компании — клиентом вызывающего: RLS отдаёт только те, что ему
    // видны, остальные подписываются снимком. Фильтр по компании обязателен: сервисный читатель
    // выгрузки и платформенный аккаунт RLS не ограничены, без него пришли бы локации всех фирм.
    // Сбой этого чтения экран не роняет — см. ниже.
    supabase
      .from("organizations")
      .select("id, name, location_name, parent_id")
      .or(`id.eq.${companyId},parent_id.eq.${companyId}`),
    // Стёртые по ст. 17: обезличивание оставляет строке `is_flex` и ставит имя «Gelöschte
    // Person» — без этого чтения такой человек стоял бы строкой в листе и в файле заказчику.
    // Отдельным запросом одних id: выборку сотрудников `loadPeriod` делит с доской и аудитом.
    readAll((a, b) =>
      supabase
        .from("employees")
        .select("id")
        .eq("organization_id", org.id)
        .eq("archive_reason", DSGVO_DELETED_REASON)
        .order("id")
        .range(a, b),
    ),
  ]);
  if (entries.error) throw new Error(`courier entries: ${entries.error.message}`);
  // Тоже отказ, а не пустой список: молча пропустить стёртого в файл наружу нельзя.
  if (erasedRead.error) throw new Error(`courier erased: ${erasedRead.error.message}`);
  if (tracking.error) throw new Error(`courier tracking: ${tracking.error.message}`);
  // Единственное чтение волны, которое не «strict». Остальные обязаны отказывать: от них зависит
  // вычистка (без больничных больной день стал бы обычным, и его заметка ушла бы в файл). Имена
  // локаций кормят только подписи, и запасной путь у подписи есть — снимок `label` самой записи.
  // Ронять из-за них «День», оба листа и обе выгрузки незачем: сбой — в лог, справочник — пустой.
  if (places.error) console.error(`[tourenplanung] courier locations: ${places.error.message}`);

  // Второй замок для платформенного аккаунта: причина «болезнь» не доходит до расчёта вовсе.
  const input: BoardInput = opts.hideSick
    ? { ...period.input, absences: period.input.absences.filter((a) => a.reason !== "sick") }
    : period.input;
  const board = buildBoard(input);

  const holidays = holidaysBetween(Number(first.slice(0, 4)), Number(last.slice(0, 4)), opts.state);
  const workdays = workdaySet(dates, opts.week, holidays);

  // Авторы и локация записи выборкой не читаются (экрану не нужны) — в типе стоят пустыми.
  const live = ((entries.data ?? []) as Omit<CourierDayEntry, "created_by" | "removed_by" | "origin_org_id">[]).map(
    (e): CourierDayEntry => ({ ...e, origin_org_id: null, created_by: null, removed_by: null }),
  );
  type PlaceRow = { id: string; name: string; location_name: string | null; parent_id: string | null };
  const placeNames = new Map<string, string>();
  for (const o of (places.error ? [] : (places.data ?? [])) as PlaceRow[]) {
    const name = liveName(o);
    // Пустое имя подписью не станет — пусть останется снимок.
    if (name) placeNames.set(o.id, name);
  }
  // Стёртый курьером не бывает нигде: ни в «Дне», ни в листах, ни в файлах. Доска его не теряет.
  const erased = new Set(((erasedRead.data ?? []) as { id: string }[]).map((e) => e.id));
  const days = courierDays({
    board,
    employees: erased.size ? input.employees.filter((e) => !erased.has(e.id)) : input.employees,
    absences: input.absences,
    entries: live,
    workdays,
    orgId: org.id,
    tz: org.timezone,
    placeNames,
  });

  const trackingFrom = ((tracking.data ?? []) as { plan_date: string }[])[0]?.plan_date ?? null;
  return { days, board, input, earlier: period.earlier, workdays, trackingFrom };
}

/**
 * Остаток отпуска за текущий год для формы дня курьера — то же число, что в
 * карточке сотрудника: остаток года из гроссбуха; null — права и якоря нет
 * («лимит не задан»). Сотрудника нет в ответе — ключа нет, форма молчит.
 */
export async function vacationLeftFor(
  supabase: Db,
  org: { id: string; timezone: string; vacation_week: VacationWeek; federal_state: string | null },
  ids: string[],
  year: number,
): Promise<Record<string, number | null>> {
  if (!ids.length) return {};
  type Row = {
    id: string;
    created_at: string;
    vacation_days_per_year: number | null;
    vacation_prorated: boolean;
    employed_since: string | null;
    internship_started_on: string | null;
    employed_until: string | null;
  };
  // Только поля отпускного расчёта: наружу уходит одно число на человека.
  const { data, error } = await supabase
    .from("employees")
    .select("id, created_at, vacation_days_per_year, vacation_prorated, employed_since, internship_started_on, employed_until")
    .eq("organization_id", org.id)
    .in("id", ids);
  if (error) throw new Error(`courier vacation: ${error.message}`);
  const ledgers = await loadVacationLedgers(supabase, org, (data ?? []) as Row[]);
  const out: Record<string, number | null> = {};
  for (const [id, ledger] of ledgers) {
    const balance = vacationYearBalance(ledger, year);
    out[id] = balance ? roundDays(balance.remaining) : null;
  }
  return out;
}

/**
 * Есть ли в локации хоть один FLEX или хоть одна ЖИВАЯ запись дня курьера. Снятые записи не в
 * счёт: одна убранная запись у локации без FLEX иначе навсегда прятала бы подсказку, где
 * выбирают FLEX, и оставляла бы пустой лист с кнопками выгрузки.
 */
export async function hasCouriers(supabase: Db, orgId: string): Promise<boolean> {
  const [flex, entries] = await Promise.all([
    supabase
      .from("employees")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", orgId)
      .eq("is_flex", true)
      .is("archived_at", null),
    supabase
      .from("courier_day_entries")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", orgId)
      .is("removed_at", null),
  ]);
  if (flex.error) throw new Error(`courier flex count: ${flex.error.message}`);
  if (entries.error) throw new Error(`courier entries count: ${entries.error.message}`);
  return (flex.count ?? 0) > 0 || (entries.count ?? 0) > 0;
}

/**
 * Локации компании, кроме активной, — для «другое депо» в форме дня курьера.
 * Правило имён то же, что у `depotsFor` (active-org.ts): у головной — её
 * `location_name`, у депо — `name`; головная идёт первой, остальные по имени.
 * Головная без названия локации отдаётся с `name: ""` — подпись «основная»
 * (`depotLabel`) подставляет вызывающий, у него есть язык. Сервисным ключом:
 * депо, где человек не состоит, RLS прячет, а выбрать место можно любое из
 * фирмы. Звать только после гарда экрана или действия.
 */
export async function firmLocations(session: OrgSessionContext): Promise<{ id: string; name: string }[]> {
  const companyId = session.company?.id ?? session.organization.id;
  const { data, error } = await createAdminClient()
    .from("organizations")
    .select("id, name, parent_id, location_name")
    .or(`id.eq.${companyId},parent_id.eq.${companyId}`);
  if (error) throw new Error(`firm locations: ${error.message}`);
  return ((data ?? []) as { id: string; name: string; parent_id: string | null; location_name: string | null }[])
    .filter((o) => o.id !== session.organization.id)
    .map((o) => ({ id: o.id, name: o.parent_id === null ? (o.location_name ?? "") : o.name, isHead: o.parent_id === null }))
    .sort((a, b) => (a.isHead === b.isHead ? a.name.localeCompare(b.name) : a.isHead ? -1 : 1))
    .map(({ id, name }) => ({ id, name }));
}

/** Свои названия мест из живых записей за 12 месяцев до today, по алфавиту, без повторов. */
export async function placeSuggestions(supabase: Db, orgId: string, today: string): Promise<string[]> {
  const { data, error } = await readAll((a, b) =>
    supabase
      .from("courier_day_entries")
      .select("label")
      .eq("organization_id", orgId)
      .is("removed_at", null)
      .eq("kind", "other_place")
      .is("place_org_id", null)
      .gte("plan_date", addDays(today, -365))
      .order("plan_date")
      .order("id")
      .range(a, b),
  );
  if (error) throw new Error(`place suggestions: ${error.message}`);
  const names = new Set((data as { label: string }[]).map((r) => r.label.trim()).filter(Boolean));
  return [...names].sort((a, b) => a.localeCompare(b));
}
