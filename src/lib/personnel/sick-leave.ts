export interface SickLeavePeriod {
  starts_on: string;
  ends_on: string | null;
}

export interface SickLeaveStats {
  episodes: number;
  totalDays: number;
  currentlyOff: boolean;
}

function daysInclusive(fromIso: string, toIso: string): number {
  const from = Date.parse(`${fromIso}T00:00:00Z`);
  const to = Date.parse(`${toIso}T00:00:00Z`);
  return Math.floor((to - from) / 86_400_000) + 1;
}

export function sickLeaveStats(
  leaves: SickLeavePeriod[],
  today: string,
): SickLeaveStats {
  let totalDays = 0;
  let currentlyOff = false;
  for (const leave of leaves) {
    const end = leave.ends_on ?? today;
    totalDays += Math.max(0, daysInclusive(leave.starts_on, end));
    // ISO YYYY-MM-DD compares correctly as plain strings.
    if (leave.starts_on <= today && (leave.ends_on === null || leave.ends_on >= today)) {
      currentlyOff = true;
    }
  }
  return { episodes: leaves.length, totalDays, currentlyOff };
}

/**
 * Запись журнала «даты больничного изменены» — только факт: чей больничный и КАКИЕ поля
 * поменялись, без самих дат ни до, ни после. Даты болезни — данные ст. 9 DSGVO, а
 * `audit_log` читает любой активный член фирмы (116); стирание по ст. 17 снимает такие
 * строки отдельно (employee-data.ts). Образец — откат в 186: факт и пометка, без дат.
 */
export function sickDatesChangedPayload(
  employeeId: string,
  before: { starts_on: string | null; ends_on: string | null } | null | undefined,
  after: { starts_on: string; ends_on: string | null },
): { employee_id: string; fields: ("starts_on" | "ends_on")[] } {
  const fields: ("starts_on" | "ends_on")[] = [];
  if (!before || before.starts_on !== after.starts_on) fields.push("starts_on");
  if (!before || (before.ends_on ?? null) !== (after.ends_on ?? null)) fields.push("ends_on");
  return { employee_id: employeeId, fields };
}
