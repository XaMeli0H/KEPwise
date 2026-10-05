// Плашка подписки над контентом — ЧИСТАЯ логика (решение владельца 05.10).
//
// Пробный период молчит, пока до конца больше недели: срок виден на «Подписке и
// счёте», и плашка весь месяц на каждом экране только приучала её не замечать.
// За 7 дней — жёлтая, за 3 — красная со ссылкой на оплату. Видят её только те, кто
// может что-то сделать: админ и держатель права «Подписка и счёт». Водителю срок
// чужого договора ничего не говорит.
//
// «Только просмотр» — другое дело: запись закрыта для ВСЕХ, и каждый должен
// понимать, почему кнопки не работают. Эту плашку видят все.
import type { BillingContext } from "@/types/database";

/** С этого числа оставшихся дней пробная плашка появляется (жёлтая). */
export const TRIAL_WARN_DAYS = 7;
/** С этого числа — красная, со ссылкой на оплату. */
export const TRIAL_URGENT_DAYS = 3;

export type BillingBannerState =
  | { kind: "read_only"; showPay: boolean }
  | { kind: "trial"; severity: "warning" | "danger"; daysLeft: number; showPay: boolean };

export function billingBannerState(billing: BillingContext, canSeeBilling: boolean): BillingBannerState | null {
  if (billing.accessLevel === "read_only") return { kind: "read_only", showPay: canSeeBilling };
  if (!billing.inTrial || !canSeeBilling) return null;
  // Без даты конца триала сроку неоткуда взяться — молчим, а не пугаем «0 дней».
  if (billing.daysLeft == null || billing.daysLeft > TRIAL_WARN_DAYS) return null;
  const urgent = billing.daysLeft <= TRIAL_URGENT_DAYS;
  return { kind: "trial", severity: urgent ? "danger" : "warning", daysLeft: billing.daysLeft, showPay: urgent };
}
