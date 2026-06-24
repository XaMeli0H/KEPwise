// src/lib/complaints/stats.ts
// Агрегация жалоб по водителю за период. Чистая логика, без I/O.

export type DriverComplaintStat = {
  driverId: string | null;
  driverName: string;
  count: number;
  totalValue: number;
};

export function complaintStatsByDriver(
  items: { driver_id: string | null; driverName: string; value: number }[],
): DriverComplaintStat[] {
  const map = new Map<string, DriverComplaintStat>();
  for (const c of items) {
    const key = c.driver_id ?? "—";
    const cur =
      map.get(key) ?? { driverId: c.driver_id, driverName: c.driverName, count: 0, totalValue: 0 };
    cur.count += 1;
    cur.totalValue += Number(c.value) || 0;
    map.set(key, cur);
  }
  // Больше жалоб — выше; при равенстве больше сумма ущерба.
  return [...map.values()].sort((a, b) => b.count - a.count || b.totalValue - a.totalValue);
}
