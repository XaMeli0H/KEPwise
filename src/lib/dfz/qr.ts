/** QR-код DFZ живёт 10 дней с момента получения. */
export const QR_DAYS = 10;
const EXPIRING_FROM_DAY = 7;

function dayNumber(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return Date.UTC(y, m - 1, d) / 86_400_000;
}

export function qrDeadline(qrIssuedOn: string): string {
  const [y, m, d] = qrIssuedOn.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + QR_DAYS)).toISOString().slice(0, 10);
}

export function qrPhase(qrIssuedOn: string, today: string): "ok" | "expiring" | "expired" {
  const age = dayNumber(today) - dayNumber(qrIssuedOn);
  if (age >= QR_DAYS) return "expired";
  if (age >= EXPIRING_FROM_DAY) return "expiring";
  return "ok";
}
