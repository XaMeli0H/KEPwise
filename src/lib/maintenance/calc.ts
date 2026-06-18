// Pure maintenance math. No I/O.

/** Total repair cost = labour + all parts. */
export function repairTotal(laborCost: number, parts: { cost: number }[]): number {
  return parts.reduce((sum, p) => sum + (p.cost || 0), laborCost || 0);
}

/** True if the vehicle's warranty is still valid on `today` (both ISO YYYY-MM-DD). */
export function isUnderWarranty(
  warrantyExpiresAt: string | null,
  today: string,
): boolean {
  if (!warrantyExpiresAt) return false;
  // ISO dates compare correctly as strings.
  return warrantyExpiresAt >= today;
}
