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
