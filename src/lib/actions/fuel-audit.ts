// src/lib/actions/fuel-audit.ts — разбор находок аудита топлива, пороги правил и пересчёт
// по кнопке (158). Гард: модуль 'fuel', запись (canEditModule — права и биллинг вместе).
// Второй слой — RLS 158 и два стража:
//   • fuel_audit_findings_guard_update — сессия человека меняет ТОЛЬКО статус, заметку и
//     подпись, причём подпись обязана быть своей (`status_by = auth.uid()`);
//   • fuel_audit_settings_guard_update — строка порогов не переезжает между организациями.
// Клиенту уходят только i18n-коды; сырой текст БД — в лог сервера.
//
// ПОЧЕМУ ПОДПИСЬ НЕ ПРИХОДИТ ОТ КЛИЕНТА. `status_by` ставится из сессии и никогда из
// входных данных: запись означает «я это смотрел», и чужая фамилия в карточке находки
// всплыла бы уже в споре, когда поздно. Страж 158 то же самое проверяет в базе — здесь
// второй слой, а не дубль ради симметрии.
"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { todayIn } from "@/lib/i18n/datetime";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, type OrgSessionContext } from "@/lib/auth/session";
import { errorResult, trackAction } from "@/lib/activity/track-server";
import { recordAuditEvent } from "@/lib/audit/log";
import { recomputeFindings, recomputeFindingsQuietly } from "@/lib/fuel-audit/findings-server";
import { recomputeTransactions } from "@/lib/fuel-audit/recompute-server";
import { DEFAULT_AUDIT_SETTINGS, parseStartMonthInput } from "@/lib/fuel-audit/audit-settings";
import { isUuid } from "@/lib/fuel-audit/validate";
import { roundCents } from "@/lib/fuel-audit/normalize";
import { fuelOrgId } from "@/lib/fuel-audit/fuel-org";
import { requireFuelEdit } from "@/lib/fuel-audit/fuel-edit-guard";
import { findingMonth } from "@/lib/fuel-audit/month";
import {
  bindingGate, isVerdict, isVerdictReturn, verdictRefusal, verdictReturnReopens,
} from "@/lib/fuel-audit/month-actions";
import { fillsRefusal } from "@/lib/fuel-audit/month-gate-server";
import { isMonthClosedNow, writeMonthEvents } from "@/lib/fuel-audit/month-journal-server";
import { AUDIT_ASSIGNED_NOTE, assignableIds, inBatch } from "@/lib/fuel-audit/finding-details";
import {
  companyFleetOn,
  loadFindingDetails,
  readFinding,
  readFindingRows,
  requireFuelRead,
  type FindingDetailsView,
} from "@/lib/fuel-audit/finding-details-server";
import { writeVehicleOverride } from "@/lib/fuel-audit/override-server";
import type { FuelAuditFinding, FuelAuditFindingStatus } from "@/types/database";

/** Заметка к находке: объяснение в два-три предложения, а не документ. */
const NOTE_MAX = 500;
/** numeric(6, 2) у порогов: четыре цифры до запятой. */
const DECIMAL_MAX = 9999.99;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;

type Result = { ok: boolean; error?: string };

/** Что о находке нужно, чтобы найти её месяц и подписать событие журнала. */
type ReturnedFinding = {
  id: string;
  rule: string;
  subject_kind: "transaction" | "vehicle_period" | "card_period";
  transaction_id: string | null;
  period_from: string | null;
  details: FuelAuditFinding["details"];
};

/**
 * Решение вернули в «открыто» — если месяц находки сейчас закрыт, в его журнал ложится
 * `reopened` с кодом `verdict_returned` от имени человека (§ 3.6). Зовётся ПОСЛЕ записи
 * статуса: событие без возвращённого решения было бы неправдой.
 *
 * Сбой здесь возврат решения не отменяет и наружу не идёт: возвращённая находка снова в
 * счётчике, а закрытый месяц с хвостами и без события показывается «открыт снова» (§ 3.4).
 */
async function reopenAfterVerdictReturn(session: OrgSessionContext, f: ReturnedFinding): Promise<void> {
  try {
    let occurredLocal: string | null = null;
    if (f.subject_kind === "transaction" && f.transaction_id) {
      const supabase = await createClient();
      const { data, error } = await supabase.from("fuel_transactions").select("occurred_local")
        .eq("id", f.transaction_id).eq("organization_id", fuelOrgId(session)).maybeSingle();
      if (error) console.error("[fuel-audit] verdict return: transaction read:", error.message);
      occurredLocal = typeof data?.occurred_local === "string" ? data.occurred_local : null;
    }
    // Находка по заправке — месяц заправки, по периоду — `period_from`; «не указан бак» к
    // месяцу не относится. Заправка не прочиталась — `period_from` находки лежит в её месяце.
    const month = findingMonth(f, occurredLocal)
      ?? (f.subject_kind === "transaction" && f.period_from ? f.period_from.slice(0, 7) : null);
    if (!month || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return;
    if (!(await isMonthClosedNow(session, month))) return;
    const written = await writeMonthEvents(session, [{
      month, kind: "reopened", reasonCode: "verdict_returned", details: { finding_id: f.id, rule: f.rule },
    }]);
    if (written !== "ok") console.error("[fuel-audit] verdict return: month not reopened in journal:", month, f.id, written);
  } catch (e) {
    console.error("[fuel-audit] verdict return: reopen failed:", f.id, e);
  }
}

/**
 * Решение у находки: «В порядке», «Не та машина», «Нарушение» или «вернуть в открыто»
 * (спек 2026-10-11, § 3.6).
 *
 * Возврат в «открыто» разрешён всегда: разобрали неверно — это чинится, а не остаётся
 * закрытым навсегда. Комментарий обязателен у жёсткой находки при любом решении: «я смотрел»
 * без слов у критичного — не разбор. С 13.11.2026 то же у трёх заметных — «две заправки
 * подряд», «в нерабочий день», «в праздник» (`note-required.ts`); правило читаем из строки
 * базы, а не от клиента. «Не та машина» — только у находки по заправке.
 *
 * Старые значения `checked` и `explained` в базе ещё лежат и читаются как «В порядке», но
 * действие их больше НЕ ПИШЕТ — отказ кодом `findingVerdictNotAllowed`. Тип параметра
 * остаётся широким, пока экран со старыми кнопками не переписан.
 */
export async function setFindingStatus(
  id: string,
  status: FuelAuditFindingStatus,
  note: string,
): Promise<Result> {
  const session = await requireFuelEdit();
  // Находки — общие на фирму (спек 2026-10-06): лежат под головной организацией.
  const orgId = fuelOrgId(session);
  if (!isUuid(id)) return { ok: false, error: "notFound" };
  if (!isVerdict(status)) return { ok: false, error: "findingVerdictNotAllowed" };
  const cleanNote = typeof note === "string" ? note.trim().slice(0, NOTE_MAX) : "";

  const supabase = await createClient();
  // Прежние значения — до записи: событие журнала должно показать, с чего на что. Тяжесть,
  // правило и вид находки — тоже отсюда, а не от клиента: по ним решается, нужен ли комментарий.
  const { data: before, error: readErr } = await supabase.from("fuel_audit_findings")
    .select("id, rule, dedupe_key, status, note, severity, subject_kind, transaction_id, period_from, details, resolved_gone")
    .eq("id", id).eq("organization_id", orgId).maybeSingle();
  if (readErr) {
    console.error("[fuel-audit] finding read:", readErr.message);
    return { ok: false, error: "error" };
  }
  if (!before) return { ok: false, error: "notFound" };
  const refusal = verdictRefusal({
    status, severity: before.severity as string, rule: before.rule as string,
    subjectKind: before.subject_kind as string, note: cleanNote,
  });
  if (refusal) return { ok: false, error: refusal };

  const { data, error } = await supabase.from("fuel_audit_findings").update({
    status,
    note: cleanNote,
    // Подпись — своя и только своя (страж 158). Клиент её не присылает вовсе.
    status_by: session.userId,
    status_at: new Date().toISOString(),
    // Запись — только поверх того статуса, который мы прочитали: между чтением и записью
    // находку мог разобрать коллега или вернуть в «открыто» пересчёт. Иначе событие журнала
    // и «открыт снова» ниже описывали бы переход, которого не было.
  }).eq("id", id).eq("organization_id", orgId).eq("status", before.status as string).select("id");
  if (error) {
    console.error("[fuel-audit] finding status:", error.message);
    await trackAction(session, "setFuelFindingStatus", errorResult(error.code));
    // Коды стража 158 у всех один errcode (42501), различаем по тексту. Сюда попадают
    // только поломки кода — человеку они ничего не объясняют, поэтому общий код.
    return { ok: false, error: "error" };
  }
  // Ноль строк без ошибки: статус успели сменить, находки уже нет — или отказ RLS (право
  // отозвали). Журнал в любом из трёх случаев не пишется.
  if (!data?.length) {
    // Перечитываем, чтобы не соврать о причине: находки нет (или её скрыл RLS) — «не
    // найдена»; она есть, но уже с другим статусом — «изменили, обнови страницу».
    const { data: now, error: nowErr } = await supabase.from("fuel_audit_findings")
      .select("id, status").eq("id", id).eq("organization_id", orgId).maybeSingle();
    if (nowErr) console.error("[fuel-audit] finding re-read:", nowErr.message);
    revalidatePath("/fuel", "layout");
    if (now && now.status !== before.status) return { ok: false, error: "findingChangedMeanwhile" };
    // Статус прежний, а запись не прошла: отказ политики update (право отозвали) — как и
    // раньше, «не найдена».
    return { ok: false, error: "notFound" };
  }

  try {
    await recordAuditEvent({
      // Журнал — в локации, где человек действует: вставку в audit_log RLS пускает только
      // в свою организацию, а человек депо в головной может не состоять.
      organizationId: session.organization.id, actorId: session.userId,
      entityType: "fuel_audit_finding", entityId: id, action: `status_${status}`,
      payload: { rule: before.rule, dedupe_key: before.dedupe_key, from: before.status, to: status, note: cleanNote },
    });
  } catch (e) {
    // Откатить нельзя ПО УСТРОЙСТВУ, а не по лени: страж 158 требует, чтобы при любой правке
    // статуса `status_by` был вызывающим, — вернуть чужую прежнюю подпись невозможно. Сам
    // разбор при этом не теряется: кто и когда лежит на строке (status_by/status_at).
    console.error("[fuel-audit] finding status audit failed (status kept, signed on row):", id, e);
  }

  // Пересчёт находок здесь не нужен: статус — не вход правил. А вот закрытый месяц возврат
  // решения открывает — если находка входит в «осталось N» (подсказка и ушедшая находка
  // счётчик не меняют, и месяц из-за них не открывается).
  if (isVerdictReturn(before.status as FuelAuditFindingStatus, status)
    && verdictReturnReopens({ severity: before.severity as string, resolvedGone: before.resolved_gone === true })) {
    await reopenAfterVerdictReturn(session, {
      id,
      rule: before.rule as string,
      subject_kind: before.subject_kind as ReturnedFinding["subject_kind"],
      transaction_id: (before.transaction_id as string | null) ?? null,
      period_from: (before.period_from as string | null) ?? null,
      details: (before.details as FuelAuditFinding["details"] | null) ?? {},
    });
  }

  await trackAction(session, "setFuelFindingStatus", "ok");
  revalidatePath("/fuel", "layout");
  return { ok: true };
}

/** Пороги правил из формы: числа приходят строками, поэтому принимаем и то и другое. */
export type AuditSettingsInput = {
  a1Hours?: number | string;
  a2TankPercent?: number | string;
  a3MinLiters?: number | string;
  a6From?: string;
  a6To?: string;
  workDays?: (number | string)[];
  plausibleMin?: number | string;
  plausibleMax?: number | string;
  normTolerancePercent?: number | string;
  pMinDays?: number | string;
  pMinKm?: number | string;
  kmTolerancePercent?: number | string;
  groupMinSize?: number | string;
  /** «ГГГГ-ММ» из поля месяца; пусто — аудит с начала данных (§ 3.2). */
  auditStartMonth?: string | null;
  /** false — фирма без счетов Hoyer, шаг «Счета» не показывается. */
  reconcileInvoices?: boolean;
};

/** Пустое поле формы — умолчание кода, а не NULL: колонки not null, а строка пишется целиком. */
function omitted(value: unknown): boolean {
  return value === undefined || value === null || (typeof value === "string" && value.trim() === "");
}

function num(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value === "string") return Number(value.trim().replace(",", "."));
  return Number.NaN;
}

function intField(value: unknown, fallback: number, min: number, max: number): number | null {
  if (omitted(value)) return fallback;
  const n = num(value);
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
}

/** numeric(6, 2): лишние знаки округляем, как это всё равно сделает база. */
function decField(value: unknown, fallback: number, min: number): number | null {
  if (omitted(value)) return fallback;
  const n = num(value);
  if (!Number.isFinite(n) || n < min || n > DECIMAL_MAX) return null;
  return roundCents(n);
}

function timeField(value: unknown, fallback: string): string | null {
  if (omitted(value)) return fallback;
  return typeof value === "string" && TIME_RE.test(value.trim()) ? value.trim().slice(0, 5) : null;
}

function daysField(value: unknown, fallback: number[]): number[] | null {
  if (value === undefined || value === null) return [...fallback];
  if (!Array.isArray(value)) return null;
  const days = value.map(num);
  if (days.length === 0 || days.length > 7) return null;
  if (!days.every((d) => Number.isInteger(d) && d >= 1 && d <= 7)) return null;
  // Повторы схлопываем здесь: check в базе подзапроса не умеет, а «{1,1,1}» означало бы
  // «понедельник трижды» — правило считало бы то же самое, но экран показывал бы мусор.
  return [...new Set(days)].sort((a, b) => a - b);
}

type SettingsRow = Record<string, number | string | boolean | null | number[]>;

/**
 * Вход формы → строка таблицы, либо код ошибки ПО КОНКРЕТНОМУ ПОЛЮ.
 *
 * Те же границы стоят в CHECK-ограничениях 158 (`fuel_audit_settings_sane`,
 * `fuel_audit_settings_work_days`), и это не дубль ради симметрии: нарушение доедет от базы
 * кодом 23514, а `tError` покажет «Ошибка» — человек не узнает, какое из тринадцати полей
 * он испортил, и будет править наугад.
 */
// Не экспортируется намеренно: из файла с "use server" наружу можно отдавать только
// асинхронные функции — иначе прод-сборка падает («Only async functions are allowed to be
// exported in a "use server" file»). Проверяется через saveAuditSettings.
function buildAuditSettingsRow(input: AuditSettingsInput, currentMonth: string): { row: SettingsRow } | { error: string } {
  const d = DEFAULT_AUDIT_SETTINGS;
  const i = input && typeof input === "object" ? input : {};

  const a1Hours = intField(i.a1Hours, d.a1Hours, 1, 72);
  if (a1Hours === null) return { error: "auditErrA1Hours" };
  const a2TankPercent = intField(i.a2TankPercent, d.a2TankPercent, 1, 500);
  if (a2TankPercent === null) return { error: "auditErrTankPercent" };
  const a3MinLiters = decField(i.a3MinLiters, d.a3MinLiters, 0);
  if (a3MinLiters === null) return { error: "auditErrMinLiters" };

  const a6From = timeField(i.a6From, d.a6From);
  const a6To = timeField(i.a6To, d.a6To);
  // `a6_from < a6_to` — не придирка формы, а решение: ночного окна у правила нет по
  // построению, и «круглосуточно» записывается как 00:00–23:59.
  if (a6From === null || a6To === null || a6From >= a6To) return { error: "auditErrWindow" };

  const workDays = daysField(i.workDays, d.workDays);
  if (workDays === null) return { error: "auditErrWorkDays" };

  const plausibleMin = decField(i.plausibleMin, d.plausibleMin, 0);
  const plausibleMax = decField(i.plausibleMax, d.plausibleMax, 0);
  // Коридор наоборот не падает и не виден: правило правдоподобия замолчало бы навсегда.
  if (plausibleMin === null || plausibleMax === null || plausibleMin <= 0 || plausibleMax <= plausibleMin) {
    return { error: "auditErrCorridor" };
  }

  const normTolerancePercent = intField(i.normTolerancePercent, d.normTolerancePercent, 0, 1000);
  if (normTolerancePercent === null) return { error: "auditErrNormTolerance" };
  const pMinDays = intField(i.pMinDays, d.pMinDays, 0, 3650);
  const pMinKm = intField(i.pMinKm, d.pMinKm, 0, 1_000_000);
  if (pMinDays === null || pMinKm === null) return { error: "auditErrMinInterval" };
  const kmTolerancePercent = intField(i.kmTolerancePercent, d.kmTolerancePercent, 0, 1000);
  if (kmTolerancePercent === null) return { error: "auditErrKmTolerance" };
  // Нижняя граница 6, как в check 158: на меньшей группе правило не срабатывает никогда,
  // и принять «4» значило бы молча выключить сравнение с группой.
  const groupMinSize = intField(i.groupMinSize, d.groupMinSize, 6, 1000);
  if (groupMinSize === null) return { error: "auditErrGroupSize" };

  // Эти два ключа НЕ пишем, если их нет во входе: вызывающий, который про них не знает,
  // не должен молча обнулить сохранённые начало аудита и «счета сверяем».
  const startMonth = "auditStartMonth" in i ? parseStartMonthInput(i.auditStartMonth, currentMonth) : null;
  if (startMonth && !startMonth.ok) return { error: "auditErrStartMonth" };

  return {
    row: {
      a1_hours: a1Hours,
      a2_tank_percent: a2TankPercent,
      a3_min_liters: a3MinLiters,
      a6_from: a6From,
      a6_to: a6To,
      work_days: workDays,
      plausible_min: plausibleMin,
      plausible_max: plausibleMax,
      norm_tolerance_percent: normTolerancePercent,
      p_min_days: pMinDays,
      p_min_km: pMinKm,
      km_tolerance_percent: kmTolerancePercent,
      group_min_size: groupMinSize,
      // `rule_weights` не пишем: поля в форме нет (рейтинг убран), колонка держит умолчание
      // схемы у новой строки и прежнее значение у существующей.
      ...(startMonth ? { audit_start_month: startMonth.value } : {}),
      ...(typeof i.reconcileInvoices === "boolean" ? { reconcile_invoices: i.reconcileInvoices } : {}),
    },
  };
}

/**
 * Пороги аудита организации. Строка создаётся при ПЕРВОМ сохранении (решение 20): до него
 * действуют умолчания кода, и они же приходят сюда вместо пустых полей формы — колонки
 * not null, а строка пишется целиком.
 *
 * «Сбросить к умолчаниям» — это тот же вызов со значениями по умолчанию, а не удаление
 * строки: права delete у таблицы нет вовсе, и различать «ещё не настраивали» и «сбросили»
 * пересчёт не умеет.
 */
export async function saveAuditSettings(input: AuditSettingsInput): Promise<Result> {
  const session = await requireFuelEdit();
  // Настройки аудита — одна строка на фирму, под головной организацией (спек 2026-10-06).
  const orgId = fuelOrgId(session);
  const parsed = buildAuditSettingsRow(input, todayIn(session.organization.timezone).slice(0, 7));
  if ("error" in parsed) return { ok: false, error: parsed.error };

  const supabase = await createClient();
  const { data: before, error: readErr } = await supabase.from("fuel_audit_settings")
    .select("*").eq("organization_id", orgId).maybeSingle();
  if (readErr) {
    console.error("[fuel-audit] settings read:", readErr.message);
    return { ok: false, error: "error" };
  }

  // Отметку смены порогов (`thresholds_changed_at`, от неё считается заморозка закрытых
  // месяцев) ставит БАЗА — триггер 250 `fuel_audit_settings_stamp_thresholds`: при правке он
  // сравнивает пороги правил со старой строкой, при первой вставке — с умолчаниями схемы.
  // Отсюда колонка не уходит никогда, а присланное значение триггер всё равно не читает.
  const { data, error } = await supabase.from("fuel_audit_settings")
    .upsert({ organization_id: orgId, ...parsed.row }, { onConflict: "organization_id" })
    .select("id");
  if (error) {
    console.error("[fuel-audit] settings save:", error.message);
    await trackAction(session, "saveFuelAuditSettings", errorResult(error.code));
    return { ok: false, error: "error" };
  }
  // Ноль строк без ошибки — отказ RLS: право fuel: edit отозвали, пока экран был открыт.
  // Код из словаря («на этот раздел у тебя нет прав»), а не сырое слово.
  if (!data?.length) return { ok: false, error: "errNoRightsHere" };

  try {
    await recordAuditEvent({
      // Журнал — в локации человека (RLS audit_log пускает только в свою организацию).
      organizationId: session.organization.id, actorId: session.userId,
      entityType: "fuel_audit_settings", entityId: data[0].id as string,
      action: before ? "settings_updated" : "settings_created",
      payload: { before, after: parsed.row },
    });
  } catch (e) {
    // Пороги уже записаны; журнал их не держит. Пропуск не тихий — он в логе сервера.
    console.error("[fuel-audit] settings audit failed (settings kept):", orgId, e);
  }

  // Порог меняет ответ КАЖДОГО правила, а не в одной половине счёта: сузили коридор —
  // вчерашние «в норме» стали находками. Поэтому пересчёт полный — но только незакрытых
  // месяцев от начала аудита (§ 3.7): закрытые остаются с находками, какими их проверили.
  await recomputeFindingsQuietly(orgId, session.organization.timezone, "fuel-audit: settings", { skipClosed: true });
  await trackAction(session, "saveFuelAuditSettings", "ok");
  revalidatePath("/fuel", "layout");
  return { ok: true };
}

export type RecomputeAuditResult = Result & { written?: number; gone?: number; failed?: number };

/**
 * «Повторить» рядом с предупреждением «пересчитано не полностью» (решение 26): экран сам
 * ничего не считает и не пишет, поэтому после сбоя фонового прохода человек догоняет его сам.
 * Два шага, в том же порядке, что у действий, которые отстали: привязка и нетто заправок
 * (`recomputeTransactions` — именно её провал даёт предупреждение), затем находки.
 *
 * Находки: (а) все незакрытые месяцы от начала аудита (`skipClosed`, § 3.7); (б) половины
 * заправок, которые шаг привязки только что переписал, — обычным проходом: если правка
 * привязки или цены задела закрытый месяц, его находки обновятся и он вернётся в работу, когда
 * в нём снова есть что делать. Находки ЗАМОРОЖЕННОГО месяца (закрыт до смены порогов) остаются
 * как проверены. Закрытый месяц целиком, по нынешним порогам, догоняет только платформа — `recomputeAuditIncludingClosed` в
 * `actions/platform.ts`: этот режим обходит заморозку, и праву «Топливо: запись» он не дан.
 * Полного прохода по всей истории «включая закрытые» у фирмы нет вовсе.
 *
 * В отличие от фоновых вызовов, здесь пересчёт НЕ тихий: вызывающий ждёт ответа, поэтому
 * числа возвращаются ему (сколько записано, сколько ушло, сколько не записалось).
 */
export async function recomputeAuditNow(): Promise<RecomputeAuditResult> {
  const session = await requireFuelEdit();
  // Пересчёт один на фирму: находки лежат под головной организацией.
  const orgId = fuelOrgId(session);
  try {
    // Привязка и нетто — вся компания одним проходом (230), как после правки цены.
    const tx = await recomputeTransactions(session.organization.id, session.organization.timezone);
    // Без `halves`: неизвестно, что именно отстало. Закрытые месяцы не трогаем.
    const open = await recomputeFindings(orgId, session.organization.timezone, { skipClosed: true });
    // Половины заправок, которые привязка или цена только что ПЕРЕПИСАЛА, — обычным проходом,
    // без `skipClosed`: так же поступают действия, после которых пересчёт отстал (цена, импорт).
    // Закрытый месяц, в котором после этого есть что делать, вернётся в работу с причиной в
    // журнале; находки замороженного месяца остаются как проверены (заморозка действует и здесь).
    let touched = { written: 0, gone: 0, failed: 0 };
    if (tx.halves.length > 0) {
      touched = await recomputeFindings(orgId, session.organization.timezone, { halves: tx.halves });
    }
    const written = open.written + touched.written;
    const gone = open.gone + touched.gone;
    const failed = tx.failed + open.failed + touched.failed;
    await trackAction(session, "recomputeFuelAudit", failed > 0 ? errorResult("partial") : "ok");
    revalidatePath("/fuel", "layout");
    return { ok: failed === 0, error: failed > 0 ? "error" : undefined, written, gone, failed };
  } catch (e) {
    console.error("[fuel-audit] recompute now:", e);
    await trackAction(session, "recomputeFuelAudit", errorResult("recompute"));
    return { ok: false, error: "error" };
  }
}

// ── «Подробнее» и «Указать машину» (спек 2026-10-06, B1 и B3) ──────────────────

/**
 * «Подробнее» в карточке находки: её заправки и кто был закреплён. Только чтение, поэтому
 * гард — ПРОСМОТР «Топлива» (как у самого экрана аудита), а не запись. Грузится при раскрытии
 * одной карточки, а не для всего списка: находок сотни, раскрывают две-три.
 */
export async function getFindingDetails(
  findingId: string,
): Promise<{ ok: boolean; error?: string; data?: FindingDetailsView }> {
  const session = await getSessionContext();
  requireFuelRead(session);
  if (!isUuid(findingId)) return { ok: false, error: "notFound" };
  try {
    const data = await loadFindingDetails(session, findingId);
    if (!data) return { ok: false, error: "notFound" };
    return { ok: true, data };
  } catch (e) {
    if (e instanceof ActionError) throw e;
    console.error("[fuel-audit] finding details:", e);
    return { ok: false, error: "error" };
  }
}

/** Столько же, сколько у заметки ручной привязки на карточке заправки. */
const ASSIGN_NOTE_MAX = 300;

/**
 * Можно ли менять привязку заправок этих дней — код отказа или null. Привязка из находки —
 * правка месяца: закрытый месяц не правят (`fuelMonthOpenFirst`; в замороженном месяце она
 * сменила бы машину без пересчёта находок), месяц до начала аудита открыт только на чтение
 * (`fuelMonthNotClosable`), а месяц, закрытый по журналу, но с хвостами, сначала открывает
 * система. Проверяется месяц КАЖДОЙ затронутой заправки; отказ одного месяца — отказ всему
 * вызову (`fillsRefusal`). ВЫЗЫВАТЬ ТОЛЬКО ПОСЛЕ ГАРДА: месяц читается служебным ключом.
 */
async function bindingRefusal(session: OrgSessionContext, occurredLocal: readonly string[]): Promise<string | null> {
  return fillsRefusal(session, occurredLocal, bindingGate);
}

/**
 * «Указать машину» из аудита: одна заправка находки (`txIds` из одного id) или все её
 * заправки без машины (`txIds = null`). Под капотом — та же ручная привязка, что на карточке
 * заправки (`writeVehicleOverride`): то же событие журнала на каждую строку, тот же откат при
 * провале журнала, тот же пересчёт привязки и находок. Отличие одно — заметка необязательна:
 * без своих слов пишется служебный ключ `audit:assigned`, экран подписывает его на своём языке.
 *
 * id строк от клиента сами по себе ничего не решают: привязываются только те, что сервер
 * сам нашёл в этой находке без машины.
 */
export async function assignFindingVehicle(
  findingId: string,
  txIds: string[] | null,
  vehicleId: string,
  note: string,
): Promise<Result & { recomputed?: boolean; changed?: number }> {
  const session = await requireFuelEdit();
  if (!isUuid(findingId) || !isUuid(vehicleId)) return { ok: false, error: "notFound" };
  if (txIds !== null && (!Array.isArray(txIds) || txIds.length === 0 || !txIds.every((id) => isUuid(id)))) {
    return { ok: false, error: "notFound" };
  }
  const cleanNote = typeof note === "string" ? note.trim().slice(0, ASSIGN_NOTE_MAX) : "";

  let finding;
  let rows;
  try {
    finding = await readFinding(session, findingId);
    if (!finding) return { ok: false, error: "notFound" };
    rows = await readFindingRows(session, finding);
  } catch (e) {
    console.error("[fuel-audit] assign read:", e);
    return { ok: false, error: "error" };
  }
  const free = new Set(assignableIds(rows.filter((r) => !r.voided_at)));
  const chosen = txIds === null ? [...free] : txIds;
  if (chosen.length === 0) return { ok: false, error: "auditNothingToAssign" };
  // Строку уже привязали (коллега, пересчёт) или она не из этой находки — не трогаем её молча.
  if (!chosen.every((id) => free.has(id))) return { ok: false, error: "auditNothingToAssign" };

  const gate = await bindingRefusal(session, rows.filter((r) => chosen.includes(r.id)).map((r) => r.occurred_local));
  if (gate) return { ok: false, error: gate };

  // Машина — из парка компании на дату самой ранней заправки пачки (с машинами, ушедшими в
  // архив позже неё). Машина чужой фирмы в списке не бывает.
  const earliest = rows.filter((r) => chosen.includes(r.id)).map((r) => r.occurred_local.slice(0, 10)).sort()[0] ?? null;
  try {
    const fleet = await companyFleetOn(session, earliest);
    if (!fleet.some((v) => v.id === vehicleId)) return { ok: false, error: "notFound" };
  } catch (e) {
    console.error("[fuel-audit] assign fleet:", e);
    return { ok: false, error: "error" };
  }

  const r = await writeVehicleOverride(session, fuelOrgId(session), chosen, vehicleId, cleanNote || AUDIT_ASSIGNED_NOTE);
  if (!r.ok) {
    if (r.error === "error") await trackAction(session, "assignFuelFindingVehicle", errorResult("write"));
    return { ok: false, error: r.error };
  }
  await trackAction(session, "assignFuelFindingVehicle", "ok");
  revalidatePath("/fuel", "layout");
  return { ok: true, recomputed: r.recomputed, changed: r.changed };
}

/**
 * «Не та машина» → назвать правильную у заправки, на которой машина УЖЕ СТОИТ (спек
 * 2026-10-11, § 3.6): основной случай — «92 л при баке 80 л», карту записали не на ту машину.
 * `assignFindingVehicle` берёт только строки без машины, поэтому перепривязка — своим
 * действием, но под капотом та же ручная привязка (`writeVehicleOverride`): то же событие
 * журнала, тот же откат при провале журнала, тот же ожидаемый пересчёт. Отмена — прежняя,
 * `undoFindingAssignment`: строка «Машина указана · Отменить» остаётся у находки, даже когда
 * та после перепривязки перестала срабатывать.
 *
 * Только находка по одной заправке, и заправку сервер берёт из самой находки — id строки от
 * клиента не принимается. Закрытый месяц не правят (`bindingRefusal`): сначала «Открыть
 * снова»; месяц, закрытый по журналу, но с хвостами, сначала открывает система.
 */
export async function reassignFindingVehicle(
  findingId: string,
  vehicleId: string,
  note: string,
): Promise<Result & { recomputed?: boolean }> {
  const session = await requireFuelEdit();
  if (!isUuid(findingId) || !isUuid(vehicleId)) return { ok: false, error: "notFound" };
  // Слова человека идут в заметку привязки; без них — служебный ключ, как у «Указать машину».
  const cleanNote = typeof note === "string" ? note.trim().slice(0, ASSIGN_NOTE_MAX) : "";

  let row;
  try {
    const finding = await readFinding(session, findingId);
    if (!finding) return { ok: false, error: "notFound" };
    if (finding.subject_kind !== "transaction" || !finding.transaction_id) return { ok: false, error: "findingVerdictNotAllowed" };
    row = (await readFindingRows(session, finding))[0];
  } catch (e) {
    console.error("[fuel-audit] reassign read:", e);
    return { ok: false, error: "error" };
  }
  if (!row) return { ok: false, error: "notFound" };
  if (row.voided_at) return { ok: false, error: "fuelAlreadyVoided" };
  // Машины ещё нет — это «Указать машину»; та же машина — менять нечего.
  if (row.vehicle_id === null || row.vehicle_id === vehicleId) return { ok: false, error: "auditNothingToAssign" };

  const gate = await bindingRefusal(session, [row.occurred_local]);
  if (gate) return { ok: false, error: gate };

  // Машина — из парка компании на дату заправки (с ушедшими в архив позже неё); машина чужой
  // фирмы в списке не бывает.
  try {
    const fleet = await companyFleetOn(session, row.occurred_local.slice(0, 10));
    if (!fleet.some((v) => v.id === vehicleId)) return { ok: false, error: "notFound" };
  } catch (e) {
    console.error("[fuel-audit] reassign fleet:", e);
    return { ok: false, error: "error" };
  }

  const r = await writeVehicleOverride(session, fuelOrgId(session), [row.id], vehicleId, cleanNote || AUDIT_ASSIGNED_NOTE);
  if (!r.ok) {
    if (r.error === "error") await trackAction(session, "reassignFuelFindingVehicle", errorResult("write"));
    return { ok: false, error: r.error };
  }
  await trackAction(session, "reassignFuelFindingVehicle", "ok");
  revalidatePath("/fuel", "layout");
  return { ok: true, recomputed: r.recomputed };
}

/**
 * «Отменить» у строки «Машина указана: …»: снимает РОВНО эту пачку — строки этой находки с
 * тем же автором, моментом, заметкой и машиной (решение прогулки 4). Привязку, сделанную до
 * или после (другим нажатием, другим человеком), отмена не трогает; события журнала — те же,
 * что у «Снять ручную привязку» на карточке заправки.
 */
export async function undoFindingAssignment(
  findingId: string,
  batch: { by: string; at: string; note: string; vehicleId: string },
): Promise<Result & { changed?: number }> {
  const session = await requireFuelEdit();
  if (!isUuid(findingId) || !batch || !isUuid(batch.by) || !isUuid(batch.vehicleId)) return { ok: false, error: "notFound" };
  if (typeof batch.at !== "string" || !Number.isFinite(Date.parse(batch.at))) return { ok: false, error: "notFound" };
  if (typeof batch.note !== "string" || batch.note.length > ASSIGN_NOTE_MAX) return { ok: false, error: "notFound" };
  const only = { by: batch.by, at: batch.at, note: batch.note, vehicleId: batch.vehicleId };

  let ids: string[];
  let days: string[];
  try {
    const finding = await readFinding(session, findingId);
    if (!finding) return { ok: false, error: "notFound" };
    // Пачку ищем среди строк САМОЙ находки: id строк от клиента не принимаем вовсе.
    const batchRows = (await readFindingRows(session, finding)).filter((row) => inBatch(row, only));
    ids = batchRows.map((row) => row.id);
    days = batchRows.map((row) => row.occurred_local);
  } catch (e) {
    console.error("[fuel-audit] undo read:", e);
    return { ok: false, error: "error" };
  }
  if (ids.length === 0) return { ok: false, error: "auditUndoGone" };

  const gate = await bindingRefusal(session, days);
  if (gate) return { ok: false, error: gate };

  const r = await writeVehicleOverride(session, fuelOrgId(session), ids, null, "", only);
  if (!r.ok) {
    if (r.error === "error") await trackAction(session, "undoFuelFindingVehicle", errorResult("write"));
    return { ok: false, error: r.error };
  }
  await trackAction(session, "undoFuelFindingVehicle", "ok");
  revalidatePath("/fuel", "layout");
  return { ok: true, changed: r.changed };
}
