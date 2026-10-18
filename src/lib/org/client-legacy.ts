// src/lib/org/client-legacy.ts — старые значения «GLS» (до миграции 270) → новые «client».
//
// История не переписывается: audit_log, ma_export_submissions и сохранённые снимки
// хранят значения, как их записали тогда (`waiting_gls`, `gls_name`, `gls_package`…).
// Читающий код пропускает их через эту одну карту и дальше работает только с новыми.

export const LEGACY_CLIENT_VALUES: Readonly<Record<string, string>> = {
  waiting_gls: "waiting_client",
  gls_name: "client_name",
  gls_package: "client_package",
  gls_file: "client_file",
};

/** Новое значение для старого; незнакомое возвращается как есть. */
export function legacyClientValue(v: string): string {
  return Object.prototype.hasOwnProperty.call(LEGACY_CLIENT_VALUES, v) ? LEGACY_CLIENT_VALUES[v] : v;
}

/**
 * До 270 договорный список Marktzugang был только у фирм с заказчиком GLS
 * (`client_code 'GLS'`). Для них «Unterlagen Auftraggeber» — тот же список, что
 * был, а не новый: базовая линия напоминаний (спек Р.7) их не касается.
 */
export const LEGACY_LIST_CLIENT = "GLS";

/** Код списка Marktzugang до 270 → новый: старые ссылки и закладки (спек Р.8). */
export const LEGACY_LIST_CODES: Readonly<Record<string, string>> = { GLS: "AUFTRAGGEBER" };
