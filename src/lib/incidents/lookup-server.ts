// src/lib/incidents/lookup-server.ts — как роль «ДТП и штрафы» читает машины и людей.
//
// Серверная (I/O), но НЕ "use server": вызывается из экшенов и страниц, у которых
// гард уже есть; свой гард здесь — последний рубеж, а не дубль (см. release-server).
//
// ПОЧЕМУ СЛУЖЕБНЫЙ КЛИЕНТ. Политики чтения перечисляют модули поимённо и `incidents`
// среди них нет: vehicles select (116:862 + 123/135/140), employees select
// (116:210, 215), assignments select (150:631 — fleet/scheduling), план туров —
// scheduling. Человек с одним правом `incidents` увидел бы пустой выбор машины и
// пустую подсказку водителя — БЕЗ ЕДИНОЙ ОШИБКИ на экране (находка A1).
//
// Политики чужих таблиц не расширяем: построчное право на сотрудников открыло бы их
// реквизиты целиком (решение владельца 20.09). Вместо этого — узкая функция, которая
// отдаёт РОВНО то, что нужно экрану, и ничего больше:
//   • машины: id, plate_number, is_archived;
//   • люди: id, full_name, archived_at — БЕЗ РЕКВИЗИТОВ: IBAN, налоговый номер,
//     страховая и документы в этот путь не попадают по построению;
//   • закрепления и дни плана — только ради подсказки водителя.
// Каждый запрос несёт organization_id сессии; произвольного патча здесь нет вовсе —
// функция только читает.
import { createAdminClient } from "@/lib/supabase/admin";
import type { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { ActionError } from "@/lib/actions/action-error";
import { canEditModule, getSessionContext, hasModuleAccess, hasOrgContext, type OrgSessionContext, refuseEdit } from "@/lib/auth/session";
import { driverOfVehicleOnDay, type AssignmentSpan } from "@/lib/fleet/driver-at";
import { loadPeriod } from "@/lib/tourenplanung/load";
import { buildBoard } from "@/lib/tourenplanung/board";
import { todayIn } from "@/lib/i18n/datetime";
import { pickDriver, type DriverSuggestionResult } from "./suggest";
import { vehicleOtherCompanyAt } from "@/lib/linked/vehicle-location-server";
import { openMarkIds } from "@/lib/fleet/damage-sessions";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import { isAccidentPhotoPath } from "./accident-photos";
import { incidentFileOrg, type IncidentFileKind } from "./file-paths";
import type { SessionContext } from "@/types/database";

export interface IncidentVehicle {
  id: string;
  plate_number: string;
  is_archived: boolean;
}

export interface IncidentPerson {
  id: string;
  first_name: string;
  last_name: string;
  full_name: string;
  archived_at: string | null;
}

export interface IncidentsLookup {
  vehicles: IncidentVehicle[];
  people: IncidentPerson[];
}

type Db = Awaited<ReturnType<typeof createClient>>;

/**
 * Последний рубеж служебного ключа: есть ли вообще субъект и право на модуль.
 *
 * Уровень (`view` / `edit`) проверяет вызывающий экшен своим `canEditModule` —
 * здесь важно только «модуль у человека есть»: функция ничего не пишет, а
 * читают её и экраны просмотра.
 */
function requireIncidents(session: SessionContext | null): OrgSessionContext {
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  if (!hasModuleAccess(session, "incidents")) throw new ActionError("Forbidden");
  return session;
}

/**
 * Машина своя? Спрашиваем СЛУЖЕБНЫМ клиентом: политика `vehicles select` права
 * `incidents` не знает, и обычным клиентом проверка вернула бы «машины нет» для
 * любой машины — форма отказывала бы всегда и без объяснения (находка A1). Гард
 * уже пройден вызывающим экшеном, запрос узкий и всегда несёт organization_id
 * сессии.
 *
 * Живёт ЗДЕСЬ, а не в `fines.ts`: тот файл — "use server", и экспорт из него
 * сделал бы из проверки публичный эндпоинт с `orgId` из браузера — то есть
 * способ перебором выяснить, какой фирме принадлежит машина.
 */
/**
 * Локации, в которых раздел ищет машины и людей: своя и те депо компании, где у
 * человека есть право «ДТП и штрафы» (владелец, админ или incidents view/edit).
 * Фирма с несколькими локациями (26.10, Sigma) ведёт штрафы в головной, а машины
 * и водители числятся по депо — с одной локацией импорт писал «Нет в парке» и
 * «Нет в списке сотрудников» на всё подряд, а форма штрафа не давала выбрать
 * машину соседнего депо. Сам штраф остаётся в локации, где его завели.
 *
 * Не просто `session.depots`: это список локаций, где человек СОСТОИТ, без прав,
 * а чтение здесь идёт служебным ключом — право в одной локации не должно открывать
 * имена и номера соседней, где у человека только автопарк (то же правило, что у
 * досье: reportOrgIdsForUser). Членства читаются по user_id сессии и только в её
 * депо; сбой базы — только своя локация, а не угадывание границы. Провайдер-
 * наблюдатель ограничен организацией открытой сессии поддержки.
 */
export async function incidentsOrgIds(s: OrgSessionContext): Promise<string[]> {
  const own = s.organization.id;
  if (s.isPlatformAdmin && s.observerMode) return [own];
  const depotIds = (s.depots ?? []).map((d) => d.id).filter((id) => id !== own);
  if (!depotIds.length) return [own];
  const { data, error } = await createAdminClient()
    .from("organization_members")
    .select("organization_id, is_owner, module_access")
    .eq("user_id", s.userId)
    .eq("is_active", true)
    .in("organization_id", depotIds);
  if (error) return [own];
  const rows = (data ?? []) as { organization_id: string; is_owner: boolean; module_access: Record<string, unknown> | null }[];
  const allowed = rows
    .filter((m) => {
      const level = m.module_access?.incidents;
      return m.is_owner || m.module_access?.admin === "edit" || level === "view" || level === "edit";
    })
    .map((m) => m.organization_id);
  return [own, ...depotIds.filter((id) => allowed.includes(id))];
}

export async function assertOwnVehicle(orgIds: string[], vehicleId: string) {
  const { data } = await createAdminClient()
    .from("vehicles")
    .select("id")
    .eq("id", vehicleId)
    .in("organization_id", orgIds)
    .maybeSingle();
  if (!data) throw new ActionError("vehicle_not_found");
}

/** То же для сотрудника и по той же причине (`employees select` знает только hr/fleet). */
export async function assertOwnEmployee(orgIds: string[], employeeId: string) {
  const { data } = await createAdminClient()
    .from("employees")
    .select("id")
    .eq("id", employeeId)
    .in("organization_id", orgIds)
    .maybeSingle();
  if (!data) throw new ActionError("employee_not_found");
}

/** Машины и люди для выбора на экранах раздела. Архивных отдаём тоже: штраф
 *  прошлого месяца называет машину, которую вчера убрали в архив (спек § 7). */
/**
 * Гарды раздела для server actions. Живут ЗДЕСЬ, а не в файле `"use server"`:
 * каждый экспорт оттуда — публичный эндпоинт, и гард, возвращающий сессию,
 * отдавал бы её в браузер по прямому вызову. Одна копия правила «кому можно»
 * для штрафов и ДТП — две разошлись бы молча.
 */
export async function requireIncidentsEdit(): Promise<OrgSessionContext> {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  if (!canEditModule(session, "incidents")) throw refuseEdit(session);
  return session;
}

/** Чтение открыто и на «просмотр»: подсказка водителя нужна и тому, кто не правит. */
export async function requireIncidentsRead(): Promise<OrgSessionContext> {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  if (!hasModuleAccess(session, "incidents")) throw new ActionError("Forbidden");
  return session;
}

export async function incidentsLookup(session: SessionContext | null): Promise<IncidentsLookup> {
  const s = requireIncidents(session);
  const orgIds = await incidentsOrgIds(s);
  const db = createAdminClient();

  const [vehicles, people] = await Promise.all([
    readAll<IncidentVehicle>((a, b) =>
      db
        .from("vehicles")
        .select("id, plate_number, is_archived")
        .in("organization_id", orgIds)
        .order("plate_number")
        .order("id")
        .range(a, b),
    ),
    readAll<IncidentPerson>((a, b) =>
      db
        .from("employees")
        .select("id, first_name, last_name, full_name, archived_at")
        .in("organization_id", orgIds)
        .order("full_name")
        .order("id")
        .range(a, b),
    ),
  ]);
  // Ошибку не глотаем: обрезанный список машин выглядит как «такой машины у фирмы
  // нет», и человек заводит штраф на соседнюю.
  if (vehicles.error) throw new ActionError("lookupFailed");
  if (people.error) throw new ActionError("lookupFailed");
  return { vehicles: vehicles.data, people: people.data };
}

/**
 * Кто был за рулём этой машины в этот момент. Развилку считает чистый pickDriver,
 * здесь — только сбор входов.
 *
 * Доску строим сами (loadPeriod + buildBoard), а не зовём loadTourDays: нам нужен не
 * «кто вёл тур», а «кто вёл ЭТУ машину», и решение о машине уже принято внутри доски
 * (board.ts:294-295 — свой бус водителя дня, иначе бус Stammfahrer, иначе машина
 * тура). Пересчитывать это правило здесь значило бы завести второй ответ на один
 * вопрос — ровно то, от чего уходили, вынося driverOfVehicleOnDay в общий модуль.
 */
export async function suggestDriverAt(
  session: SessionContext | null,
  vehicleId: string,
  occurredAt: string,
): Promise<DriverSuggestionResult> {
  const s = requireIncidents(session);
  const orgId = s.organization.id;
  const tz = s.organization.timezone;
  const db = createAdminClient();
  const at = new Date(occurredAt);
  // Битый момент до расчёта дня: Intl бросил бы RangeError, и экран показал бы
  // «Ошибка» вместо «проверьте дату».
  if (Number.isNaN(at.getTime())) throw new ActionError("invalid_date");
  // День — в поясе ФИРМЫ: нарушение в 23:50 по Берлину принадлежит берлинскому дню,
  // а в UTC уехало бы в завтрашний план (спек § 7).
  const day = todayIn(tz, at);
  const today = todayIn(tz);

  const [vehicleRes, spansRes, sinceRes, elsewhere] = await Promise.all([
    db
      .from("vehicles")
      .select("id, assigned_employee_id")
      .eq("id", vehicleId)
      .eq("organization_id", orgId)
      .maybeSingle(),
    readAll<{ employee_id: string; assigned_at: string; released_at: string | null; start_known: boolean }>((a, b) =>
      db
        .from("vehicle_assignments")
        .select("employee_id, assigned_at, released_at, start_known")
        .eq("organization_id", orgId)
        .eq("vehicle_id", vehicleId)
        .order("assigned_at")
        .order("id")
        .range(a, b),
    ),
    // Первый день журнала ФИРМЫ: экран объясняет «история ведётся с 03.09», и это
    // свойство компании, а не одной машины. Только отрезки с известным началом:
    // у строк «с начала времён» (чистка 150) дата начала не значит ничего.
    db
      .from("vehicle_assignments")
      .select("assigned_at")
      .eq("organization_id", orgId)
      .eq("start_known", true)
      .order("assigned_at", { ascending: true })
      .limit(1)
      .maybeSingle(),
    // Связанные фирмы: на этот МОМЕНТ (не день) машина могла быть в другой фирме —
    // до передачи сюда или после передачи отсюда. Чтение отказало — подсказка тоже.
    vehicleOtherCompanyAt(s.company?.id ?? orgId, vehicleId, occurredAt, tz).catch((e) => {
      console.error("[incidents] vehicle location:", e instanceof Error ? e.message : e);
      throw new ActionError("lookupFailed");
    }),
  ]);
  if (!vehicleRes.data) throw new ActionError("vehicle_not_found");
  // Машина тогда была в другой фирме: ни план, ни закрепления этой фирмы тех дней не
  // знают, а водителя чужой фирмы подставлять нельзя. Исход отдельный, поле пустое.
  if (elsewhere) return elsewhere;

  const spans: AssignmentSpan[] = spansRes.data.map((r) => ({
    employeeId: r.employee_id,
    assignedAt: r.assigned_at,
    releasedAt: r.released_at,
    startKnown: r.start_known,
  }));
  const currentDriver = (vehicleRes.data.assigned_employee_id as string | null) ?? null;
  // Момент, а не сутки: передаём occurredAt обоими границами (спек § 3.2, п. 1).
  // fallback = null намеренно: «нынешний водитель» — отдельный исход, и решать его
  // должен pickDriver, а не подмена внутри driverOfVehicleOnDay.
  const assignmentDriver = spans.length ? driverOfVehicleOnDay(spans, occurredAt, occurredAt, null) : null;

  const { input } = await loadPeriod(db as unknown as Db, orgId, [day], today, { includeArchived: day <= today, tz });
  const board = buildBoard(input);
  const vehicleIdOfCase = vehicleRes.data.id as string;
  const planCandidates: { employeeId: string; tourNumber: string }[] = [];
  let stammDisplaced = false;
  for (const row of board.tours) {
    const cell = row.cells.find((c) => c.date === day);
    if (!cell) continue;
    // Машину сравниваем ссылкой, а не номером: доска с 04.10 подписывает машину
    // госномером, а пустой номер совпал бы с любой клеткой без машины, и штраф
    // получил бы чужой тур. Машина в архиве сюда не попадает — доска её не знает
    // (load.ts берёт только живые), и подсказка опирается на журнал закреплений.
    if (cell.vehicle_id === vehicleIdOfCase) {
      for (const p of cell.people) {
        if (p.absent || p.gone || p.displaced) continue;
        if (assignmentDriver && p.employee_id === assignmentDriver) continue; // это и есть закрепление
        planCandidates.push({ employeeId: p.employee_id, tourNumber: row.tour.tour_number });
      }
    }
    // Закреплённого вытеснила замена со своей машиной: клетка ушла к её номеру,
    // а наш человек в этот день не ездил. Молчать об этом нельзя.
    if (assignmentDriver && cell.people.some((p) => p.employee_id === assignmentDriver && p.displaced)) {
      stammDisplaced = true;
    }
  }

  return pickDriver({
    planCandidates,
    assignmentDriver,
    hasHistory: spans.length > 0,
    currentDriver,
    historySince: (sinceRes.data?.assigned_at as string | undefined)?.slice(0, 10) ?? null,
    day,
    stammDisplaced,
  });
}

// ── Полисы и акты повреждений (ДТП) ──────────────────────────────────────────
//
// Находка A1 повторяется на новых таблицах: `insurance policies select`
// (116:334-336) знает только модуль `insurance`, а `damage inspections
// select` / `damage marks select` (116:662-664, 116:678-680) — только
// `inspection` или `fleet`. Человек с одним правом `incidents` увидел бы:
// подсказку страховой «полиса нет» на машине с действующим Vollkasko и
// пустой список актов повреждений при заведённом вечером акте — БЕЗ ЕДИНОЙ
// ОШИБКИ. Лечится тем же приёмом: гард — потом узкий служебный клиент.

/** Поля полиса, которые видит раздел ДТП. Ни взносов, ни посредника, ни файлов:
 *  ДТП нужен вид, срок, номер и франшиза — остальное живёт в «Страховках». */
export interface IncidentPolicy {
  id: string;
  scope: "company" | "fleet" | "vehicle";
  vehicle_id: string | null;
  kind: string;
  status: "active" | "cancelled" | "expired";
  expires_on: string | null;
  insurer: string;
  policy_number: string;
  deductible: number | null;
}

/**
 * Полисы, которые могут покрывать машину. СЛУЖЕБНЫМ клиентом после гарда:
 * политика `insurance policies select` (116:334-336) знает только модуль
 * `insurance`, и у человека с одним правом `incidents` подсказка страховой
 * уверенно сказала бы «полиса нет» на машине с действующим Vollkasko.
 *
 * Границы запроса: одна организация сессии и только области fleet/vehicle —
 * полисы фирмы (Cyber, D&O, Rechtsschutz) машину не покрывают и в этот путь
 * не попадают по построению.
 *
 * Без `readAll` осознанно: `insurance_policies` в списке `GROWING` сторожа
 * (`src/lib/qa/unbounded-select.test.ts`) нет — потолок строк это договоры
 * фирмы, а `.in("scope", …)` его дополнительно сужает.
 */
export async function incidentsPolicies(session: SessionContext | null): Promise<IncidentPolicy[]> {
  const s = requireIncidents(session);
  const db = createAdminClient();
  const { data, error } = await db
    .from("insurance_policies")
    .select("id, scope, vehicle_id, kind, status, expires_on, insurer, policy_number, deductible")
    .eq("organization_id", s.organization.id)
    .in("scope", ["fleet", "vehicle"]);
  // Молчать нельзя: пустой ответ выглядит как «полисов у фирмы нет», и человек
  // заведёт ДТП без полиса, а франшиза уже не снимется задним числом.
  if (error) throw new ActionError("lookupFailed");
  return (data ?? []) as IncidentPolicy[];
}

export interface IncidentDamageAct {
  id: string;
  submitted_at: string | null;
  created_at: string;
  /** Сколько отметок в акте — карточке ДТП этого хватает для выбора. */
  markCount: number;
  /** Уже привязан к ЭТОМУ ДТП. */
  linked: boolean;
  /**
   * Оценка ремонта по акту, € (`repair_cost_estimate`). Правило источника — то
   * же, что на схеме кузова (`/fleet/[id]/damage`): своё поле акта важнее
   * дозаполнения, дозаполнение — запасной источник. Второй ответ на тот же
   * вопрос заводить нельзя, иначе карточка ДТП и схема кузова назовут разные
   * суммы по одному акту.
   */
  repairCostEstimate: number | null;
  /** Пояснение к оценке — как его написал человек, без перевода заметки. */
  estimateNote: string | null;
  /**
   * Метки «вся панель целиком» (`mark_kind = 'zone'`, `points = null`, легаси-
   * формат старых замеров) — схема кузова их не рисует (нет геометрии), и на
   * эскизе они просто отсутствуют. Карточка ДТП печатает их словами под актом
   * (решение владельца 20.09), чтобы «повреждений нет на схеме» не читалось
   * как «повреждений нет вовсе», когда акт как раз их называет.
   */
  zoneMarks: { view: string; zoneId: string; damageType: string | null }[];
}

type RawDamageActRow = {
  id: string;
  submitted_at: string | null;
  created_at: string;
  repair_cost_estimate: number | string | null;
  estimate_note: string | null;
  marks: { id: string; mark_kind: string | null; view: string; zone_id: string; damage_type: string | null }[] | null;
  /** Дозаполнение «лёгкого» осмотра (077): не более одной записи на акт. */
  completion: { repair_cost_estimate: number | string | null; estimate_note: string | null } | null;
};

/**
 * Поданные акты повреждений этой машины — служебным клиентом после гарда: у
 * актов политики чтения перечисляют `inspection`/`fleet` (116:662-664), и
 * человек с одним `incidents` увидел бы пустой список там, где акт есть.
 *
 * Только `status = 'submitted'`: черновик чужого осмотра — не документ, и
 * привязывать его к страховому случаю нечего.
 *
 * `accidentId` может быть `null` (первый шаг потока «на месте», ДТП ещё не
 * заведено) — тогда `linked` у всех строк ложный.
 */
export async function incidentsDamageActs(
  session: SessionContext | null,
  vehicleId: string,
  accidentId: string | null,
): Promise<IncidentDamageAct[]> {
  const s = requireIncidents(session);
  const orgId = s.organization.id;
  const db = createAdminClient();

  const [actsRes, linksRes] = await Promise.all([
    db
      .from("vehicle_damage_inspections")
      .select(
        "id, submitted_at, created_at, repair_cost_estimate, estimate_note, " +
          "marks:vehicle_damage_marks(id, mark_kind, view, zone_id, damage_type), " +
          "completion:vehicle_damage_inspection_completions(repair_cost_estimate, estimate_note)",
      )
      .eq("organization_id", orgId)
      .eq("vehicle_id", vehicleId)
      .eq("status", "submitted")
      // Снимок повреждений, перенесённый передачей из связанной фирмы (237), — не акт:
      // ни подписей, ни даты осмотра; к страховому случаю его не привязывают.
      .eq("origin", "inspection")
      .order("submitted_at", { ascending: false }),
    accidentId
      ? db
          .from("accident_damage_inspections")
          .select("inspection_id")
          .eq("organization_id", orgId)
          .eq("accident_id", accidentId)
      : Promise.resolve({ data: [] as { inspection_id: string }[], error: null }),
  ]);
  // Ошибку не глотаем: пустой список актов выглядит как «повреждений не заводили»,
  // и утренний акт с вечера потеряется из карточки ДТП.
  if (actsRes.error) throw new ActionError("lookupFailed");
  if (linksRes.error) throw new ActionError("lookupFailed");

  const linkedIds = new Set((linksRes.data ?? []).map((r) => r.inspection_id));
  // numeric из PostgREST приезжает строкой: без Number «1200» + «800» дали бы
  // «1200800», и сумма оценок по актам стала бы выдумкой.
  const money = (v: number | string | null | undefined) =>
    v == null || v === "" ? null : Number(v);
  return ((actsRes.data ?? []) as unknown as RawDamageActRow[]).map((r) => ({
    id: r.id,
    submitted_at: r.submitted_at,
    created_at: r.created_at,
    markCount: r.marks?.length ?? 0,
    linked: linkedIds.has(r.id),
    repairCostEstimate: money(r.repair_cost_estimate) ?? money(r.completion?.repair_cost_estimate),
    estimateNote: r.estimate_note ?? r.completion?.estimate_note ?? null,
    zoneMarks: (r.marks ?? [])
      .filter((m) => m.mark_kind === "zone")
      .map((m) => ({ view: m.view, zoneId: m.zone_id, damageType: m.damage_type })),
  }));
}

/**
 * Отметки всех актов повреждений, связанных с этим ДТП, ещё не закрытые
 * позицией ремонта. Правило «закрыта позицией ремонта» переиспользуется из
 * `openMarkIds` (`src/lib/fleet/damage-sessions.ts`) — второй ответ на тот же
 * вопрос заводить нельзя. Нужно кнопке «завести ремонт» и эскизу в PDF.
 *
 * Три служебных запроса подряд (а не один join): связи, отметки связанных
 * актов, закрытые позиции — каждый следующий сужен id-ами предыдущего, и
 * каждый несёт `organization_id` сессии отдельно, а не через FK соседа.
 */
export async function incidentsOpenMarkIds(
  session: SessionContext | null,
  accidentId: string,
): Promise<string[]> {
  const s = requireIncidents(session);
  const orgId = s.organization.id;
  const db = createAdminClient();

  const linksRes = await db
    .from("accident_damage_inspections")
    .select("inspection_id")
    .eq("organization_id", orgId)
    .eq("accident_id", accidentId);
  if (linksRes.error) throw new ActionError("lookupFailed");
  const inspectionIds = (linksRes.data ?? []).map((r) => r.inspection_id as string);
  if (inspectionIds.length === 0) return [];

  const marksRes = await db
    .from("vehicle_damage_marks")
    .select("id")
    .eq("organization_id", orgId)
    .in("inspection_id", inspectionIds);
  if (marksRes.error) throw new ActionError("lookupFailed");
  const allMarkIds = (marksRes.data ?? []).map((r) => r.id as string);
  if (allMarkIds.length === 0) return [];

  const closedRes = await db
    .from("vehicle_damage_repair_items")
    .select("mark_id")
    .eq("organization_id", orgId)
    .in("mark_id", allMarkIds);
  if (closedRes.error) throw new ActionError("lookupFailed");
  const closedMarkIds = (closedRes.data ?? []).map((r) => r.mark_id as string);

  return openMarkIds(allMarkIds, closedMarkIds);
}

/**
 * Локации КОМПАНИИ сессии — граница служебного ключа для файлов раздела. Не одна
 * текущая организация: после переезда машины снимки и подписи ДТП остаются под
 * префиксом старого депо (находка прогулки 26.09, A5).
 */
export async function incidentsCompanyOrgIds(session: SessionContext | null): Promise<string[]> {
  const s = requireIncidents(session);
  const org = s.organization as { id: string; parent_id?: string | null };
  const companyId = org.parent_id ?? org.id;
  // Тот же источник, что у KEPgeo (`scopeOrgIds`) и синка точек — функция
  // `company_org_ids` (127). Правило здесь другое и нарочно: раздел ДТП у депо
  // тоже видит всю компанию — файлы старого депо после переезда машины.
  const { data, error } = await createAdminClient().rpc("company_org_ids", { p_company: companyId });
  const ids = (data ?? []) as string[];
  // Без списка — хотя бы своя организация: экран и бланк не должны падать из-за него.
  if (error || !ids.length) return [org.id];
  return ids;
}

/**
 * Подписанные ссылки на снимки ДТП (185).
 *
 * Строки снимков вызывающий уже прочитал ПОЛЬЗОВАТЕЛЬСКИМ клиентом (RLS модуля
 * incidents), а подписывает ссылки служебный ключ: после переезда машины файл
 * лежит под префиксом старого депо, и политика бакета не дала бы ссылку
 * человеку, у которого членства там нет. Граница ключа — путь в папке этого
 * ДТП и под локацией своей компании; остальное молча пропускается (миниатюра
 * покажет «файл не найден», а не чужой файл).
 */
export async function incidentsPhotoUrls(
  session: SessionContext | null,
  accidentId: string,
  paths: string[],
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (!paths.length) return map;
  const orgIds = await incidentsCompanyOrgIds(session);
  const allowed = [...new Set(paths)].filter(
    // Формат пути строгий (isAccidentPhotoPath), поэтому первый сегмент — это
    // id организации; сверяем его со списком локаций компании.
    (p) => isAccidentPhotoPath(p, accidentId) && orgIds.includes(p.split("/")[0]),
  );
  if (!allowed.length) return map;
  const { data } = await createAdminClient()
    .storage.from(STORAGE_BUCKETS.documents)
    .createSignedUrls(allowed, 3600);
  for (const item of data ?? []) {
    if (item.path && item.signedUrl) map.set(item.path, item.signedUrl);
  }
  return map;
}

/**
 * Подписанные ссылки на файлы штрафа и собранный Unfallbericht (M6, 27.09).
 *
 * Та же схема, что у снимков ДТП (`incidentsPhotoUrls`): строки вызывающий уже
 * прочитал пользовательским клиентом под RLS модуля, а ссылку подписывает
 * служебный ключ — после переезда машины файл лежит под префиксом старого депо,
 * и политика бакета не давала ссылку людям нового. Граница ключа — путь в папке
 * ЭТОЙ записи (`incidentFileOrg`) и организация из списка локаций своей
 * компании; остальное молча пропускается.
 */
export async function incidentsFileUrls(
  session: SessionContext | null,
  kind: IncidentFileKind,
  entityId: string,
  paths: string[],
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (!paths.length) return map;
  const orgIds = await incidentsCompanyOrgIds(session);
  const allowed = [...new Set(paths)].filter((p) => {
    const org = incidentFileOrg(p, kind, entityId);
    return org != null && orgIds.includes(org);
  });
  if (!allowed.length) return map;
  const { data } = await createAdminClient()
    .storage.from(STORAGE_BUCKETS.documents)
    .createSignedUrls(allowed, 3600);
  for (const item of data ?? []) {
    if (item.path && item.signedUrl) map.set(item.path, item.signedUrl);
  }
  return map;
}

/**
 * Периоды работы сотрудников фирмы — для импорта штрафов («был ли человек принят
 * в день нарушения»). СЛУЖЕБНЫЙ клиент по той же причине, что и `incidentsLookup`:
 * политика `employment_periods read` знает только hr и scheduling, и человек с
 * одним правом `incidents` получил бы ноль строк — то есть «никто не работал».
 * Отдаём только даты и id, без реквизитов; запрос несёт organization_id сессии.
 */
export async function incidentsEmploymentPeriods(
  session: SessionContext | null,
): Promise<Map<string, { starts_on: string; ends_on: string | null }[]>> {
  const s = requireIncidents(session);
  const db = createAdminClient();
  const orgIds = await incidentsOrgIds(s);
  const res = await readAll<{ employee_id: string; starts_on: string; ends_on: string | null }>((a, b) =>
    db
      .from("employment_periods")
      .select("employee_id, starts_on, ends_on")
      .in("organization_id", orgIds)
      .order("employee_id")
      .order("starts_on")
      .range(a, b),
  );
  if (res.error) throw new ActionError("lookupFailed");
  const map = new Map<string, { starts_on: string; ends_on: string | null }[]>();
  for (const p of res.data) map.set(p.employee_id, [...(map.get(p.employee_id) ?? []), p]);
  return map;
}

/**
 * Название головной организации — для импорта штрафов («Name der Firma» в колонке
 * водителя). Служебный клиент: член депо не обязательно член головной, и обычный
 * клиент не увидел бы её строку. Только `name`, только по `parent_id` сессии.
 */
export async function incidentsHeadOrgName(session: SessionContext | null): Promise<string | null> {
  const s = requireIncidents(session);
  const parentId = (s.organization as { parent_id?: string | null }).parent_id;
  if (!parentId) return null;
  const { data, error } = await createAdminClient().from("organizations").select("name").eq("id", parentId).maybeSingle();
  if (error) throw new ActionError("lookupFailed");
  return (data as { name: string } | null)?.name ?? null;
}
