// src/lib/actions/fines.ts — штрафы (Bußgeld), раздел «ДТП и штрафы».
//
// Письмо из органа приходит на фирму и называет номер машины. Дальше по этой
// записи идут ответ органу (Anhörungsbogen), оплата, удержание из зарплаты и
// разговор с человеком — поэтому здесь важнее обычного, чтобы отказ объяснялся
// словами, а «сохранил» означало «сохранилось».
//
// Три правила, которые держат этот файл:
//   • статус НЕ хранится — он выводится из дат (`fineStatus`, спек § 4.1);
//     хранить его рядом с датами значит однажды получить «оплачен» без даты;
//   • ошибочный штраф ПОМЕЧАЕТСЯ, а не стирается: оплаченный штраф — расход
//     фирмы, отправленный Anhörungsbogen — факт переписки с органом;
//   • всё, от чего зависит логика, проверяется по числу строк: отказ RLS даёт
//     ноль строк БЕЗ ошибки, и «сохранили» без сохранения — худший отказ из всех.
"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { explainDbError } from "./explain-error";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import { assertUploadedObject, cleanFileName, removeUploadedObject } from "@/lib/storage/uploaded-object-server";
import { parseAmount } from "@/lib/insurance/amount";
import { recordAuditEvent } from "@/lib/audit/log";
import { trackAction } from "@/lib/activity/track-server";
import { todayIn } from "@/lib/i18n/datetime";
import { dateOrNull, driverSourceOf, momentToUtcIso } from "@/lib/incidents/form-input";
import {
  assertOwnEmployee,
  assertOwnVehicle,
  incidentsOrgIds,
  requireIncidentsEdit,
  requireIncidentsRead,
  suggestDriverAt,
} from "@/lib/incidents/lookup-server";
import type { DriverSuggestionResult } from "@/lib/incidents/suggest";
import type { FineDriverSource, FineKind, FineStatusDateField } from "@/types/database";

const MAX_NOTE = 2000;
const MAX_TEXT = 200;
const MAX_PLATE = 32;
const MAX_DRIVER_NAME = 120;
const KINDS: FineKind[] = ["speed", "parking", "phone", "distance", "red_light", "other"];
const STATUS_FIELDS: FineStatusDateField[] = ["forwarded_on", "paid_on", "appealed_on"];
const DRIVER_SOURCES: FineDriverSource[] = ["plan", "assignment", "current", "manual"];

/** Поля постановления из формы. Пустое остаётся пустым — выдумывать нечего. */
/**
 * Сырой текст Postgres наружу не отдаём (L, 27.09): в прод-сборке Next всё равно
 * стёр бы `message`, и человек видел «Ошибка»; в dev утекала бы схема. Коды стражей
 * 162 доносим как есть — у них свои объяснения в словаре, остальное через
 * `explainDbError` (даты, права, связи), текст — в лог сервера.
 */
function throwFineDbError(message: string): never {
  for (const code of ["fine_has_outcome", "fine_has_files"]) {
    if (message.includes(code)) throw new ActionError(code);
  }
  console.error("[fines] db:", message);
  throw new ActionError(explainDbError({ message }));
}

function fineFields(form: FormData, orgId: string, tz: string) {
  const text = (name: string) => String(form.get(name) ?? "").trim();
  const kind = text("kind") as FineKind;
  if (!KINDS.includes(kind)) throw new ActionError("invalid_kind");
  // Машина из парка ИЛИ номер по письму: чужая машина (не из парка) тоже штраф
  // фирмы — письмо пришло на неё (спек § 7.1). Нет ни того, ни другого — отказ.
  const vehicleId = text("vehicle_id") || null;
  const plateText = text("plate_text").slice(0, MAX_PLATE);
  if (!vehicleId && !plateText) throw new ActionError("vehicle_or_plate_required");

  const speedRaw = text("speed_excess_kmh");
  let speed: number | null = null;
  if (speedRaw) {
    speed = /^\d+$/.test(speedRaw) ? Number.parseInt(speedRaw, 10) : NaN;
    if (!Number.isInteger(speed) || speed <= 0) throw new ActionError("invalid_speed");
  }
  const secondaryRaw = text("secondary_kind");
  let secondary: FineKind | null = null;
  if (secondaryRaw) {
    if (!KINDS.includes(secondaryRaw as FineKind)) throw new ActionError("invalid_kind");
    if (secondaryRaw === kind) throw new ActionError("secondary_kind_same");
    secondary = secondaryRaw as FineKind;
  }

  return {
    organization_id: orgId,
    vehicle_id: vehicleId,
    plate_text: plateText,
    location: text("location").slice(0, MAX_TEXT),
    speed_excess_kmh: speed,
    secondary_kind: secondary,
    occurred_at: momentToUtcIso(text("occurred_at"), tz),
    kind,
    amount: parseAmount(text("amount")),
    authority: text("authority").slice(0, MAX_TEXT),
    case_number: text("case_number").slice(0, MAX_TEXT),
    received_on: dateOrNull(text("received_on")),
    // Срок из письма. Пусто — норма: у Halterhaftung ответа не бывает (спек § 3.3).
    hearing_due_on: dateOrNull(text("hearing_due_on")),
    payment_due_on: dateOrNull(text("payment_due_on")),
    note: text("note").slice(0, MAX_NOTE),
  };
}

/**
 * Пересбор экранов, на которых видно этот штраф.
 *
 * Карточки водителей — поимённо, а не одним `/employees`: лента истории человека
 * с 20.09 показывает его штрафы, а `revalidatePath("/employees")` обновляет
 * только список. Без этого карточка остаётся в клиентском кэше роутера старой, и
 * оплаченный штраф ещё висит «не оплачен» у того, кто только что его закрыл.
 * Водителей может быть двое: при смене человека устаревают обе карточки.
 */
function revalidateFine(id: string, vehicleId: string | null | undefined, ...driverIds: (string | null)[]) {
  revalidatePath("/incidents/fines");
  revalidatePath(`/incidents/fines/${id}`);
  revalidatePath("/incidents/fines/by-driver");
  if (vehicleId) revalidatePath(`/fleet/${vehicleId}`);
  for (const driverId of new Set(driverIds.filter(Boolean))) {
    revalidatePath(`/employees/${driverId}`);
  }
}

export async function createFine(form: FormData): Promise<string> {
  const session = await requireIncidentsEdit();
  const orgId = session.organization.id;
  const values = fineFields(form, orgId, session.organization.timezone);
  if (values.vehicle_id) await assertOwnVehicle(await incidentsOrgIds(session), values.vehicle_id);

  const driverId = String(form.get("driver_id") ?? "").trim() || null;
  const unresolved = String(form.get("driver_unresolved") ?? "") === "1";
  // «Не установлен» и названный водитель исключают друг друга — то же правило
  // стоит check-constraint'ом в базе, но человеку объяснить должны мы.
  if (driverId && unresolved) throw new ActionError("driver_conflict");
  if (driverId) await assertOwnEmployee(await incidentsOrgIds(session), driverId);
  const source = driverId ? driverSourceOf(form) : null;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("fines")
    .insert({
      ...values,
      // Имя водителя «по письму» — только при заведении: правка его не трогает,
      // иначе перенесённое имя затёрлось бы пустым полем формы.
      driver_name: String(form.get("driver_name") ?? "").trim().slice(0, MAX_DRIVER_NAME),
      driver_id: driverId,
      driver_source: source,
      driver_unresolved: unresolved,
      created_by: session.userId,
    })
    .select("id");
  if (error) throwFineDbError(error.message);
  const id = data?.[0]?.id as string | undefined;
  if (!id) throw new ActionError("notSaved");
  await trackAction(session, "createFine", "ok");
  revalidatePath("/incidents/fines");
  if (values.vehicle_id) revalidatePath(`/fleet/${values.vehicle_id}`);
  // Карточка названного водителя устарела в ту же секунду: в его ленте истории
  // появилась строка, которой там не было.
  if (driverId) revalidatePath(`/employees/${driverId}`);
  return id;
}

export async function updateFine(id: string, form: FormData) {
  const session = await requireIncidentsEdit();
  const orgId = session.organization.id;
  const values = fineFields(form, orgId, session.organization.timezone);
  if (values.vehicle_id) await assertOwnVehicle(await incidentsOrgIds(session), values.vehicle_id);
  const supabase = await createClient();

  const { data: before } = await supabase
    .from("fines")
    .select("vehicle_id, forwarded_on, paid_on, voided_at, amount, driver_id, import_run_id, kind, secondary_kind")
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!before) throw new ActionError("fine_not_found");
  if (before.voided_at) throw new ActionError("fine_voided");
  // Оплаченный штраф без суммы не бывает (§ 7.3, как в setFineStatusDate): правка формы
  // с пустым полем «Сумма» молча превратила бы «оплачен 35 €» в «оплачен, суммы нет».
  if (before.paid_on && values.amount == null) throw new ActionError("amount_required_to_pay");
  // Не та машина правится, пока ответ органу не ушёл (спек § 7): после отправки
  // Anhörungsbogen смена машины рассинхронила бы переписку с записью.
  // Замок — только для заведённых вручную и только на смену УЖЕ привязанной
  // машины: перенесённый штраф (import_run_id) мог привязаться неверно, а
  // привязка к пустому месту ничего не рассинхронизирует.
  if (
    !before.import_run_id &&
    before.vehicle_id &&
    before.vehicle_id !== values.vehicle_id &&
    before.forwarded_on
  ) {
    throw new ActionError("vehicle_locked");
  }

  const { data, error } = await supabase
    .from("fines")
    .update(values)
    .eq("id", id)
    .eq("organization_id", orgId)
    // Между чтением и записью соседняя вкладка могла пометить штраф ошибочным (L, 27.09).
    .is("voided_at", null)
    .select("id");
  if (error) throwFineDbError(error.message);
  if (!data?.length) throw new ActionError("fine_not_found");

  // Сумма меняется законно (35 € превращаются в 60 € с пошлинами) — прежнюю
  // кладём в журнал. Имён и сумм ПО ЛЮДЯМ в payload нет: audit_log читает любой
  // член фирмы (116:141). Сумма самого штрафа — свойство постановления, не человека.
  if (Number(before.amount ?? 0) !== Number(values.amount ?? 0)) {
    await recordAuditEvent({
      organizationId: orgId,
      actorId: session.userId,
      entityType: "fine",
      entityId: id,
      action: "fine_amount_changed",
      payload: { amount_before: before.amount },
    });
  }
  await trackAction(session, "updateFine", "ok");
  revalidateFine(id, values.vehicle_id, before.driver_id as string | null);
  // Прежняя машина тоже устарела, если штраф переехал.
  if (before.vehicle_id && before.vehicle_id !== values.vehicle_id) {
    revalidatePath(`/fleet/${before.vehicle_id}`);
  }
}

/** Подсказка для формы: отдельный экшен, чтобы экран не ходил за ней целиком. */
export async function suggestFineDriver(
  vehicleId: string,
  occurredAt: string,
): Promise<DriverSuggestionResult> {
  const session = await requireIncidentsRead();
  // Тот же перевод локальной минуты в UTC, что и при сохранении. Иначе подсказка
  // и запись расходились бы на сутки в разные стороны у одного и того же ввода:
  // экран спросил бы план на 13-е, а сохранил нарушение 12-го.
  const at = momentToUtcIso(occurredAt, session.organization.timezone);
  return suggestDriverAt(session, vehicleId, at);
}

export async function setFineDriver(
  id: string,
  employeeId: string | null,
  unresolved: boolean,
  source: FineDriverSource = "manual",
) {
  const session = await requireIncidentsEdit();
  const orgId = session.organization.id;
  if (employeeId && unresolved) throw new ActionError("driver_conflict");
  // Источник приходит из браузера вместе с выбором: чужое значение не прошло бы
  // check-constraint, и человек увидел бы «Ошибка» вместо понятного отказа.
  if (employeeId && !DRIVER_SOURCES.includes(source)) throw new ActionError("invalid_field");
  if (employeeId) await assertOwnEmployee(await incidentsOrgIds(session), employeeId);
  const supabase = await createClient();
  // Прежний водитель нужен ради его карточки: штраф уезжает из ЕГО ленты
  // истории, и без пересбора она показывала бы чужой штраф ещё долго.
  const { data: before } = await supabase
    .from("fines")
    .select("driver_id")
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();
  const { data, error } = await supabase
    .from("fines")
    .update({
      driver_id: employeeId,
      driver_source: employeeId ? source : null,
      driver_unresolved: unresolved,
      // driver_name (имя по письму) намеренно не пишем: остаётся как было.
    })
    .eq("id", id)
    .eq("organization_id", orgId)
    .is("voided_at", null)
    .select("id, vehicle_id");
  if (error) throwFineDbError(error.message);
  if (!data?.length) throw new ActionError("fine_not_found");
  await trackAction(session, "setFineDriver", "ok");
  revalidateFine(id, data[0].vehicle_id as string | null, employeeId, (before?.driver_id as string | null) ?? null);
  revalidatePath("/employees");
}

/**
 * Дата исхода кнопкой; `null` — очистка (кнопка отменяется).
 *
 * Проверки (находка B3): не в будущем и не раньше момента нарушения — второе ловит
 * опечатку года, из-за которой штраф уезжает на десять лет назад и выпадает из всех
 * периодов. Очистка пишет прежнее значение в журнал: «даты не было никогда» —
 * худший вид потери, её нечем опровергнуть.
 *
 * `appealed_on` вместе с `paid_on` НЕ блокируем: обжаловали, проиграли, заплатили —
 * законный путь.
 */
export async function setFineStatusDate(
  id: string,
  field: FineStatusDateField,
  value: string | null,
) {
  const session = await requireIncidentsEdit();
  if (!STATUS_FIELDS.includes(field)) throw new ActionError("invalid_field");
  const orgId = session.organization.id;
  const supabase = await createClient();

  const { data: before } = await supabase
    .from("fines")
    .select(`id, vehicle_id, driver_id, occurred_at, voided_at, amount, estimated_dates, ${field}`)
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!before) throw new ActionError("fine_not_found");
  if (before.voided_at) throw new ActionError("fine_voided");

  const date = value === null ? null : dateOrNull(value);
  // «Оплачен» без суммы — штраф закрыт, а расход фирмы неизвестен.
  if (field === "paid_on" && date && (before as { amount: number | null }).amount == null) {
    throw new ActionError("amount_required_to_pay");
  }
  if (date) {
    const tz = session.organization.timezone;
    // «Сегодня» — в поясе фирмы: в 00:30 по Берлину UTC ещё вчера, и дата оплаты,
    // поставленная кнопкой, отказывалась бы как «в будущем».
    if (date > todayIn(tz)) throw new ActionError("date_in_future");
    const occurredDay = todayIn(tz, new Date(before.occurred_at as string));
    if (date < occurredDay) throw new ActionError("date_before_offence");
  }

  const { data, error } = await supabase
    .from("fines")
    // Поставленная или снятая вручную дата больше не «примерная» (из импорта).
    .update({
      [field]: date,
      estimated_dates: (((before as { estimated_dates?: string[] | null }).estimated_dates) ?? []).filter(
        (d) => d !== field,
      ),
    })
    .eq("id", id)
    .eq("organization_id", orgId)
    .is("voided_at", null)
    .select("id");
  if (error) throwFineDbError(error.message);
  if (!data?.length) throw new ActionError("fine_not_found");

  if (date === null) {
    await recordAuditEvent({
      organizationId: orgId,
      actorId: session.userId,
      entityType: "fine",
      entityId: id,
      action: "fine_status_cleared",
      payload: { field, previous: (before as Record<string, unknown>)[field] ?? null },
    });
  }
  await trackAction(session, "setFineStatusDate", "ok");
  revalidateFine(id, before.vehicle_id as string | null, before.driver_id as string | null);
}

/**
 * Взыскание с водителя. Сумма живёт только вместе с самой отметкой: снятая
 * галочка обнуляет и сумму — то же правило стоит check-constraint'ом в базе
 * (`fines_charged_amount`), и «взыскано 0 €» без взыскания не появится.
 */
export async function setFineCharge(id: string, form: FormData) {
  const session = await requireIncidentsEdit();
  const orgId = session.organization.id;
  const charged = String(form.get("charged_to_driver") ?? "") === "1";
  const amount = charged ? parseAmount(String(form.get("charged_amount") ?? "")) : null;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("fines")
    .update({ charged_to_driver: charged, charged_amount: amount })
    .eq("id", id)
    .eq("organization_id", orgId)
    .is("voided_at", null)
    .select("id, vehicle_id, driver_id");
  if (error) throwFineDbError(error.message);
  if (!data?.length) throw new ActionError("fine_not_found");
  await trackAction(session, "setFineCharge", "ok");
  revalidateFine(id, data[0].vehicle_id as string | null, data[0].driver_id as string | null);
}

/**
 * История ↔ работа (276). Перенесённое дело можно вернуть в работу (старый
 * долг, который всё же надо закрыть) и наоборот. Правка двигает updated_at —
 * откат загрузки такую строку аннулирует, а не удалит: её трогали.
 */
export async function setFineHistory(id: string, history: boolean) {
  const session = await requireIncidentsEdit();
  const orgId = session.organization.id;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("fines")
    .update({ is_history: history })
    .eq("id", id)
    .eq("organization_id", orgId)
    .select("id, vehicle_id, driver_id");
  if (error) throwFineDbError(error.message);
  if (!data?.length) throw new ActionError("fine_not_found");
  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "fine",
    entityId: id,
    action: history ? "fine_history_on" : "fine_history_off",
    payload: {}, // ни сумм, ни имён: журнал читает любой член фирмы
  });
  await trackAction(session, "setFineHistory", "ok");
  revalidateFine(id, data[0].vehicle_id as string | null, data[0].driver_id as string | null);
  revalidatePath("/incidents");
}

/** Ошибочный штраф помечается, а не живёт вечно и не стирается (находка A6). */
export async function voidFine(id: string, reason: string) {
  const session = await requireIncidentsEdit();
  const orgId = session.organization.id;
  const text = reason.trim().slice(0, MAX_NOTE);
  // Пометка без причины — то же молчаливое стирание: через полгода никто не
  // вспомнит, почему штраф исключён из счётчиков.
  if (!text) throw new ActionError("reason_required");
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("fines")
    .update({ voided_at: new Date().toISOString(), voided_by: session.userId, void_reason: text })
    .eq("id", id)
    .eq("organization_id", orgId)
    .is("voided_at", null)
    .select("id, vehicle_id, driver_id");
  if (error) throwFineDbError(error.message);
  if (!data?.length) throw new ActionError("fine_not_found");
  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "fine",
    entityId: id,
    action: "fine_voided",
    payload: {}, // причина лежит в строке, журнал читают все
  });
  await trackAction(session, "voidFine", "ok");
  revalidateFine(id, data[0].vehicle_id as string | null, data[0].driver_id as string | null);
}

/**
 * Снять пометку «ошибочный» — обратный путь у необратимого на вид действия.
 *
 * Пометку ставят с телефона и по чужой подсказке («этот штраф не наш»), а через
 * час выясняется, что наш. До 20.09 выхода из этого состояния не было вовсе:
 * штраф навсегда выпадал из счётчиков, и завести его заново значило потерять
 * файлы, даты исхода и переписку.
 *
 * Стирания нет и здесь: в журнале остаются обе отметки — и пометка, и её снятие,
 * — поэтому «кто и когда исключил штраф из счётчиков» по-прежнему отвечаемо.
 * Причина (`void_reason`) уходит вместе с пометкой: держать её у живого штрафа
 * значит объяснять словами «ошибочный» то, что ошибочным больше не считается.
 */
export async function unvoidFine(id: string) {
  const session = await requireIncidentsEdit();
  const orgId = session.organization.id;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("fines")
    .update({ voided_at: null, voided_by: null, void_reason: null })
    .eq("id", id)
    .eq("organization_id", orgId)
    // Только помеченный: ноль строк на живом штрафе — это «нечего возвращать», и
    // человек должен прочитать причину, а не нажимать ещё раз.
    .not("voided_at", "is", null)
    .select("id, vehicle_id, driver_id");
  if (error) throwFineDbError(error.message);
  if (!data?.length) throw new ActionError("fine_not_voided");
  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "fine",
    entityId: id,
    action: "fine_unvoided",
    payload: {}, // ни сумм, ни имён: журнал читает любой член фирмы
  });
  await trackAction(session, "unvoidFine", "ok");
  revalidateFine(id, data[0].vehicle_id as string | null, data[0].driver_id as string | null);
}

/** Удаление — только у записи без файлов и без единой даты исхода (страж в 162). */
export async function deleteFine(id: string) {
  const session = await requireIncidentsEdit();
  const orgId = session.organization.id;
  const supabase = await createClient();
  const { data: row } = await supabase
    .from("fines")
    .select("vehicle_id, driver_id")
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!row) throw new ActionError("fine_not_found");
  const { data, error } = await supabase
    .from("fines")
    .delete()
    .eq("id", id)
    .eq("organization_id", orgId)
    .select("id");
  if (error) {
    // Страж БД говорит кодом — доносим его как есть, а не «ошибка»: причина
    // простая и поправимая, и человек должен прочитать её, а не гадать.
    if (error.message.includes("fine_has_outcome")) throw new ActionError("fine_has_outcome");
    if (error.message.includes("fine_has_files")) throw new ActionError("fine_has_files");
    throwFineDbError(error.message);
  }
  if (!data?.length) throw new ActionError("fine_not_found");
  await trackAction(session, "deleteFine", "ok");
  revalidateFine(id, row.vehicle_id as string | null, row.driver_id as string | null);
}

/** Скан постановления, Anhörungsbogen, ответ органа — несколько на штраф. */
export async function addFineFile(fineId: string, form: FormData) {
  const session = await requireIncidentsEdit();
  const orgId = session.organization.id;
  const supabase = await createClient();

  // Файл уже в бакете: браузер кладёт его сам (`direct-upload.ts`) — у server
  // action лимит тела 2 МБ, а снимок письма с телефона и PDF тяжелее. Сюда
  // приходит путь; он обязан лежать в папке ЭТОГО штрафа своей организации.
  // Второй сегмент `incidents` — по нему политика бакета и отличает эти файлы
  // от общего documents: Bußgeldbescheid несёт имя водителя и фото с камеры, и
  // читать его вправе только модуль (162).
  const path = String(form.get("file_path") ?? "").trim();
  if (!path) throw new ActionError("no_file");

  const { data: own } = await supabase
    .from("fines")
    .select("id")
    .eq("id", fineId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!own) throw new ActionError("fine_not_found");

  await assertUploadedObject(path, `${orgId}/incidents/fines/${fineId}/`);

  const title = String(form.get("title") ?? "").trim() || cleanFileName(form.get("file_name"));
  const { error } = await supabase.from("fine_files").insert({
    organization_id: orgId,
    fine_id: fineId,
    file_path: path,
    title: title.slice(0, MAX_TEXT),
    created_by: session.userId,
  });
  if (error) {
    // Строки не будет — значит файл в приватном бакете уже никто не найдёт и не
    // удалит: в самом бакете удаление разрешено только админу организации (008).
    // Прибираем служебным ключом сразу (путь сверен выше).
    await removeUploadedObject(path);
    throwFineDbError(error.message);
  }
  await trackAction(session, "addFineFile", "ok");
  revalidatePath(`/incidents/fines/${fineId}`);
}

/**
 * Удаление файла — СЛУЖЕБНЫМ КЛЮЧОМ после гарда (спек § 3.4).
 *
 * В бакете удалять вправе только администратор организации (008). У человека с
 * incidents: edit, но без админства, удаление пользовательским клиентом дало бы ноль
 * строк БЕЗ ОШИБКИ: строка fine_files исчезла бы, а файл остался в приватном
 * хранилище навсегда — и без строки его уже никто не найдёт. Право на действие
 * проверено выше, поэтому служебный ключ здесь не расширяет доступ, а доводит до
 * конца уже разрешённое (тот же приём, что в `personnel/release-server.ts`).
 */
export async function deleteFineFile(id: string, fineId: string) {
  const session = await requireIncidentsEdit();
  const orgId = session.organization.id;
  const supabase = await createClient();
  const { data: row } = await supabase
    .from("fine_files")
    .select("file_path")
    .eq("id", id)
    .eq("organization_id", orgId)
    .eq("fine_id", fineId)
    .maybeSingle();
  if (!row) throw new ActionError("notFound");

  // Сначала файл, потом ссылка на него: откажет бакет — строка останется на месте и
  // человек увидит ошибку. В обратном порядке файл осиротел бы навсегда.
  if (row.file_path) {
    const { error: rmErr } = await createAdminClient()
      .storage.from(STORAGE_BUCKETS.documents)
      .remove([row.file_path]);
    if (rmErr) {
      console.error("[fines] storage remove:", rmErr.message);
      throw new ActionError("storage_remove_failed");
    }
  }
  const { data, error } = await supabase
    .from("fine_files")
    .delete()
    .eq("id", id)
    .eq("organization_id", orgId)
    .select("id");
  if (error) throwFineDbError(error.message);
  if (!data?.length) throw new ActionError("notFound");
  await trackAction(session, "deleteFineFile", "ok");
  revalidatePath(`/incidents/fines/${fineId}`);
}

// Машины и люди для экранов раздела берутся напрямую из
// `@/lib/incidents/lookup-server`: ре-экспорт отсюда сделал бы из служебного
// чтения ещё один публичный server action, а нужен он только серверным
// компонентам, у которых свой гард уже есть.
