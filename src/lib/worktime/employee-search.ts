// src/lib/worktime/employee-search.ts — поиск сотрудника для «Добавить в месяц» (§ 6.1 спека).
// Чистая часть: запрос пользователя → шаблон ILIKE. Знаки «%», «_» и «\» в запросе —
// обычные символы (Pers.-Nr. вроде «A_12»), а не подстановки.

/** Предел длины запроса: имя или Pers.-Nr. длиннее — опечатка или вставка не оттуда. */
export const MAX_SEARCH_LENGTH = 60;
/** Сколько совпадений отдаём окну. */
export const MAX_SEARCH_RESULTS = 20;

/** «  Zie_gel » → «%Zie\_gel%»; пусто → null (искать нечего). */
export function likePattern(query: string): string | null {
  const q = query.normalize("NFC").trim().replace(/\s+/g, " ").slice(0, MAX_SEARCH_LENGTH);
  if (!q) return null;
  return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

export interface FoundEmployee {
  id: string;
  name: string;
  code: string | null;
  archived: boolean;
}

/** Совпадения по имени и по Pers.-Nr. вместе: без повторов, по имени, не больше предела. */
export function mergeFound(...lists: FoundEmployee[][]): FoundEmployee[] {
  const byId = new Map<string, FoundEmployee>();
  for (const list of lists) for (const e of list) if (!byId.has(e.id)) byId.set(e.id, e);
  return [...byId.values()]
    .sort((a, b) => a.name.localeCompare(b.name, "de") || a.id.localeCompare(b.id))
    .slice(0, MAX_SEARCH_RESULTS);
}
