export type DocumentStatus = "no_expiry" | "ok" | "expiring" | "expired";

export const DOCUMENT_EXPIRY_WARN_DAYS = 60;

/** Подпись состояния документа — ключи i18n бейджей в блоках документов. */
export const DOCUMENT_STATUS_KEY: Record<DocumentStatus, string> = {
  ok: "docValid",
  expiring: "docExpiring",
  expired: "docExpired",
  no_expiry: "noExpiry",
};

// Whole days from `fromIso` to `toIso` (both "YYYY-MM-DD"), positive if to is later.
function daysBetween(fromIso: string, toIso: string): number {
  const from = Date.parse(`${fromIso}T00:00:00Z`);
  const to = Date.parse(`${toIso}T00:00:00Z`);
  return Math.round((to - from) / 86_400_000);
}

export function documentStatus(
  expiresOn: string | null,
  today: string,
  warnDays: number = DOCUMENT_EXPIRY_WARN_DAYS,
): DocumentStatus {
  if (!expiresOn) return "no_expiry";
  const days = daysBetween(today, expiresOn);
  if (days < 0) return "expired";
  if (days <= warnDays) return "expiring";
  return "ok";
}
