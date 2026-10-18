// src/lib/actions/repairs.ts — ремонты Веркштата в три этапа (спек 2026-10-11).
//
// Каждое действие: сессия → право → подписка (requireWorkshopEdit / requireRepairEntry) →
// функция базы `repair_*` (миграция 248, security definer) → `workshopDbError` →
// revalidatePath. Таблицы ремонтов клиент не пишет (права отозваны в 247): переходы
// этапов, статус машины, склад и регламент меняет только база, чтобы мастер из другого
// депо и диспетчер с одним «Автопарком» не упирались в «ноль строк без ошибки».
// Здесь — проверка ввода до базы и перевод ответа; право на конкретную машину, ремонт и
// позицию склада функция проверяет сама (`repair_no_access`, `repair_cross_company`).
"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { MAX_ODOMETER } from "@/lib/fleet/odometer-point";
import { writeOdometerTrace } from "@/lib/fleet/odometer-trace-server";
import { isIsoDate, isUuid } from "@/lib/fuel-audit/validate";
import { dateIn, todayIn } from "@/lib/i18n/datetime";
import { trackAction } from "@/lib/activity/track-server";
import { currentAndPreviousHalves, halvesBetween, recomputeFindingsQuietly } from "@/lib/fuel-audit/findings-server";
import { requireRepairEntry, requireWorkshopEdit, workshopDbError } from "@/lib/workshop/require-server";
import type { OrgSessionContext } from "@/lib/auth/session";
import type { RepairCause, RepairStage, WorkshopItemUnit } from "@/types/database";
import { isRepairCause } from "@/lib/workshop/repair-cause";
import { beforeVehicleFloor } from "@/lib/workshop/work-date";

// ── Типы входа ───────────────────────────────────────────────────────────────

/** Запчасть в форме «Записать выполненную работу»: со склада или разовая. */
export type RecordDonePartInput =
  | { source: "stock"; itemId: string; quantity: number }
  | { source: "one_off"; name: string; quantity: number; unit?: WorkshopItemUnit; unitPrice?: number | null; supplier?: string };

export type RecordDoneInput = {
  vehicleId: string;
  /** Дата работы (сегодня или в прошлом). */
  occurredOn: string;
  /** Пробег на момент работы; может быть ниже текущего. */
  odometer: number;
  description: string;
  /** Причина (264): та же, что у ремонта, — обязательна, без подстановки. */
  cause: RepairCause;
  /** Стоимость работы. Формы её больше не вводят (16.10) — без поля записывается 0. */
  laborCost?: number;
  isExternal?: boolean;
  serviceName?: string;
  invoiceNumber?: string;
  underWarranty?: boolean;
  workWarrantyUntil?: string | null;
  /** «Общее ТО» — сбросить счётчик последнего ТО. */
  resetCounter?: boolean;
  /** Пункты регламента, которые эта работа закрывает. */
  resetItemIds?: string[];
  parts: RecordDonePartInput[];
  comment?: string;
  /** Снимок показания трекера из формы и отметка «число не правили» — для следа источника. */
  trackerToken?: string | null;
  trackerFilled?: boolean;
};

/** Поля завершённого ремонта (форма завершения и правка «Завершён»). */
export type DonePatch = {
  occurredOn?: string;
  laborCost?: number;
  isExternal?: boolean;
  serviceName?: string;
  invoiceNumber?: string;
  underWarranty?: boolean;
  workWarrantyUntil?: string | null;
  resetCounter?: boolean;
  resetItemIds?: string[];
  comment?: string;
};

/** Новый ремонт: суть, пробег, причина. Завершённый: поля `DonePatch`. */
export type RepairPatch = DonePatch & {
  description?: string;
  odometer?: number;
  cause?: RepairCause;
};

/** Данные формы завершения: поля `DonePatch` плюс итоговый пробег. */
export type CompletionInput = DonePatch & {
  finishedOdometer?: number;
  trackerToken?: string | null;
  trackerFilled?: boolean;
};

/**
 * Пункт регламента (или счётчик), который шаг не откатил. `why`: `moved_by_other`,
 * `point_missing`, `counter_changed`. `kind = "counter"` — прежний счётчик «последнее ТО»
 * («Общее ТО»): база шлёт `item_id = null`, здесь `itemId = null`, `title` пуст.
 */
export type NotRevertedPoint = {
  itemId: string | null;
  kind: "plan_item" | "counter";
  title: string;
  why: string;
};

export type NotRevertedResult = { notReverted: NotRevertedPoint[] };

export type OneOffPartInput = {
  repairId: string;
  name: string;
  quantity: number;
  unit: WorkshopItemUnit;
  /** Пусто (null/undefined) — цена неизвестна; внести её можно позже, один раз. */
  unitPrice?: number | null;
  supplier?: string;
};

// ── Проверка ввода ───────────────────────────────────────────────────────────

const STAGES: readonly RepairStage[] = ["new", "in_progress", "done", "cancelled"];
const UNITS: readonly WorkshopItemUnit[] = ["pcs", "set", "liter"];

/** Чужой или битый id не уходит в базу: она ответила бы 22P02, а человеку нужно «записи нет». */
function id(value: unknown): string {
  if (!isUuid(value)) throw new ActionError("not_found");
  return value;
}

function odometerValue(value: unknown): number {
  // Ноль — не показание одометра, а незаполненное поле (решение 169): и здесь тоже.
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0 || value > MAX_ODOMETER) {
    throw new ActionError("odoBadReading");
  }
  return value;
}

function money(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1_000_000) {
    throw new ActionError("errAmountInvalid");
  }
  return Math.round(value * 100) / 100;
}

/**
 * Количество запчасти: больше нуля, до сотых. Единица известна (разовая покупка) — штуки и
 * комплекты только целые: форма это проверяет, но действие зовут и мимо формы. У складской
 * запчасти единицу знает позиция в базе — здесь она не читается.
 */
function quantity(value: unknown, unit?: WorkshopItemUnit): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0 || value > 100_000) {
    throw new ActionError("errAmountInvalid");
  }
  const q = Math.round(value * 100) / 100;
  if (!(q > 0)) throw new ActionError("errAmountInvalid");
  if (unit !== undefined && unit !== "liter" && !Number.isInteger(q)) throw new ActionError("repairQtyWhole");
  return q;
}

function unitValue(value: unknown): WorkshopItemUnit {
  if (!UNITS.includes(value as WorkshopItemUnit)) throw new ActionError("errValueUnsupported");
  return value as WorkshopItemUnit;
}

/** Дата «YYYY-MM-DD», которая существует: 31 февраля `Date.parse` молча переносит на март. */
function date(value: unknown): string {
  if (!isIsoDate(value)) throw new ActionError("errDateInvalid");
  return value;
}

function text(value: unknown, required = false): string {
  const s = typeof value === "string" ? value.trim() : "";
  if (required && !s) throw new ActionError("errFieldMissing");
  return s;
}

/** Поля завершённого ремонта → ключи payload функций базы; незаданное в payload не попадает. */
function donePayload(p: DonePatch): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (p.occurredOn !== undefined) out.occurred_on = date(p.occurredOn);
  if (p.laborCost !== undefined) out.labor_cost = money(p.laborCost);
  if (p.isExternal !== undefined) out.is_external = Boolean(p.isExternal);
  if (p.serviceName !== undefined) out.service_name = text(p.serviceName);
  if (p.invoiceNumber !== undefined) out.invoice_number = text(p.invoiceNumber);
  if (p.underWarranty !== undefined) out.under_warranty = Boolean(p.underWarranty);
  if (p.workWarrantyUntil !== undefined) out.work_warranty_until = p.workWarrantyUntil ? date(p.workWarrantyUntil) : null;
  if (p.resetCounter !== undefined) out.reset_counter = Boolean(p.resetCounter);
  if (p.resetItemIds !== undefined) out.reset_item_ids = p.resetItemIds.map(id);
  if (p.comment !== undefined) out.comment = text(p.comment);
  return out;
}

// ── Общее ────────────────────────────────────────────────────────────────────

type Supabase = Awaited<ReturnType<typeof createClient>>;

/** Вызов функции базы; отказ → ActionError с кодом, результат — как есть. */
async function call(supabase: Supabase, fn: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw workshopDbError(error);
  return data;
}

/** `{"not_reverted": [...]}` из ответа repair_update / set_stage / cancel / delete. */
function notReverted(data: unknown): NotRevertedPoint[] {
  const list = (data as { not_reverted?: { item_id: string | null; title: string; why: string }[] } | null)?.not_reverted;
  return (list ?? []).map((n) => ({
    itemId: n.item_id ?? null,
    kind: n.item_id ? ("plan_item" as const) : ("counter" as const),
    title: n.title ?? "",
    why: n.why,
  }));
}

/** Id из ответа функции: пусто — это сбой, а не строка «null». */
function newId(data: unknown): string {
  if (typeof data !== "string" || !data) throw new ActionError("error");
  return data;
}

/**
 * Дерево мастерской и дерево автопарка. Этап, отмена, возврат и удаление id машины не знают,
 * а статус машины, блок «Открытый ремонт» и строка истории в её карточке (`/fleet/[id]`)
 * меняются — обновляется всё дерево `/fleet`, а не только список.
 */
function refresh() {
  revalidatePath("/workshop", "layout");
  revalidatePath("/fleet", "layout");
}

/**
 * Статус машины изменился: правило «заправка, когда машина не на ходу» (A7) читает
 * статусы, поэтому находки пересчитываются — как после `setVehicleStatus`.
 * То же после действия, которое пишет или аннулирует точку пробега (записанная работа,
 * правка пробега нового ремонта): расход считается по журналу пробега, и каждое такое
 * действие в остальном приложении зовёт этот пересчёт.
 * Проход один на фирму, годится любая её локация (230).
 *
 * `since` — самая ранняя дата точки пробега, которую действие могло аннулировать (шаг назад,
 * отмена, удаление): точка ремонта помечена моментом записи, и если ремонт завершили в
 * августе, а переоткрыли в октябре, пересчёт только «вокруг сегодня» оставил бы августовские
 * находки расхода посчитанными по точке, которой больше нет, а закрытый месяц — без пометки
 * «открыт снова» (так же считают ручное аннулирование точки и шаг «Пробег» месяца).
 */
async function statusChanged(session: OrgSessionContext, since?: string | null): Promise<void> {
  const tz = session.organization.timezone;
  const today = todayIn(tz);
  const halves = new Set(currentAndPreviousHalves(today));
  if (since && since < today) for (const h of halvesBetween(since, today)) halves.add(h);
  await recomputeFindingsQuietly(session.organization.id, tz, "repairs: status", { halves: [...halves].sort() });
}

/**
 * День самой ранней точки пробега, которую ремонт мог записать: при создании (`recorded_at`)
 * и при завершении (`finished_at`). Читается ДО действия — после него точка уже аннулирована,
 * а удалённого ремонта нет вовсе. Нет права читать ремонт (диспетчер удаляет свой пустой) или
 * строки нет — null: пересчёт останется «вокруг сегодня».
 */
async function repairPointInfo(
  supabase: Supabase,
  repairId: string,
  tz: string,
): Promise<{ since: string | null; vehicleId: string | null; odometer: number | null }> {
  const { data } = await supabase
    .from("repairs")
    .select("vehicle_id, odometer, recorded_at, finished_at")
    .eq("id", repairId)
    .maybeSingle();
  const stamps = [data?.recorded_at, data?.finished_at].filter((x): x is string => typeof x === "string" && x !== "");
  const vehicleId = typeof data?.vehicle_id === "string" ? data.vehicle_id : null;
  const odometer = typeof data?.odometer === "number" ? data.odometer : null;
  return { since: stamps.length === 0 ? null : dateIn(stamps.sort()[0], tz), vehicleId, odometer };
}

async function repairPointSince(supabase: Supabase, repairId: string, tz: string): Promise<string | null> {
  return (await repairPointInfo(supabase, repairId, tz)).since;
}

// ── Создание и правка ────────────────────────────────────────────────────────

/** Новый ремонт: машина → «Сломана», пробег в историю пробега (мастерская или автопарк). */
export async function createRepair(input: {
  vehicleId: string;
  odometer: number;
  description: string;
  cause: RepairCause;
  trackerToken?: string | null;
  trackerFilled?: boolean;
}): Promise<{ id: string }> {
  const session = await requireRepairEntry();
  const vehicleId = id(input.vehicleId);
  const odometer = odometerValue(input.odometer);
  const description = text(input.description, true);
  // Причина обязательна (263): форма не подставляет её молча — пустое значение сюда не доходит.
  if (!isRepairCause(input.cause)) throw new ActionError("errValueUnsupported");

  const supabase = await createClient();
  const data = await call(supabase, "repair_create", {
    p_vehicle: vehicleId,
    p_odometer: odometer,
    p_description: description,
    p_cause: input.cause,
  });
  const repairId = newId(data);
  // След источника — после того, как ремонт заведён; сбой записи следа ремонт не ломает.
  await writeOdometerTrace({
    orgId: session.organization.id,
    vehicleId,
    process: "repair_open",
    recordId: repairId,
    odometer,
    token: input.trackerToken,
    filled: input.trackerFilled,
    recordedBy: session.userId,
  });
  await statusChanged(session);
  await trackAction(session, "createRepair", "ok");
  revalidatePath(`/fleet/${vehicleId}`);
  refresh();
  return { id: repairId };
}

/**
 * Уже сделанная работа (галочка «Работа уже сделана» в «Добавить ремонт»): запись сразу
 * «Завершён», статус машины не трогает. Причина обязательна (264), как у ремонта.
 */
export async function recordDoneWork(input: RecordDoneInput): Promise<{ id: string }> {
  const session = await requireWorkshopEdit();
  const vehicleId = id(input.vehicleId);
  if (!isRepairCause(input.cause)) throw new ActionError("errValueUnsupported");
  const parts = (input.parts ?? []).map((p) =>
    p.source === "stock"
      ? { source: "stock", item_id: id(p.itemId), quantity: quantity(p.quantity) }
      : {
          source: "one_off",
          name: text(p.name, true),
          // Без единицы база ставит «шт.» (248, repair_record_done) — по ней и проверяем целое.
          quantity: quantity(p.quantity, p.unit === undefined ? "pcs" : unitValue(p.unit)),
          ...(p.unit === undefined ? {} : { unit: unitValue(p.unit) }),
          ...(p.unitPrice == null ? {} : { unit_price: money(p.unitPrice) }),
          supplier: text(p.supplier),
        },
  );
  const payload = {
    occurred_on: date(input.occurredOn),
    odometer: odometerValue(input.odometer),
    description: text(input.description, true),
    cause: input.cause,
    labor_cost: money(input.laborCost ?? 0),
    is_external: Boolean(input.isExternal),
    service_name: text(input.serviceName),
    invoice_number: text(input.invoiceNumber),
    under_warranty: Boolean(input.underWarranty),
    work_warranty_until: input.workWarrantyUntil ? date(input.workWarrantyUntil) : null,
    reset_counter: Boolean(input.resetCounter),
    reset_item_ids: (input.resetItemIds ?? []).map(id),
    parts,
    comment: text(input.comment),
  };
  const supabase = await createClient();
  // Нижняя граница даты — год выпуска машины (work-date.ts): опечатка в годе
  // («2006» вместо «2026») иначе легла бы в историю и в регламент. Машину не
  // прочитали (нет строки или права) — границы нет, решает база.
  const { data: vehicleRow } = await supabase.from("vehicles").select("year").eq("id", vehicleId).maybeSingle();
  const vehicleYear = (vehicleRow as { year: number | null } | null)?.year ?? null;
  if (beforeVehicleFloor(payload.occurred_on, vehicleYear)) {
    throw new ActionError(`repairDateBeforeVehicle:${vehicleYear}`);
  }
  const data = await call(supabase, "repair_record_done", { p_vehicle: vehicleId, p_payload: payload });
  const repairId = newId(data);
  await writeOdometerTrace({
    orgId: session.organization.id,
    vehicleId,
    process: "repair_open",
    recordId: repairId,
    odometer: payload.odometer,
    token: input.trackerToken,
    filled: input.trackerFilled,
    recordedBy: session.userId,
  });
  await trackAction(session, "recordDoneWork", "ok");
  // Пробег выше текущего лёг точкой в журнал — находки расхода считаются по нему.
  if (payload.odometer != null) await statusChanged(session);
  revalidatePath(`/fleet/${vehicleId}`);
  refresh();
  return { id: repairId };
}

/**
 * Правка полей: нового ремонта (суть, пробег, причина) и записанной работы (стоимость, сервис,
 * галочки…). Завершённый ремонт закрыт (253) — база ответит `repair_done_closed`.
 */
export async function updateRepair(input: { id: string } & RepairPatch): Promise<NotRevertedResult> {
  const session = await requireWorkshopEdit();
  const repairId = id(input.id);
  const payload = donePayload(input);
  if (input.description !== undefined) payload.description = text(input.description, true);
  if (input.odometer !== undefined) payload.odometer = odometerValue(input.odometer);
  if (input.cause !== undefined) {
    if (!isRepairCause(input.cause)) throw new ActionError("errValueUnsupported");
    payload.cause = input.cause;
  }
  const supabase = await createClient();
  const { vehicleId, odometer: storedOdometer } =
    input.odometer !== undefined
      ? await repairPointInfo(supabase, repairId, session.organization.timezone)
      : { vehicleId: null, odometer: null };
  const data = await call(supabase, "repair_update", { p_repair: repairId, p_payload: payload });
  // Форма шлёт пробег всегда: правка одного описания след не трогает, только изменённое число.
  // Человек перенабрал пробег — прежний след «с трекера» больше не про это число: новая строка
  // без токена (источник «вручную»), при чтении побеждает поздняя.
  if (input.odometer !== undefined && vehicleId && payload.odometer !== storedOdometer) {
    await writeOdometerTrace({
      orgId: session.organization.id,
      vehicleId,
      process: "repair_open",
      recordId: repairId,
      odometer: payload.odometer as number,
      recordedBy: session.userId,
    });
  }
  await trackAction(session, "updateRepair", "ok");
  // Правка пробега нового ремонта аннулирует прежнюю точку и может записать новую.
  if (input.odometer !== undefined) await statusChanged(session);
  refresh();
  return { notReverted: notReverted(data) };
}

// ── Этапы ────────────────────────────────────────────────────────────────────

/**
 * Перевод этапа вперёд и назад. На «Завершён» несёт данные завершения; при шаге назад
 * база возвращает пункты регламента, которые уже сдвинул другой ремонт, — их показывает экран.
 */
export async function setRepairStage(input: {
  id: string;
  stage: RepairStage;
  completion?: CompletionInput;
}): Promise<NotRevertedResult> {
  const session = await requireWorkshopEdit();
  const repairId = id(input.id);
  if (!STAGES.includes(input.stage)) throw new ActionError("errValueUnsupported");
  // Отмена — отдельное действие с обязательной причиной (cancelRepair).
  if (input.stage === "cancelled") throw new ActionError("repair_wrong_stage");
  const payload: Record<string, unknown> = {};
  if (input.stage === "done" && input.completion) {
    Object.assign(payload, donePayload(input.completion));
    if (input.completion.finishedOdometer !== undefined) {
      payload.finished_odometer = odometerValue(input.completion.finishedOdometer);
    }
  }
  const supabase = await createClient();
  // Шаг назад аннулирует точку пробега ремонта — её дату берём до вызова.
  const { since, vehicleId: stageVehicleId } = await repairPointInfo(supabase, repairId, session.organization.timezone);
  const data = await call(supabase, "repair_set_stage", {
    p_repair: repairId,
    p_stage: input.stage,
    p_payload: payload,
  });
  // След итогового пробега: машину берём из ремонта (в payload её нет).
  const finishedKm = payload.finished_odometer;
  if (input.stage === "done" && typeof finishedKm === "number" && stageVehicleId) {
    await writeOdometerTrace({
      orgId: session.organization.id,
      vehicleId: stageVehicleId,
      process: "repair_finish",
      recordId: repairId,
      odometer: finishedKm,
      token: input.completion?.trackerToken,
      filled: input.completion?.trackerFilled,
      recordedBy: session.userId,
    });
  }
  await statusChanged(session, since);
  await trackAction(session, "setRepairStage", "ok");
  refresh();
  return { notReverted: notReverted(data) };
}

/** Отмена нового ремонта или ремонта в работе — причина обязательна. */
export async function cancelRepair(input: { id: string; reason: string }): Promise<NotRevertedResult> {
  const session = await requireWorkshopEdit();
  const repairId = id(input.id);
  const reason = text(input.reason);
  if (!reason) throw new ActionError("repair_reason_required");
  const supabase = await createClient();
  const since = await repairPointSince(supabase, repairId, session.organization.timezone);
  const data = await call(supabase, "repair_cancel", { p_repair: repairId, p_reason: reason });
  await statusChanged(session, since);
  await trackAction(session, "cancelRepair", "ok");
  refresh();
  return { notReverted: notReverted(data) };
}

/** Вернуть из отмены: ремонт снова «Новый», машина снова «Сломана»; запчасти вносятся заново. */
export async function restoreRepair(repairId: string): Promise<void> {
  const session = await requireWorkshopEdit();
  const supabase = await createClient();
  await call(supabase, "repair_restore", { p_repair: id(repairId) });
  await statusChanged(session);
  await trackAction(session, "restoreRepair", "ok");
  refresh();
}

/**
 * Удалить: новый ремонт без живых запчастей или записанную работу. Автору пустого нового
 * это можно и с одним «Автопарком» — автора и пустоту проверяет база.
 */
export async function deleteRepair(repairId: string): Promise<NotRevertedResult> {
  const session = await requireRepairEntry();
  const supabase = await createClient();
  const since = await repairPointSince(supabase, id(repairId), session.organization.timezone);
  const data = await call(supabase, "repair_delete", { p_repair: id(repairId) });
  await statusChanged(session, since);
  await trackAction(session, "deleteRepair", "ok");
  refresh();
  return { notReverted: notReverted(data) };
}

// ── Запчасти ─────────────────────────────────────────────────────────────────

/** Со склада: списание проходит сразу; остаток может уйти в минус — экран предупреждает до этого. */
export async function addStockPart(input: { repairId: string; itemId: string; quantity: number }): Promise<{ id: string }> {
  const session = await requireWorkshopEdit();
  const supabase = await createClient();
  const data = await call(supabase, "repair_add_stock_part", {
    p_repair: id(input.repairId),
    p_item: id(input.itemId),
    p_quantity: quantity(input.quantity),
  });
  await trackAction(session, "addStockPart", "ok");
  refresh();
  return { id: newId(data) };
}

/** Разовая покупка: склад не трогает. */
export async function addOneOffPart(input: OneOffPartInput): Promise<{ id: string }> {
  const session = await requireWorkshopEdit();
  const unit = unitValue(input.unit);
  const supabase = await createClient();
  const data = await call(supabase, "repair_add_one_off_part", {
    p_repair: id(input.repairId),
    p_name: text(input.name, true),
    p_quantity: quantity(input.quantity, unit),
    p_unit: unit,
    p_unit_price: input.unitPrice == null ? null : money(input.unitPrice),
    p_supplier: text(input.supplier),
  });
  await trackAction(session, "addOneOffPart", "ok");
  refresh();
  return { id: newId(data) };
}

/** Убрать запчасть: строка остаётся с отметкой, складская возвращается встречным приходом. */
export async function removeRepairPart(partId: string): Promise<void> {
  const session = await requireWorkshopEdit();
  const supabase = await createClient();
  await call(supabase, "repair_remove_part", { p_part: id(partId) });
  await trackAction(session, "removeRepairPart", "ok");
  refresh();
}

/** Внести цену запчасти, чья цена была неизвестна, — один раз. */
export async function setPartPrice(input: { id: string; unitPrice: number }): Promise<void> {
  const session = await requireWorkshopEdit();
  const supabase = await createClient();
  await call(supabase, "repair_set_part_price", { p_part: id(input.id), p_unit_price: money(input.unitPrice) });
  await trackAction(session, "setPartPrice", "ok");
  refresh();
}
