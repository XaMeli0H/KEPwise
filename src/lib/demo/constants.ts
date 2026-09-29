// src/lib/demo/constants.ts — публичное демо (212, заказ владельца 29.09).
// Общие имена для входа (кнопка «Демо» на /login), гардов и ночного сброса.

/** Учётная запись посетителя демо. Домен .invalid — письма туда не уходят никогда. */
export const DEMO_VISITOR_EMAIL = "demo@kepwise.invalid";
/** Владелец демо-компании — заглушка, в неё не входят. */
export const DEMO_OWNER_EMAIL = "demo-owner@kepwise.invalid";
/** Название демо-компании. */
export const DEMO_COMPANY_NAME = "KEPwise Demo";
/** platform_secrets: id текущей (живой) демо-компании; нет строки — демо ещё не собрано. */
export const DEMO_ORG_SECRET = "demo_org_id";
/** platform_secrets: момент последнего успешного сброса (ISO). */
export const DEMO_RESET_AT_SECRET = "demo_reset_at";
/** Лимит разговоров с ИИ на демо (счётчик обнуляется вместе с компанией каждую ночь). */
export const DEMO_AI_MONTHLY_LIMIT = 40;

export function isDemoEmail(email: string | null | undefined): boolean {
  return (email ?? "").trim().toLowerCase() === DEMO_VISITOR_EMAIL;
}
