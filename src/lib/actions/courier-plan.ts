// src/lib/actions/courier-plan.ts — день курьера FLEX в «Планировке туров» (245).
//
// Четыре действия: назначить день (помогает на туре, своё депо, другое место,
// Frei, только заметка), убрать, поставить день отпуска из формы и отменить его
// с возвратом прежних заметок. Спек 2026-10-11-flex-courier-day-plan, § 4, § 5.2.
//
// Два правила, которые держат все четыре (решения после /qa 11.10):
//   • сохранение одной заметки назначения не снимает: в дне, где стоит «депо Köln», меняется
//     только заметка, само назначение переписывается как стояло (`keepWithNote`);
//   • отпуск из формы назначения не снимает тоже: правило состояния и так прячет запись под
//     отсутствием («Был назначен: …»), а удалят отпуск в «Отпусках» — день снова «депо Köln».
//
// Гард один — `requirePlanEdit` (право «изменять» модуля scheduling; подписку в
// «только чтение» и общий вид закрывает он же); сразу за ним — `refuseProvider`:
// аккаунту платформы запись закрыта и в сеансе поддержки. Второй слой — база: политики
// таблицы и функция `set_courier_days` проверяют то же право, триггер вставки —
// что сотрудник, тур и место из своей фирмы.
//
// Из запроса берутся только идентификаторы, дни и свой текст (название места,
// заметка). Подпись считает сервер: номер тура — из тура, имя локации — из
// локаций фирмы. Иначе в лист, который уходит заказчику, можно было бы вписать
// что угодно под видом тура.
//
// Пересчёт «кто вёл тур» здесь не зовётся намеренно: помощник едет второй машиной
// и не меняет, кто вёл тур (§ 4.3). Зовётся другой, после ответа: отметки листа и
// отпуск меняют дни по норме для курьера без тура (правило K, `recomputeKmLater`).
"use server";
import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { explainDbError } from "@/lib/actions/explain-error";
import { recordAuditEvent } from "@/lib/audit/log";
import type { OrgSessionContext } from "@/lib/auth/session";
import { todayIn } from "@/lib/i18n/datetime";
import { recomputeKmPlanLater } from "@/lib/fuel-audit/km-plan-trigger-server";
import { assertNoLeaveOverlap, createLeaveRow } from "@/lib/scheduling/leave-create-server";
import { createClient } from "@/lib/supabase/server";
import { isGone, notStarted } from "@/lib/tourenplanung/board";
import { consecutiveRuns } from "@/lib/tourenplanung/courier";
import { firmLocations } from "@/lib/tourenplanung/courier-load";
import { requirePlanEdit } from "@/lib/tourenplanung/require-server";
import { addDays } from "@/lib/tourenplanung/week";
import type { CourierDayKind } from "@/types/database";
import { assertOwned } from "./ownership";

type Db = Awaited<ReturnType<typeof createClient>>;

/**
 * Запись дня, как она стояла, — то, что «Отменить» у отпуска вернёт на место: прежняя заметка
 * назначения (само назначение отпуск не трогает) или прежняя запись «только заметка».
 */
export interface CourierRestore {
  date: string;
  kind: CourierDayKind;
  tourId: string | null;
  placeOrgId: string | null;
  label: string;
  note: string;
}

/** Дней за один вызов: календарная неделя (спек § 4.1), столько же держит функция базы. */
const MAX_DAYS = 7;
const MAX_NOTE = 500;
const MAX_LABEL = 60;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const KINDS: readonly CourierDayKind[] = ["tour_help", "own_depot", "other_place", "frei", "note"];
const LEAVE_TYPES = ["vacation", "unpaid"] as const;

/** Что уходит в строку дня: всё, кроме дней, сотрудника и локации. */
interface EntryValues {
  kind: CourierDayKind;
  tourId: string | null;
  placeOrgId: string | null;
  label: string;
  note: string;
}

/** Знаков, как их считает база: `char_length` — по символам, а не по UTF-16. */
const chars = (s: string): number => Array.from(s).length;

function isIsoDate(v: unknown): v is string {
  if (typeof v !== "string" || !ISO.test(v)) return false;
  const t = Date.parse(`${v}T00:00:00Z`);
  // «2026-02-30» проходит шаблон, а база на нём падает сырой ошибкой формата.
  return !Number.isNaN(t) && addDays(v, 0) === v;
}

/** Дни из запроса: настоящие даты, от одного до семи; повторы схлопываются. */
function cleanDates(raw: unknown): string[] {
  if (!Array.isArray(raw) || !raw.every(isIsoDate)) throw new ActionError("error");
  const out = [...new Set(raw)].sort();
  if (!out.length || out.length > MAX_DAYS) throw new ActionError("error");
  return out;
}

function cleanNote(raw: unknown): string {
  if (raw === undefined || raw === null) return "";
  if (typeof raw !== "string") throw new ActionError("error");
  const note = raw.trim();
  if (chars(note) > MAX_NOTE) throw new ActionError("errNoteTooLong");
  return note;
}

/**
 * Своё название места: пробелы по краям долой, подряд идущие — в один; 1–60 знаков.
 * Пустое и слишком длинное — разные причины: «впиши название» человеку, у которого
 * оно вписано, было бы неправдой.
 */
function cleanPlaceLabel(raw: unknown): string {
  const label = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
  if (!label) throw new ActionError("errPlaceEmpty");
  if (chars(label) > MAX_LABEL) throw new ActionError("errPlaceTooLong");
  return label;
}

/** Имя из базы под ограничение колонки: длинное название локации режем, а не отказываем. */
const cutLabel = (name: string): string => Array.from(name.trim()).slice(0, MAX_LABEL).join("").trim();

const companyName = (session: OrgSessionContext): string => session.company?.name ?? session.organization.name;

/**
 * Имя активной локации — то же правило, что у `depotsFor`: у головной её
 * `location_name`, у депо — `name`. Головная без названия локации подписывается
 * названием компании: пустую подпись у «своего депо» база не примет.
 */
function ownPlaceLabel(session: OrgSessionContext): string {
  const org = session.organization;
  const own = org.parent_id === null ? (org.location_name ?? "") : org.name;
  return cutLabel(own.trim() || companyName(session));
}

/**
 * Аккаунту платформы план курьеров закрыт на запись — на сервере, а не только на
 * экране. В сеансе поддержки право записи у него есть, и `requirePlanEdit` его
 * пропускает, но заметки дня от него скрыты (в них бывает «krank bis Fr», ст. 9
 * DSGVO), и это делает запись вслепую опасной в обе стороны:
 *   • форма без поля заметки сохранила бы день с `note: ""` — заметка фирмы стёрта;
 *   • `setCourierLeave` возвращает снятые назначения вместе с текстом заметок —
 *     ровно то, что от провайдера закрыто.
 * Поэтому отказ у всех четырёх действий, сразу за гардом и до любого чтения.
 * Доску туров (`tourenplanung.ts`) это не касается: заметок там нет.
 */
function refuseProvider(session: OrgSessionContext): void {
  if (session.isPlatformAdmin) throw new ActionError("cdProviderReadOnly");
}

/**
 * Сотрудник из запроса — своей локации. Пустой id `assertOwned` пропускает как
 * необязательную ссылку, а здесь без сотрудника действия нет.
 */
async function ownedEmployeeId(supabase: Db, raw: unknown, orgId: string): Promise<string> {
  if (typeof raw !== "string" || !raw) throw new ActionError("employee_not_found");
  await assertOwned(supabase, "employees", raw, orgId, "employee_not_found");
  return raw;
}

/**
 * Назначение из запроса → значения строки. Здесь вся проверка ввода и все
 * подписи; этим же путём идёт возврат назначения при отмене отпуска, чтобы
 * «вернуть как было» не стало способом записать подпись мимо правил.
 *
 * `restoring` — запись уже стояла: архивный тур ей не помеха (его убрали в
 * архив после назначения), а новому назначению архивный тур закрыт.
 */
async function resolveEntry(
  supabase: Db,
  session: OrgSessionContext,
  input: { kind: unknown; tourId?: unknown; placeOrgId?: unknown; placeLabel?: unknown; note?: unknown },
  restoring: boolean,
): Promise<EntryValues> {
  const kind = input.kind as CourierDayKind;
  if (typeof kind !== "string" || !KINDS.includes(kind)) throw new ActionError("error");
  const note = cleanNote(input.note);
  const orgId = session.organization.id;

  if (kind === "tour_help") {
    if (typeof input.tourId !== "string" || !input.tourId) throw new ActionError("error");
    await assertOwned(supabase, "tours", input.tourId, orgId, "tour_not_found");
    const { data: tour, error } = await supabase
      .from("tours")
      .select("tour_number, is_active")
      .eq("id", input.tourId)
      .eq("organization_id", orgId)
      .maybeSingle();
    if (error) throw new ActionError(explainDbError(error));
    if (!tour) throw new ActionError("tour_not_found");
    const label = cutLabel(String(tour.tour_number ?? ""));
    // Тур ушёл в архив, пока форма была открыта. Причина — словами формы курьера («выбери
    // другой»), а не экрана туров («верни его, а не заводи новый»: человек тур не заводил).
    if (!tour.is_active && !restoring) throw new ActionError(`cdTourArchived:${label}`);
    if (!label) throw new ActionError("errSaveFailed");
    return { kind, tourId: input.tourId, placeOrgId: null, label, note };
  }

  if (kind === "own_depot") {
    const label = ownPlaceLabel(session);
    if (!label) throw new ActionError("errSaveFailed");
    return { kind, tourId: null, placeOrgId: orgId, label, note };
  }

  if (kind === "other_place") {
    if (input.placeOrgId === undefined || input.placeOrgId === null || input.placeOrgId === "") {
      return { kind, tourId: null, placeOrgId: null, label: cleanPlaceLabel(input.placeLabel), note };
    }
    if (typeof input.placeOrgId !== "string") throw new ActionError("error");
    // Локации фирмы, кроме своей (своя — это «своё депо»). Имя — из списка, не из запроса.
    // Список читается служебным ключом и при сбое бросает обычный Error (нет ключа,
    // запрос упал): его текст прод-сборка стёрла бы до «Ошибка». Причину — в лог,
    // человеку — код с объяснением.
    let places: { id: string; name: string }[];
    try {
      places = await firmLocations(session);
    } catch (e) {
      console.error("[courier-plan] firm locations failed:", e);
      throw new ActionError("errSaveFailed");
    }
    const place = places.find((l) => l.id === input.placeOrgId);
    if (!place) throw new ActionError("errRecordGone");
    const label = cutLabel(place.name.trim() || companyName(session));
    if (!label) throw new ActionError("errSaveFailed");
    return { kind, tourId: null, placeOrgId: place.id, label, note };
  }

  // frei и note — без тура, места и подписи.
  return { kind, tourId: null, placeOrgId: null, label: "", note };
}

/**
 * Одна транзакция базы: снять живые строки курьера на эти дни и, если задано
 * назначение, поставить новые. `entry = null` — только снять.
 */
async function writeDays(
  supabase: Db,
  orgId: string,
  employeeId: string,
  dates: string[],
  entry: EntryValues | null,
): Promise<void> {
  const { data, error } = await supabase.rpc("set_courier_days", {
    p_org: orgId,
    p_employee: employeeId,
    p_dates: dates,
    p_kind: entry?.kind ?? null,
    p_tour: entry?.tourId ?? null,
    p_place_org: entry?.placeOrgId ?? null,
    p_label: entry?.label ?? null,
    p_note: entry?.note ?? null,
  });
  if (error) throw new ActionError(explainDbError(error));
  // Функция отвечает числом вставленных строк: меньше, чем дней, — запись легла не вся.
  if (entry && data !== dates.length) throw new ActionError("errSaveFailed");
}

/**
 * Назначения, которые уже стоят в днях, — с новой заметкой и больше ни с чем новым: вид, тур,
 * место и подпись берутся из самой строки базы байт в байт, не из запроса и не заново из
 * справочников. Поэтому здесь нет ни одной проверки ссылок: тур в архиве, тур или место
 * прежней локации переведённого сотрудника, удалённый тур (ссылка обнулена, подпись осталась)
 * — всё переписывается как стояло.
 *
 * Правка = отмена строки + новая строка (таблица append-only). Триггер вставки (245) узнаёт
 * такой повтор сам: строка с тем же видом, туром, местом и подписью, что у только что снятой
 * в этом дне, принимается без сверки ссылок с нынешней локацией. Изменённую подпись или тур
 * он по-прежнему отклонит — поэтому и нельзя ничего «освежать» по дороге.
 */
function keepWithNote(items: { stored: CourierRestore; note: string }[]): { date: string; entry: EntryValues }[] {
  return items.map(({ stored: e, note }) => ({
    date: e.date,
    entry: { kind: e.kind, tourId: e.tourId, placeOrgId: e.placeOrgId, label: e.label, note },
  }));
}

/** Одинаковые записи — одним вызовом базы: «депо Köln» на три дня — одна транзакция. */
async function writeGroups(supabase: Db, orgId: string, employeeId: string, items: { date: string; entry: EntryValues }[]): Promise<void> {
  const groups = new Map<string, { entry: EntryValues; dates: string[] }>();
  for (const { date, entry } of items) {
    const key = JSON.stringify(entry);
    const group = groups.get(key) ?? { entry, dates: [] };
    group.dates.push(date);
    groups.set(key, group);
  }
  for (const { entry, dates } of groups.values()) {
    await writeDays(supabase, orgId, employeeId, dates.sort(), entry);
  }
}

/**
 * Дни из запроса, когда человек в фирме работает. Отсекает сервер, а не только экран —
 * правило то же, что у доски (`setPlanEntries`). Лишние дни отбрасываем, а не роняем весь
 * вызов: неделя законно захватывает день ухода. Не осталось ни одного — говорим об этом,
 * иначе «Сохранить» молча не сделает ничего.
 */
async function workingDates(supabase: Db, session: OrgSessionContext, employeeId: string, asked: string[]): Promise<string[]> {
  const orgId = session.organization.id;
  const { data: emp, error: empError } = await supabase
    .from("employees")
    .select("employed_since, internship_started_on, employed_until, archived_at")
    .eq("id", employeeId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (empError) throw new ActionError(explainDbError(empError));
  if (!emp) throw new ActionError("employee_not_found");
  const asBoardEmployee = {
    id: employeeId,
    full_name: "",
    is_driver: false,
    is_flex: true,
    employed_since: (emp.employed_since as string | null) ?? null,
    internship_started_on: (emp.internship_started_on as string | null) ?? null,
    employed_until: (emp.employed_until as string | null) ?? null,
    archived_at: (emp.archived_at as string | null) ?? null,
  };
  const tz = session.organization.timezone;
  const dates = asked.filter((d) => !isGone(asBoardEmployee, d, tz) && !notStarted(asBoardEmployee, d));
  if (!dates.length) throw new ActionError("errNotWorkingThen");
  return dates;
}

/** Живые записи курьера на эти дни — в том виде, в каком их вернёт «Отменить». */
async function liveEntries(supabase: Db, orgId: string, employeeId: string, dates: string[]): Promise<CourierRestore[]> {
  const { data, error } = await supabase
    .from("courier_day_entries")
    .select("plan_date, kind, tour_id, place_org_id, label, note")
    .eq("organization_id", orgId)
    .eq("employee_id", employeeId)
    .is("removed_at", null)
    .in("plan_date", dates)
    .order("plan_date")
    .limit(dates.length);
  if (error) throw new ActionError(explainDbError(error));
  type Live = { plan_date: string; kind: CourierDayKind; tour_id: string | null; place_org_id: string | null; label: string; note: string };
  return ((data ?? []) as Live[]).map((r) => ({
    date: r.plan_date,
    kind: r.kind,
    tourId: r.tour_id,
    placeOrgId: r.place_org_id,
    label: r.label,
    note: r.note,
  }));
}

/**
 * Удалить отпуска, поставленные из формы курьера: только своей локации, только
 * этого сотрудника, только Urlaub и unbezahlt и только те, что поставил сам
 * вызывающий (`created_by` пишет `createLeaveRow` из сессии; у отпусков из
 * импорта и сида автора нет — они сюда не попадают).
 *
 * `removed` — удалённые id: ноль строк без ошибки означает отказ политики, решает
 * вызывающий. `unlogged` — удалённые, о которых журнал не принял событие: отпуск
 * уже удалён, поэтому здесь не бросаем (иначе план остался бы полусделанным), но
 * и не молчим — вызывающий обязан довести это до человека или до лога с id.
 */
async function deleteCourierLeaves(
  supabase: Db,
  session: OrgSessionContext,
  employeeId: string,
  ids: string[],
): Promise<{ removed: string[]; unlogged: string[] }> {
  const orgId = session.organization.id;
  const { data, error } = await supabase
    .from("leaves")
    .delete()
    .eq("organization_id", orgId)
    .eq("employee_id", employeeId)
    .eq("created_by", session.userId)
    .in("id", ids)
    .in("leave_type", [...LEAVE_TYPES])
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  const removed = ((data ?? []) as { id: string }[]).map((r) => r.id);
  const unlogged: string[] = [];
  for (const id of removed) {
    try {
      await recordAuditEvent({
        organizationId: orgId,
        actorId: session.userId,
        entityType: "leave",
        entityId: id,
        action: "deleted",
        payload: { employee_id: employeeId, source: "courier_plan" },
      });
    } catch (e) {
      console.error(`[courier-plan] leave ${id} deleted, audit event not written:`, e);
      unlogged.push(id);
    }
  }
  return { removed, unlogged };
}

/**
 * Отметки листа (Frei, «в другом месте») и отпуска из формы снимают норму км курьера
 * без тура в эти дни (правило K аудита топлива). Пересчёт — ПОСЛЕ ответа (`after`):
 * лист — самый частый клик, ждать на нём проход аудита человек не должен (KS1).
 */
function recomputeKmLater(session: OrgSessionContext, dates: readonly string[]): void {
  if (!dates.length) return;
  const tz = session.organization.timezone;
  const sorted = [...dates].sort();
  recomputeKmPlanLater(session.organization.id, tz, todayIn(tz), "courier-plan", [{ from: sorted[0], to: sorted[sorted.length - 1] }]);
}

/**
 * Назначить день курьера. Прежнее назначение этих дней заменяется (спек § 4.1);
 * повторное нажатие с теми же данными — не ошибка.
 *
 * Исключение — «только заметка» (решение 44): она назначения не заменяет. В дне, где стоит
 * «помогает на туре», «своё депо», «другое место» или Frei, меняется одна заметка; запись
 * «только заметка» пишется лишь в дни без назначения. Иначе заметка «позвонить», сохранённая
 * на вт и ср, молча снимала бы «депо Köln» со среды. Снять назначение — это «Убрать».
 */
export async function setCourierDays(input: {
  employeeId: string;
  dates: string[];
  kind: CourierDayKind;
  tourId?: string | null;
  placeOrgId?: string | null;
  placeLabel?: string;
  note?: string;
}): Promise<void> {
  const session = await requirePlanEdit();
  refuseProvider(session);
  const orgId = session.organization.id;
  const asked = cleanDates(input.dates);
  const supabase = await createClient();
  const employeeId = await ownedEmployeeId(supabase, input.employeeId, orgId);
  const entry = await resolveEntry(supabase, session, input, false);

  if (entry.kind !== "note") {
    const dates = await workingDates(supabase, session, employeeId, asked);
    await writeDays(supabase, orgId, employeeId, dates, entry);
    recomputeKmLater(session, dates);
    revalidatePath("/tourenplanung");
    return;
  }

  const stored = await liveEntries(supabase, orgId, employeeId, asked);
  const placed = stored.filter((e) => e.kind !== "note");
  const placedDates = new Set(placed.map((e) => e.date));
  // «Только заметка» без текста: в днях без назначения это «убрать» (строки вида note без
  // заметки не бывает), в днях с назначением — стереть его заметку, не трогая само назначение.
  // С текстом — только рабочие в фирме дни, как у любого назначения.
  const dates = entry.note ? await workingDates(supabase, session, employeeId, asked) : asked;
  // Назначение с той же заметкой не переписываем: лишняя строка истории ни о чём.
  const kept = keepWithNote(
    placed.filter((e) => dates.includes(e.date) && e.note !== entry.note).map((e) => ({ stored: e, note: entry.note })),
  );
  const free = dates.filter((d) => !placedDates.has(d));
  try {
    await writeGroups(supabase, orgId, employeeId, kept);
    if (free.length) await writeDays(supabase, orgId, employeeId, free, entry.note ? entry : null);
  } finally {
    // Групп может быть несколько, и это не одна транзакция: сорвалась вторая — экран всё равно
    // должен показать, что первая уже записана.
    revalidatePath("/tourenplanung");
  }
}

/**
 * «Убрать»: снять назначение и заметку этих дней. Дни не фильтруем — ошибочную
 * запись надо уметь снять и у уволенного, и у того, с кого сняли FLEX (§ 3.1).
 * Снимать нечего — не ошибка: день уже пуст.
 */
export async function removeCourierDays(input: { employeeId: string; dates: string[] }): Promise<void> {
  const session = await requirePlanEdit();
  refuseProvider(session);
  const orgId = session.organization.id;
  const dates = cleanDates(input.dates);
  const supabase = await createClient();
  const employeeId = await ownedEmployeeId(supabase, input.employeeId, orgId);
  await writeDays(supabase, orgId, employeeId, dates, null);
  recomputeKmLater(session, dates);
  revalidatePath("/tourenplanung");
}

/**
 * Urlaub или unbezahlt из формы курьера (§ 4.3): настоящая запись «Отпусков» тем
 * же правилом, что там, со статусом `approved`; подряд идущие дни — одна запись.
 *
 * Назначение этих дней НЕ снимается (решение владельца 11.10). Отпуск, поставленный в самих
 * «Отпусках», запись дня не трогает: она прячется под отсутствием («Был назначен: …») и
 * оживает, когда отпуск удалят. Тот же результат обязан давать и путь из формы — иначе
 * вернуть назначение могла бы только плашка «Отменить», которой после перезагрузки уже нет.
 * Меняется только заметка, и только если её вписали: в дне с назначением она заменяет его
 * заметку, в дне без назначения ложится записью «только заметка» (без текста такие дни
 * очищаются, как раньше). `restore` — что было в изменённых днях до этого: «Отменить» вернёт.
 *
 * Порядок: всё, что может отказать, — до первой записи. Пересечение проверяем
 * по ВСЕМ отрезкам сразу: иначе отпуск на пн–вт уже лежал бы в базе, когда
 * четверг отказал, и повтор упирался бы в него же. Живые записи читаем тогда же
 * — сбой чтения после создания отпуска оставил бы его без пути назад.
 */
export async function setCourierLeave(input: {
  employeeId: string;
  dates: string[];
  leaveType: "vacation" | "unpaid";
  note?: string;
}): Promise<{ leaveIds: string[]; restore: CourierRestore[] }> {
  const session = await requirePlanEdit();
  refuseProvider(session);
  const orgId = session.organization.id;
  const dates = cleanDates(input.dates);
  const leaveType = input.leaveType;
  if (!LEAVE_TYPES.includes(leaveType)) throw new ActionError("error");
  const note = cleanNote(input.note);
  // Только сегодня и вперёд (решение П3): прошедший день отпуска ставят в
  // «Отпусках» — там видно, что месяц уже выгружен в «Рабочем времени».
  const today = todayIn(session.organization.timezone);
  if (dates.some((d) => d < today)) throw new ActionError("errLeavePastHere");

  const supabase = await createClient();
  const employeeId = await ownedEmployeeId(supabase, input.employeeId, orgId);
  const runs = consecutiveRuns(dates);
  const [stored] = await Promise.all([
    liveEntries(supabase, orgId, employeeId, dates),
    // Один отрезок проверит сам `createLeaveRow` — до своей вставки, второй запрос не нужен.
    ...(runs.length > 1
      ? runs.map((run) => assertNoLeaveOverlap(supabase, orgId, employeeId, run[0], run[run.length - 1]))
      : []),
  ]);
  const placed = stored.filter((e) => e.kind !== "note");
  const placedDates = new Set(placed.map((e) => e.date));
  const notes = stored.filter((e) => e.kind === "note");
  // Назначения, у которых меняется заметка; без вписанной заметки не трогаем ни одного.
  const renoted = note ? placed.filter((e) => e.note !== note) : [];
  const kept = keepWithNote(renoted.map((e) => ({ stored: e, note })));
  const free = dates.filter((d) => !placedDates.has(d));
  // Что «Отменить» вернёт: прежние заметки назначений и прежние записи «только заметка».
  const restore = [...renoted, ...notes].sort((a, b) => a.date.localeCompare(b.date));

  const leaveIds: string[] = [];
  try {
    for (const run of runs) {
      leaveIds.push(
        await createLeaveRow(supabase, session, {
          employee_id: employeeId,
          leave_type: leaveType,
          starts_on: run[0],
          ends_on: run[run.length - 1],
          status: "approved",
          // Заметка формы живёт в одном месте — в записи дня (ниже): копия в
          // отпуске разошлась бы с ней при первой же правке заметки в плане.
          note: "",
          source: "courier_plan",
        }),
      );
    }
    await writeGroups(supabase, orgId, employeeId, kept);
    // В днях без назначения заметка при отпуске хранится записью «только заметка»; без неё
    // прежняя заметка таких дней снимается. Нечего писать и нечего снимать — базу не зовём.
    if (free.length && (note || notes.length)) {
      await writeDays(supabase, orgId, employeeId, free, note ? { kind: "note", tourId: null, placeOrgId: null, label: "", note } : null);
    }
  } catch (e) {
    // Гонка или сбой посреди записи: созданные этим вызовом отпуска убираем,
    // иначе человек видит «не сохранилось», а повтор отвечает «на эти дни уже есть».
    if (leaveIds.length) {
      try {
        const { removed, unlogged } = await deleteCourierLeaves(supabase, session, employeeId, leaveIds);
        // Ноль или меньше строк без ошибки — отказ политики: отпуска остались в базе,
        // а человеку уйдёт «не сохранилось». Их id — единственный след для разбора.
        const left = leaveIds.filter((id) => !removed.includes(id));
        if (left.length) console.error("[courier-plan] leave rollback left leaves in place:", left.join(", "));
        if (unlogged.length) console.error("[courier-plan] leave rollback not in audit log:", unlogged.join(", "));
      } catch (rollbackError) {
        console.error("[courier-plan] leave rollback failed, leaves in place:", leaveIds.join(", "), rollbackError);
      }
    }
    // Всегда, а не только после отката: отказ мог прийти от гонки (отпуск успели
    // поставить в «Отпусках»), и оба экрана должны показать, что в базе на самом деле.
    revalidatePath("/tourenplanung");
    revalidatePath("/scheduling");
    throw e;
  }

  recomputeKmLater(session, dates);
  revalidatePath("/tourenplanung");
  revalidatePath("/scheduling");
  return { leaveIds, restore };
}

/**
 * «Отменить» в плашке после отпуска из формы: удалить отпуск и вернуть заметки дней,
 * как были. Назначение, которое отпуск оставил на месте, отмена не снимает никогда: в
 * таком дне возвращается только заметка, а вид, тур и место — те, что стоят в базе.
 * Запросу не верим ни в чём, кроме идентификаторов:
 *   • отпуска перечитываются — своя локация, этот сотрудник, поставлены самим
 *     вызывающим, Urlaub или unbezahlt, в сумме не больше недели (длиннее форма
 *     курьера не ставит, а трёхнедельный отпуск из «Отпусков» или отпуск,
 *     поставленный коллегой, этим путём удалять нельзя);
 *   • возвращаемые записи — только на дни этих отпусков и через ту же проверку,
 *     что у `setCourierDays`: подписи считает сервер;
 *   • всё это — ДО удаления: плохой запрос не оставляет полусделанного.
 */
export async function undoCourierLeave(input: {
  employeeId: string;
  leaveIds: string[];
  restore: CourierRestore[];
}): Promise<void> {
  const session = await requirePlanEdit();
  refuseProvider(session);
  const orgId = session.organization.id;
  const rawIds: unknown = input.leaveIds;
  if (!Array.isArray(rawIds) || !rawIds.length || rawIds.length > MAX_DAYS) throw new ActionError("error");
  if (!rawIds.every((id) => typeof id === "string" && id)) throw new ActionError("error");
  const leaveIds = [...new Set(rawIds as string[])];
  const rawRestore: unknown = input.restore;
  if (!Array.isArray(rawRestore) || rawRestore.length > MAX_DAYS) throw new ActionError("error");
  const asked = rawRestore as Partial<CourierRestore>[];
  if (!asked.every((r) => r && typeof r === "object" && isIsoDate(r.date))) throw new ActionError("error");
  if (new Set(asked.map((r) => r.date)).size !== asked.length) throw new ActionError("error");

  const supabase = await createClient();
  const employeeId = await ownedEmployeeId(supabase, input.employeeId, orgId);

  const { data: found, error: readError } = await supabase
    .from("leaves")
    .select("id, leave_type, starts_on, ends_on")
    .eq("organization_id", orgId)
    .eq("employee_id", employeeId)
    // «Отменить» — это «верни моё только что сделанное», а не второй способ удалять отпуска.
    .eq("created_by", session.userId)
    .in("id", leaveIds)
    .limit(leaveIds.length);
  if (readError) throw new ActionError(explainDbError(readError));
  const leaves = (found ?? []) as { id: string; leave_type: string; starts_on: string; ends_on: string }[];
  // Отпуск уже убрали в «Отпусках», он не этого человека или поставлен не тобой — показать актуальное.
  if (leaves.length !== leaveIds.length) throw new ActionError("errRecordGone");
  const leaveDays: string[] = [];
  for (const leave of leaves) {
    if (!(LEAVE_TYPES as readonly string[]).includes(leave.leave_type)) throw new ActionError("errNoRightsHere");
    for (let d = leave.starts_on; d <= leave.ends_on; d = addDays(d, 1)) {
      leaveDays.push(d);
      if (leaveDays.length > MAX_DAYS) throw new ActionError("errNoRightsHere");
    }
  }
  if (!asked.every((r) => leaveDays.includes(r.date as string))) throw new ActionError("error");

  // Что стоит в днях отпуска сейчас — до удаления: от этого зависит, что можно трогать.
  const current = new Map((await liveEntries(supabase, orgId, employeeId, leaveDays)).map((e) => [e.date, e]));
  const restore: { date: string; entry: EntryValues }[] = [];
  const renote: { stored: CourierRestore; note: string }[] = [];
  for (const r of asked) {
    const standing = current.get(r.date as string);
    if (standing && standing.kind !== "note") {
      // Назначение на месте: из запроса берётся одна заметка, остальное — строка базы.
      const note = cleanNote(r.note);
      if (standing.note !== note) renote.push({ stored: standing, note });
      continue;
    }
    // В дне назначения нет: возвращается только заметка. Отпуск назначений не снимает (решение
    // владельца 11.10), так что возвращать назначение серверу нечему: раз его нет, его убрал
    // человек — и запрос клиента его не воскрешает (ни снятое коллегой, ни тур из архива).
    if (r.kind !== "note") continue;
    const entry = await resolveEntry(
      supabase,
      session,
      { kind: r.kind, tourId: r.tourId, placeOrgId: r.placeOrgId, placeLabel: r.label, note: r.note },
      true,
    );
    // Строки «только заметка» без заметки не бывает — такой нечего возвращать.
    if (entry.kind === "note" && !entry.note) throw new ActionError("error");
    restore.push({ date: r.date as string, entry });
  }
  restore.push(...keepWithNote(renote));

  const { removed, unlogged } = await deleteCourierLeaves(supabase, session, employeeId, leaveIds);
  // Ноль строк без ошибки — отказ политики: отпуск на месте, план не трогаем.
  if (!removed.length) throw new ActionError("errNoRightsHere");
  recomputeKmLater(session, leaveDays);
  // Сразу после удаления: если возврат назначения ниже сорвётся, экраны всё равно
  // покажут, что отпуска уже нет.
  revalidatePath("/tourenplanung");
  revalidatePath("/scheduling");

  // Заметку, записанную вместе с отпуском в день без прежней записи, убираем: без отпуска она
  // осталась бы в листе сама по себе. Только записи «только заметка» — назначение, оставленное
  // отпуском на месте, отмена не снимает, упомянут его день в запросе или нет.
  const asksFor = new Set(asked.map((r) => r.date as string));
  const cleared = leaveDays.filter((d) => !asksFor.has(d) && current.get(d)?.kind === "note");
  if (cleared.length) await writeDays(supabase, orgId, employeeId, cleared, null);
  await writeGroups(supabase, orgId, employeeId, restore);
  // Журнал не принял событие об удалении. Назначение уже возвращено — бросать его
  // посреди было нельзя, — но и «успех» здесь был бы потерей записи без следа для
  // человека: говорим прямо, что отпуск отменён, а в журнале этого нет.
  if (unlogged.length) throw new ActionError("errLeaveUndoNotLogged");
}
