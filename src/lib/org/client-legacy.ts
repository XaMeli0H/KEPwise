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
 * Заказчик, которого профиль до v2 мог хранить полным текстом («GLS Germany»):
 * такая запись ставит галочку GLS в профиле Marktzugang (`profile-clients.ts`).
 * Отметку базовой линии напоминаний фирмам с GLS поставила миграция 270 (6a).
 */
export const LEGACY_LIST_CLIENT = "GLS";

/** Код списка Marktzugang до 270 → новый: старые ссылки и закладки (спек Р.8). */
export const LEGACY_LIST_CODES: Readonly<Record<string, string>> = { GLS: "AUFTRAGGEBER" };

/** Новый код списка для старого («GLS» → «AUFTRAGGEBER»); незнакомый возвращается как есть. */
export function legacyListCode(v: string): string {
  return Object.prototype.hasOwnProperty.call(LEGACY_LIST_CODES, v) ? LEGACY_LIST_CODES[v] : v;
}

/**
 * Ключи payload карточки ассистента до v0.88 → новые. Карточка живёт в sessionStorage
 * (`kepwise-assistant-v1`) и могла быть собрана до выпуска: без перевода action молча
 * теряет номер задачи/претензии, и проверка дубля по нему пропускается.
 */
export const LEGACY_PAYLOAD_KEYS: Readonly<Record<string, string>> = {
  glsTaskNo: "clientTaskNo",
  glsTourNo: "clientTourNo",
  glsVehicleNo: "clientVehicleNo",
  glsDriverName: "clientDriverName",
  glsFlags: "clientFlags",
  glsTaskStatus: "clientTaskStatus",
  glsClaimNo: "clientClaimNo",
};

/** Копия payload с новыми ключами вместо старых; если есть оба — побеждает новый. */
export function legacyPayloadKeys<T extends Record<string, unknown>>(payload: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(payload)) {
    if (Object.prototype.hasOwnProperty.call(LEGACY_PAYLOAD_KEYS, k)) continue;
    out[k] = v;
  }
  for (const [old, next] of Object.entries(LEGACY_PAYLOAD_KEYS)) {
    if (old in payload && !(next in out)) out[next] = payload[old];
  }
  return out as T;
}
