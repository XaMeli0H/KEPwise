// I/O-слой топливных карт: реестр и карточка карты одним заходом.
import { createClient } from "@/lib/supabase/server";
import { authorNames } from "@/lib/auth/authors";
import { getFuelMonthsByVehicle, getFuelOverview } from "@/lib/fuel/query";
import { litersPer100 } from "@/lib/fuel/calc";
import { cardHealth, type CardHealth } from "./logic";
import type { FuelCard, FuelCardHandover, FuelCardPinAccess, VehicleFuelType } from "@/types/database";
import { cardMetricsApply, cardUnitKeys } from "./units";
import type { FuelUnitKeys } from "@/lib/fuel/units";

export type DriverOption = { id: string; full_name: string };

export type CardRow = FuelCard & {
  holderName: string | null;
  health: CardHealth;
  /** Машина держателя — расход считаем по ней. */
  plateNumber: string | null;
  /** Факт л/100 км за ВЫБРАННЫЙ месяц; null — за этот месяц данных нет. */
  actualConsumption: number | null;
  /** Литры за ВЫБРАННЫЙ месяц — счётчик месячного лимита. */
  spentInMonth: number;
  /** Единицы карты: электро — кВт·ч, остальное — литры. */
  unit: FuelUnitKeys;
  /** Есть ли смысл в лимите и норме: AdBlue — нет; электро — только у электромобиля. */
  metricsApply: boolean;
};

export async function getCards(
  orgId: string,
  today: string,
  /** Месяц «YYYY-MM», за который показываем цифры. По умолчанию текущий. */
  month?: string,
): Promise<{ cards: CardRow[]; drivers: DriverOption[]; months: string[]; month: string }> {
  const supabase = await createClient();
  const selected = month ?? today.slice(0, 7);
  const [{ data: cards }, { data: employees }, { data: vehicles }, fuel] = await Promise.all([
    supabase
      .from("fuel_cards")
      .select("*")
      .eq("organization_id", orgId)
      .order("status")
      .order("card_number"),
    supabase
      .from("employees")
      .select("id, full_name")
      .eq("organization_id", orgId)
      .is("archived_at", null)
      .order("full_name"),
    supabase
      .from("vehicles")
      .select("id, plate_number, fuel_type, assigned_employee_id")
      .eq("organization_id", orgId)
      .eq("is_archived", false),
    getFuelMonthsByVehicle(orgId),
  ]);
  const names = new Map((employees ?? []).map((e) => [e.id as string, e.full_name as string]));
  // Карта у водителя, а расход считается по машине — связываем через закрепление.
  const vehicleByDriver = new Map(
    (vehicles ?? [])
      .filter((v) => v.assigned_employee_id)
      .map((v) => [v.assigned_employee_id as string, v as { id: string; plate_number: string; fuel_type: VehicleFuelType }]),
  );
  // Текущий месяц всегда в списке, даже если заправок ещё нет: именно с него
  // начинается новый лимит, и его пустая полоса — валидное состояние.
  const months = [...new Set([today.slice(0, 7), selected, ...fuel.months])].sort().reverse();
  return {
    cards: ((cards ?? []) as FuelCard[]).map((c) => {
      const vehicle = c.current_holder_id ? vehicleByDriver.get(c.current_holder_id) : undefined;
      const metricsApply = cardMetricsApply(c.fuel_type, vehicle?.fuel_type ?? null);
      const row = vehicle && metricsApply ? (fuel.byVehicle.get(vehicle.id)?.get(selected) ?? null) : null;
      return {
        ...c,
        consumption_norm: c.consumption_norm == null ? null : Number(c.consumption_norm),
        monthly_limit_liters:
          c.monthly_limit_liters == null ? null : Number(c.monthly_limit_liters),
        holderName: c.current_holder_id ? (names.get(c.current_holder_id) ?? null) : null,
        health: cardHealth(c.status, c.valid_until, today),
        plateNumber: vehicle?.plate_number ?? null,
        actualConsumption: row?.lPer100 ?? null,
        spentInMonth: row?.liters ?? 0,
        unit: cardUnitKeys(c.fuel_type),
        metricsApply,
      };
    }),
    // Карту получает любой сотрудник, не только водитель: у управляющего тоже
    // есть машина и заправки (решение владельца 14.09.2026).
    drivers: ((employees ?? []) as { id: string; full_name: string }[]).map((e) => ({ id: e.id, full_name: e.full_name })),
    months,
    month: selected,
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
        .select("id, full_name")
        .eq("organization_id", orgId)
        .is("archived_at", null)
        .order("full_name"),
      supabase
        .from("vehicles")
        .select("id, plate_number, fuel_type, assigned_employee_id")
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
  const metricsApply = cardMetricsApply(c.fuel_type, (vehicle?.fuel_type as VehicleFuelType | undefined) ?? null);
  const latest = vehicle && metricsApply ? (fuel.find((f) => f.vehicleId === vehicle.id)?.latest ?? null) : null;

  // История: пока выписки Hoyer нет, берём записи топлива по машине держателя.
  // Когда появится импорт — сюда же ляжет фактический расход именно по карте.
  let months: CardMonth[] = [];
  let years: CardYear[] = [];
  if (vehicle && metricsApply) {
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
      spentInMonth: months.find((m) => m.month === today.slice(0, 7))?.liters ?? 0,
      unit: cardUnitKeys(c.fuel_type),
      metricsApply,
    },
    handovers: hs.map((h) => ({
      ...h,
      employeeName: h.employee_id ? (names.get(h.employee_id) ?? null) : null,
      authorName: authors.get(h.recorded_by) ?? "",
    })),
    pinAccess: acc.map((a) => ({ ...a, userName: authors.get(a.user_id) ?? "" })),
    hasPin,
    // Карту получает любой сотрудник, не только водитель: у управляющего тоже
    // есть машина и заправки (решение владельца 14.09.2026).
    drivers: ((employees ?? []) as { id: string; full_name: string }[]).map((e) => ({ id: e.id, full_name: e.full_name })),
    months,
    years,
  };
}
