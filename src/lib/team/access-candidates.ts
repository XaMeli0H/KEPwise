// Кому «Команда и права» может выдать доступ (решение владельца 17.10): только
// сотрудникам компании без аккаунта и не в архиве. Свободного «имя + почта» нет —
// так в фирме не появляется аккаунт без карточки.
//
// Чистая часть: из строк `employees` — список для выбора. Сервер всё равно
// проверяет выбранного заново (`grantEmployeeAccess`): список — подсказка экрану,
// а не доказательство.

export type AccessCandidate = {
  id: string;
  name: string;
  /** Контактная почта карточки (178) — подставляется в форму, её можно поменять. */
  email: string;
  employeeCode: string | null;
  /** Локация карточки: она же депо доступа по умолчанию. */
  organizationId: string;
};

export type AccessCandidateRow = {
  id: string;
  full_name: string | null;
  email: string | null;
  employee_code: string | null;
  organization_id: string;
  user_id: string | null;
  archived_at: string | null;
};

export function toAccessCandidates(rows: AccessCandidateRow[], depotIds: readonly string[]): AccessCandidate[] {
  const depots = new Set(depotIds);
  return rows
    .filter((r) => !r.user_id && !r.archived_at && depots.has(r.organization_id) && (r.full_name ?? "").trim())
    .map((r) => ({
      id: r.id,
      name: (r.full_name ?? "").trim(),
      email: (r.email ?? "").trim(),
      employeeCode: r.employee_code?.trim() || null,
      organizationId: r.organization_id,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
