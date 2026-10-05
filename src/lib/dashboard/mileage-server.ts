import "server-only";

import { cache } from "react";
import { ActionError } from "@/lib/actions/action-error";
import { fleetListRight } from "@/lib/fleet/fleet-view";
import { todayIn } from "@/lib/i18n/datetime";
import { readAll } from "@/lib/supabase/paged";
import { createClient } from "@/lib/supabase/server";
import type { SessionContext } from "@/types/database";
import { mileageSeries, monthBounds, type EndReading } from "./mileage";
import { trendMonths, type TrendMonth } from "./months";

export type MileageTrend = {
  months: TrendMonth[];
  km: (number | null)[];
  dataStart: string | null;
};

type RpcRow = { bound: string; vehicle_id: string; odometer: number; recorded_at: string };

export const loadMileageTrend = cache(async (session: SessionContext): Promise<MileageTrend> => {
  const organization = session.organization;
  if (!organization) throw new Error("mileage_without_organization");
  // Второй слой: загрузчик не полагается на гард страницы.
  if (!fleetListRight(session)) throw new ActionError("Forbidden");
  const supabase = await createClient();

  const months = trendMonths(todayIn(organization.timezone));
  const bounds = monthBounds(months, organization.timezone);

  // 14 границ × машины легко больше 1000 строк — PostgREST молча обрежет, поэтому страницами.
  const { data, error } = await readAll<RpcRow>((from, to) =>
    supabase
      .rpc("fleet_month_end_odometers", { p_org: organization.id, p_bounds: bounds })
      .order("bound")
      .order("vehicle_id")
      .range(from, to),
  );
  // Неполный ряд дал бы заниженный пробег без признака — лучше упасть (блок покажет свою границу ошибки).
  if (error) throw new Error(`mileage_read_failed: ${error.message}`);

  // Postgres может переформатировать timestamptz ("+00" вместо "Z") — сопоставляем по моменту.
  const indexByMs = new Map(bounds.map((b, i) => [new Date(b).getTime(), i]));
  const readings: EndReading[] = [];
  for (const row of data) {
    const boundIndex = indexByMs.get(new Date(row.bound).getTime());
    if (boundIndex === undefined) continue;
    readings.push({
      boundIndex,
      vehicleId: row.vehicle_id,
      odometer: row.odometer,
      recordedAt: row.recorded_at,
    });
  }

  return { months, ...mileageSeries(readings, bounds, months.map((m) => m.month)) };
});
