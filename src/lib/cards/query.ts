// I/O-слой топливных карт: реестр и карточка карты одним заходом.
import { createClient } from "@/lib/supabase/server";
import { authorNames } from "@/lib/auth/authors";
import { getFuelOverview } from "@/lib/fuel/query";
import { litersPer100 } from "@/lib/fuel/calc";
import { cardHealth, monthStart, type CardHealth } from "./logic";
import type { FuelCard, FuelCardHandover, FuelCardPinAccess } from "@/types/database";

export type DriverOption = { id: string; full_name: string };

export type CardRow = FuelCard & {
  holderName: string | null;
  health: CardHealth;
  /** Машина держателя — расход считаем по ней. */
  plateNumber: string | null;
  /** Факт л/100 км за последний месяц с данными; null — данных нет. */
  actualConsumption: number | null;
  /** Месяц факта (YYYY-MM) — подпись под полосой. */
  actualMonth: string | null;
  /** Литры за ТЕКУЩИЙ календарный месяц — счётчик месячного лимита. */
  spentThisMonth: number;
};

export async function getCards(
  orgId: string,
  today: string,
): Promise<{ cards: CardRow[]; drivers: DriverOption[] }> {
  const supabase = await createClient();
  const [{ data: cards }, { data: employees }, { data: vehicles }, fuel] = await Promise.all([
    supabase
      .from("fuel_cards")
      .select("*")
      .eq("organization_id", orgId)
      .order("status")
      .order("card_number"),
    supabase
      .from("employees")
      .select("id, full_name, is_driver")
      .eq("organization_id", orgId)
      .is("archived_at", null)
      .order("full_name"),
    supabase
      .from("vehicles")
      .select("id, plate_number, assigned_employee_id")
      .eq("organization_id", orgId)
      .eq("is_archived", false),
    getFuelOverview(orgId),
  ]);
  // Расход текущего месяца — счётчик лимита. 1-го числа запись за новый месяц
  // ещё не создана, поэтому счётчик обнуляется сам.
  const { data: monthEntries } = await supabase
    .from("fuel_entries")
    .select("vehicle_id, liters")
    .eq("organization_id", orgId)
    .eq("period_month", monthStart(today));
  const spentByVehicle = new Map<string, number>();
  for (const e of monthEntries ?? []) {
    spentByVehicle.set(e.vehicle_id, (spentByVehicle.get(e.vehicle_id) ?? 0) + Number(e.liters));
  }
  const names = new Map((employees ?? []).map((e) => [e.id as string, e.full_name as string]));
  // Карта у водителя, а расход считается по машине — связываем через закрепление.
  const vehicleByDriver = new Map(
    (vehicles ?? [])
      .filter((v) => v.assigned_employee_id)
      .map((v) => [v.assigned_employee_id as string, v as { id: string; plate_number: string }]),
  );
  const fuelByVehicle = new Map(fuel.map((f) => [f.vehicleId, f]));
  return {
    cards: ((cards ?? []) as FuelCard[]).map((c) => {
      const vehicle = c.current_holder_id ? vehicleByDriver.get(c.current_holder_id) : undefined;
      const latest = vehicle ? (fuelByVehicle.get(vehicle.id)?.latest ?? null) : null;
      return {
        ...c,
        consumption_norm: c.consumption_norm == null ? null : Number(c.consumption_norm),
        monthly_limit_liters:
          c.monthly_limit_liters == null ? null : Number(c.monthly_limit_liters),
        holderName: c.current_holder_id ? (names.get(c.current_holder_id) ?? null) : null,
        health: cardHealth(c.status, c.valid_until, today),
        plateNumber: vehicle?.plate_number ?? null,
        actualConsumption: latest?.lPer100 ?? null,
        actualMonth: latest?.periodMonth?.slice(0, 7) ?? null,
        spentThisMonth: vehicle ? (spentByVehicle.get(vehicle.id) ?? 0) : 0,
      };
    }),
    drivers: ((employees ?? []) as { id: string; full_name: string; is_driver: boolean }[])
      .filter((e) => e.is_driver)
      .map((e) => ({ id: e.id, full_name: e.full_name })),
  };
}

/** Месяц истории карты: сколько литров и какой расход. */
export type CardMonth = { month: string; liters: number; lPer100: number | null };
export type CardYear = { year: string; liters: number };

export type HandoverRow = FuelCardHandover & {
  employeeName: string | null;
  authorName: string;
};

export async function getCard(
  orgId: string,
  cardId: string,
  today: string,
): Promise<{
  card: CardRow;
  handovers: HandoverRow[];
  pinAccess: (FuelCardPinAccess & { userName: string })[];
  hasPin: boolean;
  drivers: DriverOption[];
  /** История расхода по машине держателя: помесячно и итоги по годам. */
  months: CardMonth[];
  years: CardYear[];
} | null> {
  const supabase = await createClient();
  const [{ data: card }, { data: handovers }, { data: access }, { data: employees }, { data: vehicles }, fuel] =
    await Promise.all([
      supabase
        .from("fuel_cards")
        .select("*")
        .eq("organization_id", orgId)
        .eq("id", cardId)
        .maybeSingle(),
      supabase
        .from("fuel_card_handovers")
        .select("*")
        .eq("organization_id", orgId)
        .eq("card_id", cardId)
        .order("occurred_on", { ascending: false })
        .order("created_at", { ascending: false }),
      supabase
        .from("fuel_card_pin_access")
        .select("*")
        .eq("organization_id", orgId)
        .eq("card_id", cardId)
        .order("occurred_at", { ascending: false })
        .limit(20),
      supabase
        .from("employees")
        .select("id, full_name, is_driver")
        .eq("organization_id", orgId)
        .is("archived_at", null)
        .order("full_name"),
      supabase
        .from("vehicles")
        .select("id, plate_number, assigned_employee_id")
        .eq("organization_id", orgId)
        .eq("is_archived", false),
      getFuelOverview(orgId),
    ]);
  if (!card) return null;

  const names = new Map((employees ?? []).map((e) => [e.id as string, e.full_name as string]));
  const hs = (handovers ?? []) as FuelCardHandover[];
  const acc = (access ?? []) as FuelCardPinAccess[];
  const authors = await authorNames(supabase, [
    ...hs.map((h) => h.recorded_by),
    ...acc.map((a) => a.user_id),
  ]);

  // Наличие PIN проверяем сервис-ролью: таблица закрыта от API.
  const { hasCardPin } = await import("./pins");
  const hasPin = await hasCardPin(orgId, cardId);

  const c = card as FuelCard;
  const vehicle = c.current_holder_id
    ? ((vehicles ?? []).find((v) => v.assigned_employee_id === c.current_holder_id) ?? null)
    : null;
  const latest = vehicle ? (fuel.find((f) => f.vehicleId === vehicle.id)?.latest ?? null) : null;

  // История: пока выписки Hoyer нет, берём записи топлива по машине держателя.
  // Когда появится импорт — сюда же ляжет фактический расход именно по карте.
  let months: CardMonth[] = [];
  let years: CardYear[] = [];
  if (vehicle) {
    const { data: entries } = await supabase
      .from("fuel_entries")
      .select("period_month, odometer, liters")
      .eq("organization_id", orgId)
      .eq("vehicle_id", vehicle.id)
      .order("period_month");
    const rows = (entries ?? []) as { period_month: string; odometer: number; liters: number }[];
    let prevOdo: number | null = null;
    const asc: CardMonth[] = rows.map((r) => {
      const km = prevOdo == null ? null : r.odometer - prevOdo;
      prevOdo = r.odometer;
      return {
        month: r.period_month.slice(0, 7),
        liters: Number(r.liters),
        lPer100: litersPer100(Number(r.liters), km),
      };
    });
    months = asc.slice(-12).reverse();
    const byYear = new Map<string, number>();
    for (const m of asc) {
      const y = m.month.slice(0, 4);
      byYear.set(y, (byYear.get(y) ?? 0) + m.liters);
    }
    years = [...byYear.entries()]
      .map(([year, liters]) => ({ year, liters: Math.round(liters * 10) / 10 }))
      .sort((a, b) => b.year.localeCompare(a.year));
  }

  return {
    card: {
      ...c,
      consumption_norm: c.consumption_norm == null ? null : Number(c.consumption_norm),
      monthly_limit_liters:
        c.monthly_limit_liters == null ? null : Number(c.monthly_limit_liters),
      holderName: c.current_holder_id ? (names.get(c.current_holder_id) ?? null) : null,
      health: cardHealth(c.status, c.valid_until, today),
      plateNumber: vehicle?.plate_number ?? null,
      actualConsumption: latest?.lPer100 ?? null,
      actualMonth: latest?.periodMonth?.slice(0, 7) ?? null,
      spentThisMonth:
        months.find((m) => m.month === today.slice(0, 7))?.liters ?? 0,
    },
    handovers: hs.map((h) => ({
      ...h,
      employeeName: h.employee_id ? (names.get(h.employee_id) ?? null) : null,
      authorName: authors.get(h.recorded_by) ?? "",
    })),
    pinAccess: acc.map((a) => ({ ...a, userName: authors.get(a.user_id) ?? "" })),
    hasPin,
    drivers: ((employees ?? []) as { id: string; full_name: string; is_driver: boolean }[])
      .filter((e) => e.is_driver)
      .map((e) => ({ id: e.id, full_name: e.full_name })),
    months,
    years,
  };
}
