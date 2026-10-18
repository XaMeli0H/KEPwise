/** Ключи номеров Auftraggeber. Зеркало generated-колонок из миграции 257 — менять только вместе с ней. */

export function normalizeTaskNo(s: string): string {
  return s.trim().replace(/\s+/g, " ");
}

/** Как `client_task_key` в БД; пустая строка соответствует NULL. */
export function taskKey(s: string): string {
  return s.replace(/\s/g, "").toUpperCase();
}

/** Как `parcel_base` в БД: у 12-значного номера отбрасывается контрольная цифра. */
export function parcelBase(s: string): string {
  const t = s.replace(/\s/g, "");
  return /^\d{12}$/.test(t) ? t.slice(0, 11) : t;
}
