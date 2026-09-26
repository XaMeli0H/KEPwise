// src/lib/actions/cards.ts — топливные карты: реестр, передачи под подпись, PIN.
// Гард: модуль 'fuel'. Журнал передач append-only (экшенов правки/удаления нет).
"use server";

import { revalidatePath } from "next/cache";
import { todayIn } from "@/lib/i18n/datetime";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { canEditModule, getSessionContext, hasOrgContext } from "@/lib/auth/session";
import { parseSignatureDataUrl } from "@/lib/fleet/damage-sessions";
import { clearCardPin, revealCardPin, setCardPin } from "@/lib/cards/pins";
import { assertOwned } from "./ownership";
import { errorResult, trackAction } from "@/lib/activity/track-server";
import type { FuelCardFuelType, FuelCardStatus, SessionContext } from "@/types/database";
import { CARD_FUEL_TYPES } from "@/lib/cards/units";
import { cardUniqueError } from "@/lib/cards/unique-error";
import { CARD_CREATED_NOTE_KEY, holderChangeHandovers, statusReturnNoteKey } from "@/lib/cards/holder-change";
import { t, resolveLocale } from "@/lib/i18n/messages";
import { recomputeTransactions } from "@/lib/fuel-audit/recompute-server";
import { recomputeFindingsQuietly } from "@/lib/fuel-audit/findings-server";

/**
 * Журнал передач изменился — привязка заправок к водителю тоже (спек § 5.1). Передача уже записана:
 * провал пересчёта её не отменяет, только пишется в лог («Пересчитать» догонит).
 *
 * ПОЧЕМУ ЗДЕСЬ ПОЛНЫЙ ПРОХОД, А НЕ ОБЛАСТЬ (не «оптимизировать»!). Правка НОМЕРА карты
 * перепривязывает и строки, у которых карты сейчас нет вовсе: резолвер ищет карту по
 * `card_number_raw`, поэтому `no_card`-строки с исправленным номером надо подобрать, а по
 * `card_id` их не найти — он у них null. Проход безопасен: это действие под правом
 * `fuel: edit` и клиентом пользователя, а не сервисным ключом (ср. `RecomputeScope`).
 */
async function recomputeAfterHandover(session: SessionContext, why = "handover"): Promise<void> {
  try {
    const { failed } = await recomputeTransactions(session.organization!.id, session.organization!.timezone);
    if (failed > 0) console.error(`[cards] fuel recompute after ${why}: failed rows`, failed);
    // Передача карты перепривязывает заправки по ВСЕЙ истории (тот же довод, что у полного
    // прохода выше), поэтому находки считаются без ограничения половинами.
    await recomputeFindingsQuietly(session.organization!.id, session.organization!.timezone, `cards: ${why}`);
  } catch (e) {
    console.error(`[cards] fuel recompute after ${why}:`, e);
  }
}

async function requireFuelAccess() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  if (!canEditModule(session, "fuel")) throw new ActionError("Forbidden");
  return session;
}

// ── Реестр карт ─────────────────────────────────────────────────────────────

export type CardInput = {
  provider: string;
  cardNumber: string;
  /** Топливо карты (124): для electric лимит и норма — в кВт·ч. */
  fuelType?: FuelCardFuelType;
  validUntil?: string | null;
  /** Норма расхода по карте, л/100 км. */
  consumptionNorm?: number | null;
  /** Месячный лимит, литры. */
  monthlyLimitLiters?: number | null;
  note?: string;
  /** Метка «KURIER N» (151); уникальна среди неархивных. Не передана — не трогаем. */
  label?: string;
  /** Держатель при заведении (только addCard): пишет строку issued сегодняшней датой (решение 14). */
  holderId?: string | null;
};

const LABEL_MAX = 40;

function cleanFuelType(value: FuelCardFuelType | undefined): FuelCardFuelType {
  return value && CARD_FUEL_TYPES.includes(value) ? value : "diesel";
}

function cleanLabel(value: unknown): string {
  return typeof value === "string" ? value.trim().slice(0, LABEL_MAX) : "";
}

/** Ошибка записи карты → код словаря; сырой текст БД — только в лог. */
function cardWriteError(error: { code?: string; message: string; details?: string }, where: string): string {
  const unique = cardUniqueError(error);
  if (unique) return unique;
  console.error(`[cards] ${where}:`, error.message);
  return "error";
}

/**
 * Результат заведения карты. Заведение и выдача — две записи, не одна транзакция (принято
 * решением контролёра 21):
 * - `holderSaved` есть только когда передан `holderId`;
 * - `holderSaved: false` — карта заведена, но держатель не записан (строки issued нет, карта на
 *   базе). Экран должен сказать об этом и предложить выдать карту мастером передачи.
 */
export type AddCardResult = { ok: boolean; id?: string; error?: string; holderSaved?: boolean };

export async function addCard(
  input: CardInput,
): Promise<AddCardResult> {
  const session = await requireFuelAccess();
  const orgId = session.organization!.id;
  const number = input.cardNumber.trim();
  if (!number) return { ok: false, error: "error" };
  const supabase = await createClient();

  // Держателя проверяем до заведения карты: иначе карта осталась бы без обещанного держателя.
  const holderId = input.holderId || null;
  if (holderId) {
    const { data: holder } = await supabase.from("employees").select("id")
      .eq("id", holderId).eq("organization_id", orgId).is("archived_at", null).maybeSingle();
    if (!holder) return { ok: false, error: "notFound" };
  }

  // Карта заводится без держателя: его ставит запись issued (recordHandover) — журнал и
  // current_holder_id одной дорогой, как у обычной выдачи.
  const { data, error } = await supabase
    .from("fuel_cards")
    .insert({
      organization_id: orgId,
      provider: input.provider.trim() || "Hoyer",
      card_number: number,
      label: cleanLabel(input.label),
      fuel_type: cleanFuelType(input.fuelType),
      valid_until: input.validUntil || null,
      consumption_norm: input.consumptionNorm ?? null,
      monthly_limit_liters: input.monthlyLimitLiters ?? null,
      note: input.note?.trim() ?? "",
    })
    .select("id")
    .single();
  if (error) {
    await trackAction(session, "addCard", errorResult(error.code));
    return { ok: false, error: cardWriteError(error, "add") };
  }
  const id = data.id as string;

  let holderSaved: boolean | undefined;
  if (holderId) {
    const handover = await recordHandover(session, {
      cardId: id,
      action: "issued",
      employeeId: holderId,
      occurredOn: todayIn(session.organization!.timezone),
      note: t(resolveLocale(session.profile?.locale), CARD_CREATED_NOTE_KEY),
    });
    holderSaved = handover.ok;
    // Карта уже заведена — не отменяем; экран предложит выдать её мастером передачи.
    if (!handover.ok) console.error("[cards] issued on create failed:", id, handover.error);
  }

  await trackAction(session, "addCard", "ok");
  revalidatePath("/cards", "layout");
  return { ok: true, id, holderSaved };
}

export async function updateCard(
  id: string,
  input: CardInput,
): Promise<{ ok: boolean; error?: string }> {
  const session = await requireFuelAccess();
  const number = input.cardNumber.trim();
  if (!number) return { ok: false, error: "error" };
  const provider = input.provider.trim() || "Hoyer";
  const supabase = await createClient();
  // Номер и провайдер — ключ, по которому строка выписки находит карту
  // (`card_number_raw`, спек § 5.1). Исправили опечатку в номере — прежние заправки
  // обязаны перепривязаться, иначе они навсегда останутся «карта неизвестна», а
  // заправки по старому номеру — за этой картой. Читаем ДО правки: после неё
  // сравнивать уже не с чем.
  const { data: before } = await supabase
    .from("fuel_cards")
    .select("provider, card_number")
    .eq("id", id)
    .eq("organization_id", session.organization!.id)
    .maybeSingle();
  const { data, error } = await supabase
    .from("fuel_cards")
    .update({
      provider,
      card_number: number,
      ...(input.label !== undefined ? { label: cleanLabel(input.label) } : {}),
      fuel_type: cleanFuelType(input.fuelType),
      valid_until: input.validUntil || null,
      consumption_norm: input.consumptionNorm ?? null,
      monthly_limit_liters: input.monthlyLimitLiters ?? null,
      note: input.note?.trim() ?? "",
    })
    .eq("id", id)
    .eq("organization_id", session.organization!.id)
    .select("id");
  if (error) return { ok: false, error: cardWriteError(error, "update") };
  if (!data?.length) return { ok: false, error: "notFound" };
  // Сравнение как в резолвере: номер по пробелам с краёв, провайдер без учёта регистра
  // («Hoyer» в реестре, «hoyer» в выписке).
  const keyChanged =
    !!before &&
    ((((before.card_number as string | null) ?? "").trim() !== number) ||
      (((before.provider as string | null) ?? "").trim().toLowerCase() !== provider.toLowerCase()));
  if (keyChanged) await recomputeAfterHandover(session, "card number change");
  revalidatePath("/cards", "layout");
  return { ok: true };
}

export async function setCardStatus(
  id: string,
  status: FuelCardStatus,
): Promise<{ ok: boolean; error?: string }> {
  const session = await requireFuelAccess();
  const orgId = session.organization!.id;
  const supabase = await createClient();
  // Утерянная, заблокированная или архивная карта ни у кого не «на руках». Снятие держателя —
  // тоже передача: без returned в журнале заправки по утерянной карте тихо приписались бы
  // прежнему держателю (решение контролёра 22).
  const returnNoteKey = statusReturnNoteKey(status);
  const returnNote = returnNoteKey ? t(resolveLocale(session.profile?.locale), returnNoteKey) : null;
  if (!returnNote) {
    const { data, error } = await supabase.from("fuel_cards").update({ status })
      .eq("id", id).eq("organization_id", orgId).select("id");
    if (error) return { ok: false, error: cardWriteError(error, "status") };
    if (!data?.length) return { ok: false, error: "notFound" };
    revalidatePath("/cards", "layout");
    return { ok: true };
  }

  const { data: card, error: readErr } = await supabase.from("fuel_cards").select("current_holder_id")
    .eq("id", id).eq("organization_id", orgId).maybeSingle();
  if (readErr) return { ok: false, error: cardWriteError(readErr, "status read") };
  if (!card) return { ok: false, error: "notFound" };
  const prevHolder = (card.current_holder_id as string | null) ?? null;

  // Условие на прежнего держателя: не снять выдачу, случившуюся между чтением и записью, и не
  // записать возврат не тому человеку.
  const base = supabase.from("fuel_cards").update({ status, current_holder_id: null })
    .eq("id", id).eq("organization_id", orgId);
  const { data: changed, error } = await (prevHolder
    ? base.eq("current_holder_id", prevHolder)
    : base.is("current_holder_id", null)).select("id");
  if (error) return { ok: false, error: cardWriteError(error, "status") };
  if (!changed?.length) return { ok: false, error: "errCardNotAvailable" };

  if (prevHolder) {
    const today = todayIn(session.organization!.timezone);
    for (const h of holderChangeHandovers(prevHolder, null, today, returnNote)) {
      const { error: hoErr } = await supabase.from("fuel_card_handovers").insert({
        organization_id: orgId, card_id: id, ...h, recorded_by: session.userId,
      });
      if (hoErr) {
        // Журнал append-only: карта без держателя и без возврата — дыра. Возвращаем держателя
        // (статус остаётся), человек увидит ошибку и повторит.
        console.error("[cards] status returned journal:", id, hoErr.message);
        const { data: back, error: backErr } = await supabase.from("fuel_cards")
          .update({ current_holder_id: prevHolder })
          .eq("id", id).eq("organization_id", orgId).is("current_holder_id", null).select("id");
        if (backErr || !back?.length) {
          console.error("[cards] status holder restore failed, holder cleared without journal:", id, backErr?.message ?? "0 rows");
        }
        return { ok: false, error: "error" };
      }
    }
    await recomputeAfterHandover(session);
  }
  revalidatePath("/cards", "layout");
  return { ok: true };
}

// ── Передача карты (append-only + актуальный держатель на карте) ────────────

export type HandoverInput = {
  cardId: string;
  action: "issued" | "returned";
  /** Кому выдаём (issued) либо от кого принимаем (returned). */
  employeeId: string | null;
  occurredOn: string;
  signatureDataUrl?: string | null;
  /** Подпись стороны фирмы — кто выдал или принял карту (181). */
  companySignatureDataUrl?: string | null;
  companySignerName?: string | null;
  note?: string;
};

/**
 * Обе подписи на месте: водитель и тот, кто карту выдаёт или принимает
 * (запрос фирмы 25.09). Только для мастера передачи — заведение карты с
 * держателем пишет системную строку без подписей, как и раньше.
 */
function signaturesMissing(input: {
  signatureDataUrl?: string | null;
  companySignatureDataUrl?: string | null;
  companySignerName?: string | null;
}): boolean {
  const name = input.companySignerName?.trim() ?? "";
  // Имя уходит в append-only журнал на 10 лет — та же планка 200 символов, что у актов машины.
  return !input.signatureDataUrl || !input.companySignatureDataUrl || !name || name.length > 200;
}

/** PNG подписи в бакет signatures; null — подписи не было. Код ошибки — словарный. */
async function uploadSignature(
  supabase: Awaited<ReturnType<typeof createClient>>,
  path: string,
  dataUrl: string | null | undefined,
  what: string,
): Promise<{ path: string | null } | { error: string }> {
  if (!dataUrl) return { path: null };
  const png = parseSignatureDataUrl(dataUrl);
  if (!png) return { error: "errSignatureInvalid" };
  const { error: upErr } = await supabase.storage
    .from("signatures")
    .upload(path, png, { contentType: "image/png", upsert: false });
  if (upErr) {
    console.error(`[cards] ${what} upload:`, upErr.message);
    return { error: "error" };
  }
  return { path };
}

/**
 * Дата передачи не из будущего: журнал append-only читается по occurred_on, и
 * опечатка «2062» навсегда встала бы первой строкой истории карты.
 */
// Дата передачи не из будущего. Допуск — один день: у телефона водителя может
// быть уже завтра (пояс, сбитые часы), а мастер шлёт localToday(). Возвращает
// код ошибки, не кидает: мастер ждёт { ok:false, error } и показывает словами.
function futureDateError(occurredOn: string, session: SessionContext): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(occurredOn)) return "errDateInFuture";
  const today = todayIn(session.organization!.timezone);
  const limit = new Date(`${today}T00:00:00Z`);
  limit.setUTCDate(limit.getUTCDate() + 1);
  return occurredOn > limit.toISOString().slice(0, 10) ? "errDateInFuture" : null;
}

export async function addCardHandover(
  input: HandoverInput,
): Promise<{ ok: boolean; error?: string }> {
  const session = await requireFuelAccess();
  if (signaturesMissing(input)) return { ok: false, error: "errSignaturesRequired" };
  const result = await recordHandover(session, input);
  // Журнал активности: передача карты — одно из трёх стартовых действий.
  await trackAction(session, "addCardHandover", result.ok ? "ok" : errorResult(result.error));
  return result;
}

async function recordHandover(
  session: SessionContext,
  input: HandoverInput,
): Promise<{ ok: boolean; error?: string }> {
  const supabase = await createClient();
  const orgId = session.organization!.id;
  const dateErr = futureDateError(input.occurredOn, session);
  if (dateErr) return { ok: false, error: dateErr };
  await assertOwned(supabase, "fuel_cards", input.cardId, orgId, "notFound");
  await assertOwned(supabase, "employees", input.employeeId, orgId, "notFound");
  if (input.action === "issued" && !input.employeeId) return { ok: false, error: "error" };
  // Состояние карты проверяем здесь, а не только в списках экрана: выдать
  // заблокированную или чужую карту — журнал с дырой, а он append-only.
  const { data: state } = await supabase
    .from("fuel_cards")
    .select("status, current_holder_id")
    .eq("id", input.cardId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!state) return { ok: false, error: "notFound" };
  if (input.action === "issued" && (state.status !== "active" || state.current_holder_id)) {
    return { ok: false, error: "errCardNotAvailable" };
  }
  if (input.action === "returned" && (!state.current_holder_id || state.current_holder_id !== input.employeeId)) {
    return { ok: false, error: "errCardNotHeld" };
  }

  const stamp = Date.now();
  const driverSig = await uploadSignature(supabase, `${orgId}/cards/${input.cardId}/${stamp}.png`, input.signatureDataUrl, "signature");
  if ("error" in driverSig) return { ok: false, error: driverSig.error };
  const companySig = await uploadSignature(
    supabase,
    `${orgId}/cards/${input.cardId}/${stamp}-company.png`,
    input.companySignatureDataUrl,
    "company signature",
  );
  if ("error" in companySig) return { ok: false, error: companySig.error };

  const { error } = await supabase.from("fuel_card_handovers").insert({
    organization_id: orgId,
    card_id: input.cardId,
    action: input.action,
    employee_id: input.employeeId,
    occurred_on: input.occurredOn,
    signature_path: driverSig.path,
    company_signature_path: companySig.path,
    company_signer_name: companySig.path ? (input.companySignerName?.trim() ?? null) : null,
    note: input.note?.trim() ?? "",
    recorded_by: session.userId,
  });
  if (error) {
    console.error("[cards] handover insert:", error.message);
    return { ok: false, error: "error" };
  }

  // Текущий держатель — производная от последней передачи, но храним на карте
  // ради быстрых списков (как assigned_employee_id у машин).
  // `.select("id")`: ноль строк без ошибки — отказ политики, и без проверки заведение карты
  // отрапортовало бы holderSaved: true при карте на базе.
  const { data: cardRows, error: cardErr } = await supabase
    .from("fuel_cards")
    .update({ current_holder_id: input.action === "issued" ? input.employeeId : null })
    .eq("id", input.cardId)
    .eq("organization_id", orgId)
    .select("id");
  if (cardErr || !cardRows?.length) {
    console.error("[cards] handover holder update:", cardErr?.message ?? "0 rows");
    return { ok: false, error: "error" };
  }

  await recomputeAfterHandover(session);
  revalidatePath("/cards", "layout");
  return { ok: true };
}

/**
 * Замена карты: сдаваемая уходит на базу, новая — водителю, одной транзакцией
 * (функция replace_fuel_card, 124). Две записи журнала связаны operation_id;
 * подпись одна на операцию, путь общий для обеих строк.
 */
async function replaceFuelCardInner(input: {
  oldCardId: string;
  newCardId: string;
  employeeId: string;
  occurredOn: string;
  signatureDataUrl?: string | null;
  companySignatureDataUrl?: string | null;
  companySignerName?: string | null;
  note?: string;
}): Promise<{ ok: boolean; error?: string; labelMoved?: boolean }> {
  const session = await requireFuelAccess();
  if (signaturesMissing(input)) return { ok: false, error: "errSignaturesRequired" };
  const supabase = await createClient();
  const orgId = session.organization!.id;
  const dateErr2 = futureDateError(input.occurredOn, session);
  if (dateErr2) return { ok: false, error: dateErr2 };
  await assertOwned(supabase, "fuel_cards", input.oldCardId, orgId, "notFound");
  await assertOwned(supabase, "fuel_cards", input.newCardId, orgId, "notFound");
  await assertOwned(supabase, "employees", input.employeeId, orgId, "notFound");
  if (input.oldCardId === input.newCardId) return { ok: false, error: "errCardNotAvailable" };

  // Метка переезжает на новую карту (решение 13) — но чужую метку не затираем: у новой карты
  // своя метка означает своё место в листе. Проверяем ДО замены, чтобы не оставить журнал
  // записанным, а метку — нет; человек сначала освободит метку.
  const { data: labels, error: labelErr } = await supabase.from("fuel_cards").select("id, label")
    .eq("organization_id", orgId).in("id", [input.oldCardId, input.newCardId]);
  if (labelErr) {
    console.error("[cards] replace label precheck:", labelErr.message);
    return { ok: false, error: "error" };
  }
  const labelOf = (id: string) => (labels?.find((c) => c.id === id)?.label as string | null) ?? "";
  if (labelOf(input.oldCardId) && labelOf(input.newCardId)) return { ok: false, error: "cardLabelTaken" };

  const stamp = Date.now();
  const driverSig = await uploadSignature(supabase, `${orgId}/cards/${input.newCardId}/${stamp}-replace.png`, input.signatureDataUrl, "replace signature");
  if ("error" in driverSig) return { ok: false, error: driverSig.error };
  const companySig = await uploadSignature(
    supabase,
    `${orgId}/cards/${input.newCardId}/${stamp}-replace-company.png`,
    input.companySignatureDataUrl,
    "replace company signature",
  );
  if ("error" in companySig) return { ok: false, error: companySig.error };

  const { error } = await supabase.rpc("replace_fuel_card", {
    p_org: orgId,
    p_old_card: input.oldCardId,
    p_new_card: input.newCardId,
    p_employee: input.employeeId,
    p_occurred_on: input.occurredOn,
    p_signature_path: driverSig.path,
    p_note: input.note?.trim() ?? "",
    p_company_signature_path: companySig.path,
    p_company_signer_name: companySig.path ? (input.companySignerName?.trim() ?? null) : null,
  });
  if (error) {
    const code = /card_not_held/.test(error.message)
      ? "errCardNotHeld"
      : /card_not_available|card_not_found/.test(error.message)
        ? "errCardNotAvailable"
        : "error";
    if (code === "error") console.error("[cards] replace_fuel_card:", error.message);
    return { ok: false, error: code };
  }
  const labelMoved = await moveCardLabel(supabase, orgId, input.oldCardId, input.newCardId);
  await recomputeAfterHandover(session);
  revalidatePath("/cards", "layout");
  return { ok: true, labelMoved };
}

/**
 * Метка «KURIER N» — место в маршрутном листе, а не пластик: при замене переходит на новую карту
 * (решение 13). Уникальный индекс меток среди неархивных — поэтому сначала снимаем со старой,
 * потом ставим новой. Провал не отменяет саму замену (она уже в журнале): возвращаем false, метку
 * старой пытаемся вернуть. true — перенесено или переносить нечего.
 */
async function moveCardLabel(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  oldCardId: string,
  newCardId: string,
): Promise<boolean> {
  const { data: old, error: readErr } = await supabase.from("fuel_cards").select("label")
    .eq("id", oldCardId).eq("organization_id", orgId).maybeSingle();
  if (readErr || !old) {
    console.error("[cards] replace label read:", readErr?.message ?? "not found");
    return false;
  }
  const label = (old.label as string | null) ?? "";
  if (!label) return true;

  // Второй слой к проверке до замены: чужую непустую метку не затираем никогда.
  const { data: fresh, error: freshErr } = await supabase.from("fuel_cards").select("label")
    .eq("id", newCardId).eq("organization_id", orgId).maybeSingle();
  if (freshErr || !fresh) {
    console.error("[cards] replace label target read:", freshErr?.message ?? "not found");
    return false;
  }
  if (((fresh.label as string | null) ?? "") !== "") {
    console.error("[cards] replace label target already labeled:", newCardId);
    return false;
  }

  const { data: cleared, error: clearErr } = await supabase.from("fuel_cards").update({ label: "" })
    .eq("id", oldCardId).eq("organization_id", orgId).select("id");
  if (clearErr || !cleared?.length) {
    console.error("[cards] replace label clear:", clearErr?.message ?? "0 rows");
    return false;
  }
  const { data: set, error: setErr } = await supabase.from("fuel_cards").update({ label })
    .eq("id", newCardId).eq("organization_id", orgId).select("id");
  if (setErr || !set?.length) {
    console.error("[cards] replace label set:", setErr?.message ?? "0 rows");
    const { data: back, error: backErr } = await supabase.from("fuel_cards").update({ label })
      .eq("id", oldCardId).eq("organization_id", orgId).select("id");
    if (backErr || !back?.length) {
      console.error("[cards] replace label restore:", oldCardId, backErr?.message ?? "0 rows");
    }
    return false;
  }
  return true;
}

/** Замена карты — вторая ветка мастера передачи; в журнал активности как и выдача. */
export async function replaceFuelCard(input: Parameters<typeof replaceFuelCardInner>[0]) {
  const result = await replaceFuelCardInner(input);
  await trackAction(await getSessionContext(), "replaceFuelCard", result.ok ? "ok" : errorResult(result.error));
  return result;
}

// ── PIN ─────────────────────────────────────────────────────────────────────

export async function saveCardPin(
  cardId: string,
  pin: string,
): Promise<{ ok: boolean; error?: string }> {
  const session = await requireFuelAccess();
  const orgId = session.organization!.id;
  const supabase = await createClient();
  await assertOwned(supabase, "fuel_cards", cardId, orgId, "notFound");
  const value = pin.trim();
  const ok = value
    ? await setCardPin(orgId, cardId, value, session.userId)
    : await clearCardPin(orgId, cardId);
  if (!ok) return { ok: false, error: "error" };
  revalidatePath("/cards", "layout");
  return { ok: true };
}

/** Показать PIN. Факт просмотра пишется в журнал внутри revealCardPin. */
export async function showCardPin(
  cardId: string,
): Promise<{ ok: boolean; pin?: string; error?: string }> {
  const session = await requireFuelAccess();
  const orgId = session.organization!.id;
  const supabase = await createClient();
  await assertOwned(supabase, "fuel_cards", cardId, orgId, "notFound");
  const pin = await revealCardPin(orgId, cardId, session.userId);
  if (!pin) return { ok: false, error: "notFound" };
  revalidatePath(`/cards/registry/${cardId}`);
  return { ok: true, pin };
}
