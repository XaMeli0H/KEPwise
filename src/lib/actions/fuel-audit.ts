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
import { createClient } from "@/lib/supabase/server";
import { canEditModule, getSessionContext, hasOrgContext } from "@/lib/auth/session";
import { errorResult, trackAction } from "@/lib/activity/track-server";
import { recordAuditEvent } from "@/lib/audit/log";
import { recomputeFindings, recomputeFindingsQuietly } from "@/lib/fuel-audit/findings-server";
import { DEFAULT_AUDIT_SETTINGS } from "@/lib/fuel-audit/audit-settings";
import { isUuid } from "@/lib/fuel-audit/validate";
import { roundCents } from "@/lib/fuel-audit/normalize";
import type { FuelAuditFindingStatus } from "@/types/database";

/** Заметка к находке: объяснение в два-три предложения, а не документ. */
const NOTE_MAX = 500;
/** numeric(6, 2) у порогов: четыре цифры до запятой. */
const DECIMAL_MAX = 9999.99;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;

const STATUSES: readonly FuelAuditFindingStatus[] = ["open", "checked", "explained"];

type Result = { ok: boolean; error?: string };

async function requireFuelEdit() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  if (!canEditModule(session, "fuel")) throw new ActionError("Forbidden");
  return session;
}

/**
 * Статус находки: «проверено», «объяснено» или «вернуть в открыто» (решение 36).
 *
 * Возврат в «открыто» разрешён намеренно: разобрали неверно — это чинится, а не остаётся
 * закрытым навсегда. Заметка обязательна только для «объяснено»: «проверено» значит «я
 * смотрел», а «объяснено» — «я знаю причину», и причина без слов не существует.
 */
export async function setFindingStatus(
  id: string,
  status: FuelAuditFindingStatus,
  note: string,
): Promise<Result> {
  const session = await requireFuelEdit();
  const orgId = session.organization.id;
  if (!isUuid(id)) return { ok: false, error: "notFound" };
  if (!STATUSES.includes(status)) return { ok: false, error: "error" };
  const cleanNote = typeof note === "string" ? note.trim().slice(0, NOTE_MAX) : "";
  if (status === "explained" && !cleanNote) return { ok: false, error: "findingNoteRequired" };

  const supabase = await createClient();
  // Прежние значения — до записи: событие журнала должно показать, с чего на что.
  const { data: before, error: readErr } = await supabase.from("fuel_audit_findings")
    .select("id, rule, dedupe_key, status, note").eq("id", id).eq("organization_id", orgId).maybeSingle();
  if (readErr) {
    console.error("[fuel-audit] finding read:", readErr.message);
    return { ok: false, error: "error" };
  }
  if (!before) return { ok: false, error: "notFound" };

  const { data, error } = await supabase.from("fuel_audit_findings").update({
    status,
    note: cleanNote,
    // Подпись — своя и только своя (страж 158). Клиент её не присылает вовсе.
    status_by: session.userId,
    status_at: new Date().toISOString(),
  }).eq("id", id).eq("organization_id", orgId).select("id");
  if (error) {
    console.error("[fuel-audit] finding status:", error.message);
    await trackAction(session, "setFuelFindingStatus", errorResult(error.code));
    // Коды стража 158 у всех один errcode (42501), различаем по тексту. Сюда попадают
    // только поломки кода — человеку они ничего не объясняют, поэтому общий код.
    return { ok: false, error: "error" };
  }
  // Ноль строк без ошибки: находки уже нет — или отказ RLS (право отозвали).
  if (!data?.length) return { ok: false, error: "notFound" };

  try {
    await recordAuditEvent({
      organizationId: orgId, actorId: session.userId,
      entityType: "fuel_audit_finding", entityId: id, action: `status_${status}`,
      payload: { rule: before.rule, dedupe_key: before.dedupe_key, from: before.status, to: status, note: cleanNote },
    });
  } catch (e) {
    // Откатить нельзя ПО УСТРОЙСТВУ, а не по лени: страж 158 требует, чтобы при любой правке
    // статуса `status_by` был вызывающим, — вернуть чужую прежнюю подпись невозможно. Сам
    // разбор при этом не теряется: кто и когда лежит на строке (status_by/status_at).
    console.error("[fuel-audit] finding status audit failed (status kept, signed on row):", id, e);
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
  ruleWeights?: { hard?: number | string; soft?: number | string; info?: number | string };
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

type SettingsRow = Record<string, number | string | number[] | { hard: number; soft: number; info: number }>;

/**
 * Вход формы → строка таблицы, либо код ошибки ПО КОНКРЕТНОМУ ПОЛЮ.
 *
 * Те же границы стоят в CHECK-ограничениях 158 (`fuel_audit_settings_sane`,
 * `fuel_audit_settings_work_days`), и это не дубль ради симметрии: нарушение доедет от базы
 * кодом 23514, а `tError` покажет «Ошибка» — человек не узнает, какое из четырнадцати полей
 * он испортил, и будет править наугад.
 */
// Не экспортируется намеренно: из файла с "use server" наружу можно отдавать только
// асинхронные функции — иначе прод-сборка падает («Only async functions are allowed to be
// exported in a "use server" file»). Проверяется через saveAuditSettings.
function buildAuditSettingsRow(input: AuditSettingsInput): { row: SettingsRow } | { error: string } {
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

  const w = i.ruleWeights && typeof i.ruleWeights === "object" ? i.ruleWeights : {};
  // Вес, в отличие от порога, законно равен нулю: info в рейтинг не идёт.
  const hard = decField(w.hard, d.ruleWeights.hard, 0);
  const soft = decField(w.soft, d.ruleWeights.soft, 0);
  const info = decField(w.info, d.ruleWeights.info, 0);
  if (hard === null || soft === null || info === null) return { error: "auditErrWeights" };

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
      rule_weights: { hard, soft, info },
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
  const orgId = session.organization.id;
  const parsed = buildAuditSettingsRow(input);
  if ("error" in parsed) return { ok: false, error: parsed.error };

  const supabase = await createClient();
  const { data: before, error: readErr } = await supabase.from("fuel_audit_settings")
    .select("*").eq("organization_id", orgId).maybeSingle();
  if (readErr) {
    console.error("[fuel-audit] settings read:", readErr.message);
    return { ok: false, error: "error" };
  }

  const { data, error } = await supabase.from("fuel_audit_settings")
    .upsert({ organization_id: orgId, ...parsed.row }, { onConflict: "organization_id" })
    .select("id");
  if (error) {
    console.error("[fuel-audit] settings save:", error.message);
    await trackAction(session, "saveFuelAuditSettings", errorResult(error.code));
    return { ok: false, error: "error" };
  }
  // Ноль строк без ошибки — отказ RLS: право fuel: edit отозвали, пока экран был открыт.
  if (!data?.length) return { ok: false, error: "Forbidden" };

  try {
    await recordAuditEvent({
      organizationId: orgId, actorId: session.userId,
      entityType: "fuel_audit_settings", entityId: data[0].id as string,
      action: before ? "settings_updated" : "settings_created",
      payload: { before, after: parsed.row },
    });
  } catch (e) {
    // Пороги уже записаны; журнал их не держит. Пропуск не тихий — он в логе сервера.
    console.error("[fuel-audit] settings audit failed (settings kept):", orgId, e);
  }

  // Порог меняет ответ КАЖДОГО правила на всей истории, а не в одной половине счёта:
  // сузили коридор — вчерашние «в норме» стали находками. Поэтому пересчёт полный.
  await recomputeFindingsQuietly(orgId, session.organization.timezone, "fuel-audit: settings");
  await trackAction(session, "saveFuelAuditSettings", "ok");
  revalidatePath("/fuel", "layout");
  return { ok: true };
}

export type RecomputeAuditResult = Result & { written?: number; gone?: number; failed?: number };

/**
 * Кнопка «Пересчитать аудит» (решение 26): экран сам ничего не считает и не пишет, поэтому
 * явный пересчёт — единственный способ догнать находки после сбоя фонового пересчёта.
 *
 * В отличие от фоновых вызовов, здесь пересчёт НЕ тихий: человек нажал кнопку и ждёт ответа,
 * поэтому числа возвращаются ему (сколько записано, сколько ушло, сколько не записалось).
 */
export async function recomputeAuditNow(): Promise<RecomputeAuditResult> {
  const session = await requireFuelEdit();
  const orgId = session.organization.id;
  try {
    // Без `halves` — вся история организации: кнопку жмут именно тогда, когда неизвестно,
    // что именно отстало.
    const { written, gone, failed } = await recomputeFindings(orgId, session.organization.timezone);
    await trackAction(session, "recomputeFuelAudit", failed > 0 ? errorResult("partial") : "ok");
    revalidatePath("/fuel", "layout");
    return { ok: failed === 0, error: failed > 0 ? "error" : undefined, written, gone, failed };
  } catch (e) {
    console.error("[fuel-audit] recompute now:", e);
    await trackAction(session, "recomputeFuelAudit", errorResult("recompute"));
    return { ok: false, error: "error" };
  }
}
