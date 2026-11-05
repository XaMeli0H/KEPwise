// src/lib/actions/cards.ts — топливные карты: реестр, передачи под подпись, PIN.
// Гард: модуль 'fuel'. Журнал передач append-only (экшенов правки/удаления нет).
"use server";

import { revalidatePath } from "next/cache";
import { todayIn } from "@/lib/i18n/datetime";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { canEditModule, getSessionContext, hasOrgContext, refuseEdit } from "@/lib/auth/session";
import { uploadSignature } from "@/lib/signatures/upload-server";
import { clearCardPin, revealCardPin, setCardPin } from "@/lib/cards/pins";
import { carrySupportSession } from "@/lib/platform/support-session";
import { assertOwned } from "./ownership";
import { errorResult, trackAction } from "@/lib/activity/track-server";
import type { FuelCardFuelType, FuelCardStatus, SessionContext } from "@/types/database";
import { CARD_FUEL_TYPES } from "@/lib/cards/units";
import { cardUniqueError } from "@/lib/cards/unique-error";
import { cardPositiveOrNull, isValidPin, statusTransitionAllowed } from "@/lib/cards/logic";
import { CARD_CREATED_NOTE_KEY, holderChangeHandovers, statusReturnNoteKey } from "@/lib/cards/holder-change";
import { systemHandoverDate } from "@/lib/cards/journal-date";
import {
  cleanVoidReason,
  handoverDateDbErrorKey,
  handoverDateError,
  moveCardErrorKey,
  voidHandoverErrorKey,
} from "@/lib/cards/corrections";
import { t, resolveLocale } from "@/lib/i18n/messages";
import { recordAuditEvent } from "@/lib/audit/log";
import { recomputeQuietly, recomputeTransactions } from "@/lib/fuel-audit/recompute-server";
import { halvesBetween, recomputeFindingsQuietly } from "@/lib/fuel-audit/findings-server";
import { loadCompanyCards } from "@/lib/fuel-audit/query";
import { cardNumberElsewhere, companyCardNumberTaken } from "@/lib/fuel-audit/company-check";
import { fuelOrgId } from "@/lib/fuel-audit/fuel-org";
import {
  canEditAnyCards,
  canEditCardsIn,
  cardOrgOf,
  cardReadOrgIds,
  employeeOrgOf,
  handoverOrgOf,
} from "@/lib/cards/scope-server";
import type { OrgSessionContext } from "@/lib/auth/session";

/**
 * Журнал передач изменился — привязка заправок к водителю тоже (спек § 5.1). Передача уже записана:
 * провал пересчёта её не отменяет, только пишется в лог (догонит следующий пересчёт: импорт,
 * цена, другая передача; кнопки «Пересчитать» в разделе больше нет).
 *
 * Всегда с областью: заправки этих карт (по `card_id` и по номеру) и только половины счёта, в
 * которые они попадают (ночной аудит 27.09, перф: каждая подпись выдачи гнала пересчёт всей
 * истории фирмы и «висела» секундами). Безопасно: передача меняет держателя ТОЛЬКО этой карты,
 * а резолвер привязывает к держателю лишь её строки. Карта живёт в депо, а её заправки — в
 * общем топливе фирмы (230, голова): область ищется там, одним проходом на всю компанию.
 *
 * Правка НОМЕРА карты (`fullHere`) сверх области — полный проход топлива фирмы: он подбирает
 * и `no_card`-строки, у которых карты не было вовсе (резолвер ищет карту по `card_number_raw`,
 * по `card_id` их не найти). Прежний номер — в `extraNumbers`: строки старого номера тоже
 * должны отвязаться (QA 28.09, S2).
 * Проход под правом `fuel: edit` и клиентом пользователя, а не сервисным ключом (ср. `RecomputeScope`).
 */
async function recomputeAfterHandover(
  session: SessionContext,
  why: string,
  cardIds: string[],
  opts: { fullHere?: boolean; extraNumbers?: string[] } = {},
  /** Локация карт (05.11): в виде фирмы это депо карты, а не активная головная. */
  cardOrg: string = session.organization!.id,
): Promise<void> {
  const orgId = cardOrg;
  // Заправки и находки — общее топливо фирмы (230); карты — в локации (`orgId`).
  const fuelOrg = fuelOrgId(session);
  const tz = session.organization!.timezone;
  try {
    if (opts.fullHere) {
      const { failed } = await recomputeTransactions(orgId, tz);
      if (failed > 0) console.error(`[cards] fuel recompute after ${why}: failed rows`, failed);
      await recomputeFindingsQuietly(fuelOrg, tz, `cards: ${why}`);
    }
    const supabase = await createClient();
    const { data: cards, error } = await supabase.from("fuel_cards").select("card_number")
      .eq("organization_id", orgId).in("id", cardIds);
    if (error) throw new Error(error.message);
    const numbers = [
      ...(cards ?? []).map((c) => c.card_number as string),
      ...(opts.extraNumbers ?? []),
    ].map((n) => n.trim()).filter(Boolean);
    await recomputeQuietly(orgId, tz, `cards: ${why}`, {
      scope: { cardIds, cardNumbers: numbers },
      client: supabase,
    });
    // Полный проход уже пересчитал находки фирмы целиком.
    if (opts.fullHere) return;
    // Половины — от первой до последней заправки этих карт (по id и по номеру: смена
    // статуса на «архив» может перевесить строки номера на другую карту, решение 13).
    // Номер ищется и вторым значением документа — так же, как в области пересчёта.
    const edge = (column: "card_id" | "card_number_raw" | "card_label_raw", values: string[], ascending: boolean) =>
      values.length
        ? supabase.from("fuel_transactions").select("occurred_local").eq("organization_id", fuelOrg)
            .in(column, values).order("occurred_local", { ascending }).limit(1).maybeSingle()
        : Promise.resolve({ data: null, error: null });
    const edges = await Promise.all([
      edge("card_id", cardIds, true), edge("card_id", cardIds, false),
      edge("card_number_raw", numbers, true), edge("card_number_raw", numbers, false),
      edge("card_label_raw", numbers, true), edge("card_label_raw", numbers, false),
    ]);
    const failedEdge = edges.find((e) => e.error);
    if (failedEdge?.error) throw new Error(failedEdge.error.message);
    const days = edges
      .map((e) => (e.data ? String((e.data as { occurred_local: string }).occurred_local).slice(0, 10) : null))
      .filter((d): d is string => !!d)
      .sort();
    if (!days.length) return; // заправок у карт нет — находкам нечего менять
    const halves = halvesBetween(days[0], days[days.length - 1]);
    await recomputeFindingsQuietly(fuelOrg, tz, `cards: ${why}`, { halves });
  } catch (e) {
    console.error(`[cards] fuel recompute after ${why}:`, e);
  }
}

/**
 * Вход в действие без конкретной карты (заведение): право «Топливо: изменять» хотя бы в одной
 * локации вида; локацию проверяет само действие.
 */
async function requireFuelAccess() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  if (!canEditModule(session, "fuel") && !canEditAnyCards(session)) throw refuseEdit(session);
  return session;
}

/**
 * Гард действия с КАРТОЙ (05.11, вся фирма): карта ищется среди локаций вида человека, а
 * писать дальше — в её локацию (`orgId`), с правом «Топливо: изменять» именно там. Вне вида
 * фирмы это та же активная локация и то же право, что раньше.
 */
async function requireCard(cardId: string): Promise<{ session: OrgSessionContext; orgId: string }> {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  const supabase = await createClient();
  const orgId = await cardOrgOf(supabase, session, cardId);
  if (!orgId) throw new ActionError("notFound");
  if (!canEditCardsIn(session, orgId)) throw refuseEdit(session);
  return { session, orgId };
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
  /** Локация новой карты (только addCard, вид фирмы 05.11); нет — активная. */
  orgId?: string | null;
};

const LABEL_MAX = 40;

function cleanFuelType(value: FuelCardFuelType | undefined): FuelCardFuelType {
  return value && CARD_FUEL_TYPES.includes(value) ? value : "diesel";
}

function cleanLabel(value: unknown): string {
  return typeof value === "string" ? value.trim().slice(0, LABEL_MAX) : "";
}

/**
 * Норма и лимит карты: 0 — «без нормы / без лимита» (ночной аудит 27.09: ноль упирался
 * в `check (> 0)` базы и давал немое «Ошибка»), отрицательное — отказ с причиной.
 */
function cardNumbers(input: CardInput): { norm: number | null; limit: number | null } | null {
  const norm = cardPositiveOrNull(input.consumptionNorm);
  const limit = cardPositiveOrNull(input.monthlyLimitLiters);
  if (norm === "invalid" || limit === "invalid") return null;
  return { norm, limit };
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
  // Локация новой карты (05.11): в виде фирмы человек выбирает депо в форме; только из
  // локаций вида и только с правом «Топливо: изменять» там.
  const orgId = input.orgId || session.organization.id;
  if (!cardReadOrgIds(session).includes(orgId) || !canEditCardsIn(session, orgId)) throw refuseEdit(session);
  const number = input.cardNumber.trim();
  if (!number) return { ok: false, error: "error" };
  const nums = cardNumbers(input);
  if (!nums) return { ok: false, error: "invalid_amount" };
  const supabase = await createClient();

  // Держателя проверяем до заведения карты: иначе карта осталась бы без обещанного держателя.
  const holderId = input.holderId || null;
  if (holderId) {
    const { data: holder } = await supabase.from("employees").select("id")
      .eq("id", holderId).eq("organization_id", orgId).is("archived_at", null).maybeSingle();
    if (!holder) return { ok: false, error: "notFound" };
  }

  // Номер уникален по КОМПАНИИ (201, ревью S6): индекс ловит только свою локацию, а резолвер
  // узнаёт карту по номеру во всей компании — вторая живая карта с тем же номером в другом
  // депо забрала бы заправки первой. Нужна та карта здесь — её переносят, а не заводят заново.
  try {
    const provider = input.provider.trim() || "Hoyer";
    if (cardNumberElsewhere(await loadCompanyCards(orgId), orgId, provider, number)) {
      await trackAction(session, "addCard", errorResult("errCardNumberInOtherLocation"));
      return { ok: false, error: "errCardNumberInOtherLocation" };
    }
  } catch (e) {
    // Не проверили — не заводим: дубль номера тихо переписал бы привязку заправок.
    console.error("[cards] company number check:", e);
    return { ok: false, error: "error" };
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
      consumption_norm: nums.norm,
      monthly_limit_liters: nums.limit,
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
    }, orgId);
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
  const { session, orgId } = await requireCard(id);
  const number = input.cardNumber.trim();
  if (!number) return { ok: false, error: "error" };
  const nums = cardNumbers(input);
  if (!nums) return { ok: false, error: "invalid_amount" };
  const provider = input.provider.trim() || "Hoyer";
  const supabase = await createClient();
  // Номер и провайдер — ключ, по которому строка выписки находит карту
  // (`card_number_raw`, спек § 5.1). Исправили опечатку в номере — прежние заправки
  // обязаны перепривязаться, иначе они навсегда останутся «карта неизвестна», а
  // заправки по старому номеру — за этой картой. Читаем ДО правки: после неё
  // сравнивать уже не с чем.
  const { data: before } = await supabase
    .from("fuel_cards")
    .select("provider, card_number, status")
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();
  // Новый номер живой карты — та же уникальность по КОМПАНИИ, что у addCard (201, S6):
  // исправленная «опечатка» могла совпасть с живой картой депо, и резолвер отдал бы
  // заправки одной из двух. Проверяем только смену ключа — прежний номер уже был принят.
  if (
    before &&
    (before.status as string) !== "archived" &&
    ((((before.card_number as string | null) ?? "").trim() !== number) ||
      (((before.provider as string | null) ?? "").trim().toLowerCase() !== provider.toLowerCase()))
  ) {
    const taken = await companyCardNumberTaken(orgId, provider, number);
    if (taken === undefined) return { ok: false, error: "error" };
    if (taken) {
      await trackAction(session, "updateCard", errorResult("errCardNumberInOtherLocation"));
      return { ok: false, error: "errCardNumberInOtherLocation" };
    }
  }
  const { data, error } = await supabase
    .from("fuel_cards")
    .update({
      provider,
      card_number: number,
      ...(input.label !== undefined ? { label: cleanLabel(input.label) } : {}),
      fuel_type: cleanFuelType(input.fuelType),
      valid_until: input.validUntil || null,
      consumption_norm: nums.norm,
      monthly_limit_liters: nums.limit,
      note: input.note?.trim() ?? "",
    })
    .eq("id", id)
    .eq("organization_id", orgId)
    .select("id");
  if (error) return { ok: false, error: cardWriteError(error, "update") };
  if (!data?.length) return { ok: false, error: "notFound" };
  // Сравнение как в резолвере: номер по пробелам с краёв, провайдер без учёта регистра
  // («Hoyer» в реестре, «hoyer» в выписке).
  const keyChanged =
    !!before &&
    ((((before.card_number as string | null) ?? "").trim() !== number) ||
      (((before.provider as string | null) ?? "").trim().toLowerCase() !== provider.toLowerCase()));
  if (keyChanged) {
    await recomputeAfterHandover(session, "card number change", [id], {
      fullHere: true,
      extraNumbers: [((before?.card_number as string | null) ?? "")],
    }, orgId);
  }
  revalidatePath("/cards", "layout");
  return { ok: true };
}

export async function setCardStatus(
  id: string,
  status: FuelCardStatus,
): Promise<{ ok: boolean; error?: string }> {
  const { session, orgId } = await requireCard(id);
  const supabase = await createClient();
  // Утерянная, заблокированная или архивная карта ни у кого не «на руках». Снятие держателя —
  // тоже передача: без returned в журнале заправки по утерянной карте тихо приписались бы
  // прежнему держателю (решение контролёра 22).
  const returnNoteKey = statusReturnNoteKey(status);
  const returnNote = returnNoteKey ? t(resolveLocale(session.profile?.locale), returnNoteKey) : null;
  // Переход проверяем по текущему статусу (ночной аудит 27.09): архивная карта уходит
  // только «в работу» — «Заблокировать» возвращал её в списки заблокированной.
  const { data: current, error: curErr } = await supabase.from("fuel_cards").select("status, provider, card_number")
    .eq("id", id).eq("organization_id", orgId).maybeSingle();
  if (curErr) return { ok: false, error: cardWriteError(curErr, "status read") };
  if (!current) return { ok: false, error: "notFound" };
  if (!statusTransitionAllowed(current.status as FuelCardStatus, status)) {
    return { ok: false, error: "errCardStatusTransition" };
  }
  // Из архива карта снова «живая» — а её номер, пока она лежала в архиве, могли завести
  // живой картой в другой локации компании (архивные в проверке addCard не в счёт). Два
  // живых номера — резолвер отдаёт заправки одной из них (201, S6).
  if (current.status === "archived" && status !== "archived") {
    const taken = await companyCardNumberTaken(
      orgId, (current.provider as string | null) ?? "", (current.card_number as string | null) ?? "",
    );
    if (taken === undefined) return { ok: false, error: "error" };
    if (taken) {
      await trackAction(session, "setCardStatus", errorResult("errCardNumberInOtherLocation"));
      return { ok: false, error: "errCardNumberInOtherLocation" };
    }
  }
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
    // Возврат — не раньше последней записи журнала: выдачу могли датировать завтрашним
    // днём (допуск пояса), и возврат «сегодня» встал бы в ленту перед ней.
    const today = await systemHandoverDate(supabase, orgId, id, todayIn(session.organization!.timezone));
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
    await recomputeAfterHandover(session, "status", [id], {}, orgId);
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

/**
 * Дата последней записи журнала карты — нижняя граница даты новой передачи
 * (`handoverBeforeLast`). null — журнал пуст. Отказ чтения — отказ записи: без
 * границы опечатка в дате ложилась бы в append-only журнал навсегда.
 */
async function lastHandoverOn(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  cardId: string,
): Promise<{ on: string | null } | { error: string }> {
  const { data, error } = await supabase
    .from("fuel_card_handovers")
    .select("occurred_on")
    .eq("organization_id", orgId)
    .eq("card_id", cardId)
    // Отменённая запись (198) нижней границей не служит — так же считает триггер 195.
    .is("voided_at", null)
    .order("occurred_on", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) {
    console.error("[cards] last handover read:", error.message);
    return { error: "error" };
  }
  return { on: (data?.occurred_on as string | undefined) ?? null };
}

/**
 * День последнего переноса карты В ЭТУ локацию (198, QA 28.09 T2) — вторая нижняя граница
 * даты передачи: выдача в новом депо датой до переноса приписала бы водителю чужой период.
 * Та же функция базы, что в триггере порядка дат (`fuel_card_move_day`). Отказ чтения —
 * отказ записи, как у `lastHandoverOn`.
 */
async function lastMoveOn(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  cardId: string,
): Promise<{ on: string | null } | { error: string }> {
  const { data, error } = await supabase.rpc("fuel_card_move_day", { p_org: orgId, p_card: cardId });
  if (error) {
    console.error("[cards] move day read:", error.message);
    return { error: "error" };
  }
  return { on: typeof data === "string" && data ? data : null };
}

/** Обе нижние границы даты передачи одной карты → код отказа или null. */
async function handoverDateRefusal(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  cardId: string,
  occurredOn: string,
): Promise<string | null> {
  const [last, moved] = await Promise.all([
    lastHandoverOn(supabase, orgId, cardId),
    lastMoveOn(supabase, orgId, cardId),
  ]);
  if ("error" in last) return last.error;
  if ("error" in moved) return moved.error;
  return handoverDateError(occurredOn, last.on, moved.on);
}

export async function addCardHandover(
  input: HandoverInput,
): Promise<{ ok: boolean; error?: string; movedTo?: string; labelDropped?: string }> {
  const { session, orgId: cardOrg } = await requireCard(input.cardId);
  if (signaturesMissing(input)) return { ok: false, error: "errSignaturesRequired" };
  // Выдача водителю другого депо (решение владельца 05.11): карта сама переезжает в его
  // локацию и сразу выдаётся. База выдаёт карту только человеку её штата (124/198,
  // `employee_not_found`), поэтому сначала перенос — той же функцией, что «Перенести в
  // локацию» (право «Топливо: изменять» в обеих, карта не на руках), потом выдача.
  let orgId = cardOrg;
  let movedTo: string | undefined;
  // Метку, снятую переносом (в депо водителя такая же уже занята), молча не теряем (U4):
  // мастер скажет о ней словами, как форма «Перенести в локацию».
  let labelDropped: string | undefined;
  if (input.action === "issued" && input.employeeId) {
    const supabase = await createClient();
    const empOrg = await employeeOrgOf(supabase, session, input.employeeId);
    if (!empOrg) return { ok: false, error: "notFound" };
    if (empOrg !== cardOrg) {
      if (!canEditCardsIn(session, empOrg)) throw refuseEdit(session);
      // Всё, на чём выдача может споткнуться ПОСЛЕ переноса, проверяем ДО него: иначе карта
      // уехала бы в чужое депо и осталась там невыданной. Дата — не раньше дня переноса
      // (сегодня, триггер 198), карта активна и свободна, дата не из будущего.
      const dateErr = futureDateError(input.occurredOn, session);
      if (dateErr) return { ok: false, error: dateErr };
      if (input.occurredOn < todayIn(session.organization.timezone)) return { ok: false, error: "errHandoverBeforeMove" };
      const { data: state } = await supabase.from("fuel_cards").select("status, current_holder_id")
        .eq("id", input.cardId).eq("organization_id", cardOrg).maybeSingle();
      if (!state || state.status !== "active" || state.current_holder_id) return { ok: false, error: "errCardNotAvailable" };
      const moved = await moveCard(session, input.cardId, cardOrg, empOrg, false);
      if (!moved.ok) return { ok: false, error: moved.error };
      orgId = empOrg;
      movedTo = empOrg;
      labelDropped = moved.labelBefore;
    }
  }
  const result = {
    ...(await recordHandover(session, input, orgId)),
    ...(movedTo ? { movedTo } : {}),
    ...(labelDropped ? { labelDropped } : {}),
  };
  // Журнал активности: передача карты — одно из трёх стартовых действий.
  await trackAction(session, "addCardHandover", result.ok ? "ok" : errorResult(result.error));
  return result;
}

async function recordHandover(
  session: SessionContext,
  input: HandoverInput,
  /** Локация карты (05.11): действие уже проверило право в ней. */
  orgId: string,
): Promise<{ ok: boolean; error?: string }> {
  const supabase = await createClient();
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
  const dateRefusal = await handoverDateRefusal(supabase, orgId, input.cardId, input.occurredOn);
  if (dateRefusal) return { ok: false, error: dateRefusal };

  const stamp = Date.now();
  const driverSig = await uploadSignature(supabase, `${orgId}/cards/${input.cardId}/${stamp}.png`, input.signatureDataUrl, "[cards] signature");
  if ("error" in driverSig) return { ok: false, error: driverSig.error };
  const companySig = await uploadSignature(
    supabase,
    `${orgId}/cards/${input.cardId}/${stamp}-company.png`,
    input.companySignatureDataUrl,
    "[cards] company signature",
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
    // Второй слой — триггер порядка дат (195/198): гонка с параллельной передачей или
    // переносом доходит сюда его кодом, и человек видит причину, а не «Ошибка».
    const dateKey = handoverDateDbErrorKey(error.message);
    if (dateKey) return { ok: false, error: dateKey };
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

  await recomputeAfterHandover(session, "handover", [input.cardId], {}, orgId);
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
  // Сдаваемая карта решает локацию (05.11): новая карта и водитель — из того же депо
  // (функция replace_fuel_card пишет обе строки в одну локацию).
  const { session, orgId } = await requireCard(input.oldCardId);
  if (signaturesMissing(input)) return { ok: false, error: "errSignaturesRequired" };
  const supabase = await createClient();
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

  // Дата замены — не раньше последней записи журнала ни одной из двух карт. Второй слой —
  // в самой функции replace_fuel_card (189): она пишет обе строки одной транзакцией.
  // И не раньше дня переноса ни одной из них в эту локацию (198, T2).
  for (const cardId of [input.oldCardId, input.newCardId]) {
    const refusal = await handoverDateRefusal(supabase, orgId, cardId, input.occurredOn);
    if (refusal) return { ok: false, error: refusal };
  }

  const stamp = Date.now();
  const driverSig = await uploadSignature(supabase, `${orgId}/cards/${input.newCardId}/${stamp}-replace.png`, input.signatureDataUrl, "[cards] replace signature");
  if ("error" in driverSig) return { ok: false, error: driverSig.error };
  const companySig = await uploadSignature(
    supabase,
    `${orgId}/cards/${input.newCardId}/${stamp}-replace-company.png`,
    input.companySignatureDataUrl,
    "[cards] replace company signature",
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
        : handoverDateDbErrorKey(error.message)
          ? (handoverDateDbErrorKey(error.message) as string)
          : /employee_not_found/.test(error.message)
            ? "errEmployeeNotFound"
            : "error";
    if (code === "error") console.error("[cards] replace_fuel_card:", error.message);
    return { ok: false, error: code };
  }
  const labelMoved = await moveCardLabel(supabase, orgId, input.oldCardId, input.newCardId);
  await recomputeAfterHandover(session, "replace", [input.oldCardId, input.newCardId], {}, orgId);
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

// ── Исправления: перенос в другую локацию и отмена ошибочной передачи (198) ──

/**
 * Перенести карту в другую локацию компании (решение владельца 28.09). Выписку и счёт
 * Hoyer получает фирма, топливо по депо не делится — поэтому перенос меняет только
 * локацию карты: с ней едут журнал передач, PIN и просмотры PIN, а заправки, выписки и
 * счета остаются там, куда загружена выписка. Все проверки — в функции базы
 * `move_fuel_card_to_location` (обе локации одной компании, право «Топливо: изменять» в
 * обеих, карта не на руках); здесь — первый слой и след в журнале обеих локаций.
 * Отмена — перенос обратно тем же пунктом меню из новой локации.
 */
// Подписи карт лежат в бакете по пути с id ИСХОДНОЙ локации (перенос пути не меняет), а
// политика чтения бакета (044) требует членства в ней. Будущий акт/PDF передачи карты читает
// их служебным ключом после гарда — иначе в новой локации подписи «пропадут».
export async function moveCardToLocation(
  cardId: string,
  targetId: string,
  /**
   * Вернуть метку, снятую прошлым переносом из `targetId` (QA 28.09, U4). Человек отмечает
   * это в форме; база вернёт метку, только если она там свободна.
   */
  restoreLabel = false,
): Promise<{ ok: boolean; error?: string; labelBefore?: string; labelRestored?: string }> {
  const { session, orgId } = await requireCard(cardId);
  return moveCard(session, cardId, orgId, targetId, restoreLabel);
}

/**
 * Перенос карты из её локации `orgId` в `targetId` — общий для «Перенести в локацию» и выдачи
 * водителю другого депо (05.11). Сравнение — с локацией КАРТЫ, не с активной: из головной
 * карту депо можно перенести и в саму головную.
 */
async function moveCard(
  session: OrgSessionContext,
  cardId: string,
  orgId: string,
  targetId: string,
  restoreLabel: boolean,
): Promise<{ ok: boolean; error?: string; labelBefore?: string; labelRestored?: string }> {
  if (!session.depots.some((d) => d.id === targetId) || targetId === orgId) {
    return { ok: false, error: targetId === orgId ? "errSameLocation" : "errNoRightsHere" };
  }
  const supabase = await createClient();
  await assertOwned(supabase, "fuel_cards", cardId, orgId, "notFound");
  // Поддержка платформы (01.10): право записи в депо база даёт только по сессии на нём
  // самом (`edit_org_ids` 197) — переносим сессию на цель с той же причиной и сроком,
  // как при смене локации в шапке. Без живой сессии на текущей — отказ.
  if (session.observerMode) {
    // Карта на руках — база всё равно откажет; проверяем ДО переноса сессии, иначе
    // в журнале клиента оставался «вход» поддержки в депо без всякого переноса (qa 01.10).
    const { data: card } = await supabase.from("fuel_cards").select("current_holder_id").eq("id", cardId).maybeSingle();
    if (card?.current_holder_id) return { ok: false, error: "errCardHeldMove" };
    if (!(await carrySupportSession(supabase, session.userId, orgId, targetId))) {
      return { ok: false, error: "errNoRightsHere" };
    }
  }
  const { data, error } = await supabase.rpc("move_fuel_card_to_location", {
    p_card: cardId, p_target: targetId, p_restore_label: restoreLabel === true,
  });
  if (error) {
    const key = moveCardErrorKey(error.message);
    if (key === "error") console.error("[cards] move_fuel_card_to_location:", error.message);
    return { ok: false, error: key };
  }
  const result = (data && typeof data === "object" && !Array.isArray(data) ? data : {}) as Record<string, unknown>;
  // След в журнале ОБЕИХ локаций: из старой карта «уехала», в новой — «приехала». Перенос уже
  // случился — провал журнала только в лог, отменять из-за него нечего (и нечем).
  await Promise.all(
    [orgId, targetId].map(async (organizationId) => {
      try {
        await recordAuditEvent({
          organizationId, actorId: session.userId,
          entityType: "fuel_card", entityId: cardId, action: "moved_location", payload: result,
        });
      } catch (e) {
        console.error("[cards] move audit:", organizationId, e);
      }
    }),
  );
  // Без revalidatePath: карточка в этой локации после переноса — 404, и перерисовка в ответе
  // действия показала бы его вместо формы. Клиент уводит в реестр и обновляет его сам.
  // Метку снимают или возвращают молча нельзя (QA 28.09, U4): форма скажет об этом словами.
  const labelBefore = typeof result.label_before === "string" ? result.label_before : "";
  const labelRestored = typeof result.label_restored === "string" ? result.label_restored : "";
  return { ok: true, labelBefore: labelBefore || undefined, labelRestored: labelRestored || undefined };
}

/**
 * Отменить ошибочную передачу (решение владельца 28.09). Журнал append-only — строка
 * остаётся с пометкой, причиной и автором отмены, подписи на месте. Отменить можно только
 * последнюю неотменённую запись карты; замена отменяется целиком (обе строки операции).
 * Держателя пересчитывает функция базы `void_fuel_card_handover`: отменили выдачу — карта на
 * базе, отменили возврат — снова у того, от кого приняли.
 */
export async function voidCardHandover(
  handoverId: string,
  reason: string,
): Promise<{ ok: boolean; error?: string }> {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  const why = cleanVoidReason(reason);
  if (!why) return { ok: false, error: "errVoidReasonRequired" };
  const supabase = await createClient();
  // Локация записи — локация карты (05.11): отмена из головной для карты депо.
  const orgId = await handoverOrgOf(supabase, session, handoverId);
  if (!orgId) return { ok: false, error: "notFound" };
  if (!canEditCardsIn(session, orgId)) throw refuseEdit(session);
  const { data, error } = await supabase.rpc("void_fuel_card_handover", {
    p_org: orgId, p_handover: handoverId, p_reason: why,
  });
  if (error) {
    const key = voidHandoverErrorKey(error.message);
    if (key === "error") console.error("[cards] void_fuel_card_handover:", error.message);
    return { ok: false, error: key };
  }
  const result = (data && typeof data === "object" && !Array.isArray(data) ? data : {}) as {
    voided?: string[]; cards?: { card_id: string; holder_id: string | null }[];
  };
  const cardIds = (result.cards ?? []).map((c) => c.card_id);
  try {
    await recordAuditEvent({
      organizationId: orgId, actorId: session.userId,
      entityType: "fuel_card", entityId: cardIds[0] ?? handoverId,
      action: "handover_voided", payload: { ...result, reason: why },
    });
  } catch (e) {
    console.error("[cards] void audit:", handoverId, e);
  }
  // Держатель изменился — привязка заправок к водителю тоже (как после любой передачи).
  if (cardIds.length) await recomputeAfterHandover(session, "void", cardIds, {}, orgId);
  revalidatePath("/cards", "layout");
  return { ok: true };
}

// ── PIN ─────────────────────────────────────────────────────────────────────

export async function saveCardPin(
  cardId: string,
  pin: string,
): Promise<{ ok: boolean; error?: string }> {
  const { session, orgId } = await requireCard(cardId);
  const value = typeof pin === "string" ? pin.trim() : "";
  // Пустое поле больше НЕ стирает PIN (ночной аудит 27.09): «Сохранить» без ввода молча
  // удаляло единственную копию. Удаление — отдельное действие с подтверждением.
  if (!isValidPin(value)) return { ok: false, error: "errPinFormat" };
  const supabase = await createClient();
  await assertOwned(supabase, "fuel_cards", cardId, orgId, "notFound");
  const ok = await setCardPin(orgId, cardId, value, session.userId);
  if (!ok) return { ok: false, error: "error" };
  revalidatePath("/cards", "layout");
  return { ok: true };
}

/**
 * Убрать PIN карты — отдельной кнопкой с подтверждением. Факт — в журнал фирмы
 * (кто и когда): PIN единственный, и «куда он делся» — первый вопрос.
 */
export async function deleteCardPin(cardId: string): Promise<{ ok: boolean; error?: string }> {
  const { session, orgId } = await requireCard(cardId);
  const supabase = await createClient();
  await assertOwned(supabase, "fuel_cards", cardId, orgId, "notFound");
  const ok = await clearCardPin(orgId, cardId);
  if (!ok) return { ok: false, error: "error" };
  try {
    await recordAuditEvent({
      organizationId: orgId, actorId: session.userId,
      entityType: "fuel_card", entityId: cardId, action: "pin_cleared", payload: {},
    });
  } catch (e) {
    console.error("[cards] pin cleared audit:", cardId, e);
  }
  revalidatePath("/cards", "layout");
  return { ok: true };
}

/**
 * Показать PIN. Факт просмотра пишется в журнал внутри revealCardPin — и если он не
 * лёг, PIN не отдаётся (fail-closed): «каждый просмотр виден» — контракт, а не пожелание.
 */
export async function showCardPin(
  cardId: string,
): Promise<{ ok: boolean; pin?: string; error?: string }> {
  const { session, orgId } = await requireCard(cardId);
  const supabase = await createClient();
  await assertOwned(supabase, "fuel_cards", cardId, orgId, "notFound");
  const r = await revealCardPin(orgId, cardId, session.userId);
  if ("error" in r) return { ok: false, error: r.error };
  revalidatePath(`/cards/registry/${cardId}`);
  return { ok: true, pin: r.pin };
}
