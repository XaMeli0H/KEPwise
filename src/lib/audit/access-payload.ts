// src/lib/audit/access-payload.ts — что из смены прав уходит в журнал.
//
// `audit_log` читает любой активный член фирмы (116; политика чтения — решение владельца,
// не меняется здесь). Поэтому в запись «доступ изменён» идут только НАЗВАНИЯ модулей, у
// которых уровень поменялся, — без полного набора прав до и после и без адресов почты.
// Кто кому и какой раздел открыл или закрыл, журнал по-прежнему отвечает.

type Access = Record<string, unknown> | null | undefined;

/** Ключи модулей, у которых уровень доступа изменился (выдан, снят или сменён), по алфавиту. */
export function changedModuleKeys(before: Access, after: Access): string[] {
  const b = before ?? {};
  const a = after ?? {};
  const keys = new Set([...Object.keys(b), ...Object.keys(a)]);
  return [...keys].filter((k) => (b[k] ?? null) !== (a[k] ?? null)).sort();
}
