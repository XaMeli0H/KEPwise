// src/lib/ai/consent.ts — согласие человека на ИИ-функции (272, спек
// 2026-10-19-ai-consent-design). ЧИСТАЯ логика, без next/headers.
//
// Три слоя живут независимо: выключатель фирмы (organizations.ai_enabled) →
// право человека (module_access.ai) → согласие самого человека (здесь). Согласие
// одно на человека, на все ИИ-функции, во всех фирмах; хранится в профиле двумя
// датами: `ai_consent_at` — когда дал, `ai_consent_revoked_at` — когда отозвал.
// Отзыв дату согласия не стирает (ст. 7(1) DSGVO — факт с датой остаётся),
// новое согласие обнуляет отзыв.
//
// Демо-аккаунт общий на всех посетителей (им пользуется и ревьюер Apple): в его
// профиль не пишем — первый согласившийся согласился бы за всех. Для демо согласие
// живёт в куке браузера `kw-ai-consent` (значение — дата ISO), срок год, ставит
// только сервер (как `kw-look`). Гард сервера смотрит в одно поле сессии
// (`session.aiConsentAt`), куда getSessionContext кладёт либо профиль, либо куку.

export const AI_CONSENT_COOKIE = "kw-ai-consent";
export const AI_CONSENT_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

export type ConsentFields = {
  ai_consent_at?: string | null;
  ai_consent_revoked_at?: string | null;
};

export type ConsentState = "none" | "granted" | "revoked";

/** Дата действующего согласия; null — не давали или отозвано. */
export function effectiveConsentAt(p: ConsentFields | null | undefined): string | null {
  if (!p?.ai_consent_at) return null;
  return p.ai_consent_revoked_at ? null : p.ai_consent_at;
}

/** Статус для секции «KI-Funktionen» в Профиле. */
export function consentState(p: ConsentFields | null | undefined): ConsentState {
  if (!p?.ai_consent_at) return "none";
  return p.ai_consent_revoked_at ? "revoked" : "granted";
}

/** Значение куки демо → дата согласия; подделка или мусор — null (как «не давали»). */
export function parseConsentCookie(v: string | null | undefined): string | null {
  if (!v) return null;
  if (!/^\d{4}-\d{2}-\d{2}T/.test(v)) return null;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? v : null;
}
