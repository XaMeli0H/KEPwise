// src/lib/team/dismissed-access.ts — кто уволен, а вход в фирму у него открыт (197).
//
// Решение владельца 28.09: уволенный теряет вход в день ухода в архив. Уволенных
// раньше миграция не трогала (данные прода руками не чиним), поэтому «Команда и
// права» помечает их — отключить вход может админ одной кнопкой.

type LinkedRecord = { user_id: string; archived_at: string | null; termination_type: string | null };

/**
 * Аккаунты, у которых есть кадровая запись «уволен и в архиве» и НЕТ ни одной
 * действующей записи в компании. Действующая запись в другой локации значит, что
 * человек работает: вход ему нужен, и метка была бы ложной тревогой.
 */
export function dismissedWithOpenAccess(records: readonly LinkedRecord[]): Set<string> {
  const working = new Set<string>();
  const dismissed = new Set<string>();
  for (const r of records) {
    if (!r.user_id) continue;
    if (!r.archived_at) working.add(r.user_id);
    else if (r.termination_type) dismissed.add(r.user_id);
  }
  return new Set([...dismissed].filter((id) => !working.has(id)));
}
