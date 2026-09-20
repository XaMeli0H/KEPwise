// I/O-слой топливных карт: реестр и карточка карты одним заходом.
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { authorNames } from "@/lib/auth/authors";
import { getFuelMonthsByVehicle, getFuelOverview } from "@/lib/fuel/query";
import { cardHealth, type CardHealth } from "./logic";
import type {
  FuelCard,
  FuelCardHandover,
  FuelCardPinAccess,
  FuelProduct,
  FuelTransaction,
  VehicleFuelType,
} from "@/types/database";
import { cardMetricsApply, cardProduct, cardUnitKeys } from "./units";
import type { FuelUnitKeys } from "@/lib/fuel/units";

export type DriverOption = { id: string; full_name: string };

export type CardRow = FuelCard & {
  holderName: string | null;
  health: CardHealth;
  /** Машина держателя — расход считаем по ней. */
  plateNumber: string | null;
  /** Факт л/100 км за ВЫБРАННЫЙ месяц; null — за этот месяц данных нет. */
  actualConsumption: number | null;
  /**
   * Литры (или кВт·ч) по САМОЙ карте за ВЫБРАННЫЙ месяц — счётчик месячного лимита.
   * Считается по заправкам из выписок (151), по продукту карты: лимит поставлен на
   * карту, и расход машины держателя, которым его считали до выписок, отвечал на
   * другой вопрос. Ни одной выписки — счётчик пустой, и это честно.
   */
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
  const bounds = monthBounds(selected);
  const [{ data: cards }, { data: employees }, { data: vehicles }, fuel, spent, txMonths] = await Promise.all([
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
    // Заправки самих карт за выбранный месяц — счётчик лимита. Календарь берём из
    // occurred_local (текст «YYYY-MM-DDTHH:MM»), как на экране «Заправки»: полночь по
    // Берлину не равна полуночи UTC. Аннулированные вне сумм (решение 15).
    readAll<{ card_id: string | null; product: FuelProduct; liters: number | string }>((from, to) =>
      supabase
        .from("fuel_transactions")
        .select("card_id, product, liters")
        .eq("organization_id", orgId)
        .is("voided_at", null)
        .gte("occurred_local", bounds.from)
        .lt("occurred_local", bounds.toExclusive)
        .order("id")
        .range(from, to),
    ),
    // Месяцы, за которые есть заправки: переключатель месяцев обязан их предлагать.
    // Иначе месяц с заправками, но без строки месячного учёта, выбрать нельзя — а
    // показанные за месяц литры теперь берутся именно из заправок. Колонка одна и
    // короткая; страницами, как любая растущая таблица.
    readAll<{ occurred_local: string }>((from, to) =>
      supabase
        .from("fuel_transactions")
        .select("occurred_local")
        .eq("organization_id", orgId)
        .order("occurred_local")
        .range(from, to),
    ),
  ]);
  // Неполный список занизил бы счётчик лимита — молчать нельзя.
  if (spent.error) console.error("[cards] month refuels:", spent.error.message);
  if (txMonths.error) console.error("[cards] refuel months:", txMonths.error.message);
  const names = new Map((employees ?? []).map((e) => [e.id as string, e.full_name as string]));
  // Карта у водителя, а расход считается по машине — связываем через закрепление.
  const vehicleByDriver = new Map(
    (vehicles ?? [])
      .filter((v) => v.assigned_employee_id)
      .map((v) => [v.assigned_employee_id as string, v as { id: string; plate_number: string; fuel_type: VehicleFuelType }]),
  );
  // Текущий месяц всегда в списке, даже если заправок ещё нет: именно с него
  // начинается новый лимит, и его пустая полоса — валидное состояние.
  // Список месяцев — объединение двух источников: месячный учёт по машинам и сами
  // заправки. Один без другого врёт: у месяца бывают заправки без строки учёта.
  const refuelMonths = [...new Set(txMonths.data.map((r) => r.occurred_local.slice(0, 7)))];
  const months = [...new Set([today.slice(0, 7), selected, ...fuel.months, ...refuelMonths])]
    .sort()
    .reverse();
  // Литры по карте и продукту: дизель и AdBlue по одной карте не складываются (решение 1).
  const spentByCard = new Map<string, Map<string, number>>();
  for (const r of spent.data) {
    if (!r.card_id) continue;
    const perProduct = spentByCard.get(r.card_id) ?? new Map<string, number>();
    perProduct.set(r.product, (perProduct.get(r.product) ?? 0) + Number(r.liters));
    spentByCard.set(r.card_id, perProduct);
  }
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
        spentInMonth: roundTenth(spentByCard.get(c.id)?.get(cardProduct(c.fuel_type)) ?? 0),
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

/** Заправка самой карты для её карточки (спек § 7, экран 7). */
export type CardRefuel = Pick<
  FuelTransaction,
  "id" | "occurred_at" | "occurred_local" | "liters" | "product" | "net_amount" | "price_id" | "voided_at"
> & {
  station: { short_name: string; name_raw: string } | null;
  vehicle: { fleet_number: string; plate_number: string } | null;
};

// Без select("*"): в payload карточки уходит только то, что она показывает (AGENTS.md).
// Машина встраивается по ИМЕНИ ключа: у fuel_transactions два внешних ключа на vehicles
// (vehicle_id и vehicle_override_id), и без подсказки PostgREST отвечает PGRST201.
const REFUEL_COLUMNS =
  "id, occurred_at, occurred_local, liters, product, net_amount, price_id, voided_at, " +
  "station:fuel_stations!fuel_transactions_station_id_fkey(short_name, name_raw), " +
  "vehicle:vehicles!fuel_transactions_vehicle_id_fkey(fleet_number, plate_number)";

/** Сколько последних заправок карты показываем: карточка отвечает «что по ней было», не «всё». */
const REFUEL_LIMIT = 10;

/** Границы месяца «YYYY-MM» для occurred_local: [from, toExclusive). */
function monthBounds(ym: string): { from: string; toExclusive: string } {
  const [y, m] = ym.split("-").map(Number);
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  return { from: `${ym}-01T00:00`, toExclusive: `${next}-01T00:00` };
}

/** Литры показываем с одним знаком (спек § 8) — округляем до него и в счётчике. */
function roundTenth(n: number): number {
  return Math.round(n * 10) / 10;
}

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
  /**
   * Последние заправки САМОЙ карты (спек § 7, экран 7). До выписок здесь стоял расход
   * машины держателя — подмена: он про машину, а карточка отвечает за карту.
   */
  refuels: CardRefuel[];
} | null> {
  const supabase = await createClient();
  const month = monthBounds(today.slice(0, 7));
  const [
    { data: card },
    { data: handovers },
    { data: access },
    { data: employees },
    { data: vehicles },
    fuel,
    { data: refuelRows, error: refuelErr },
    spent,
  ] = await Promise.all([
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
      // Заправки этой карты: последние сверху. Граница — limit, а не весь журнал.
      supabase
        .from("fuel_transactions")
        .select(REFUEL_COLUMNS)
        .eq("organization_id", orgId)
        .eq("card_id", cardId)
        .order("occurred_at", { ascending: false })
        .limit(REFUEL_LIMIT)
        .overrideTypes<CardRefuel[], { merge: false }>(),
      // Счётчик месячного лимита — по заправкам самой карты за текущий месяц.
      readAll<{ product: FuelProduct; liters: number | string }>((from, to) =>
        supabase
          .from("fuel_transactions")
          .select("product, liters")
          .eq("organization_id", orgId)
          .eq("card_id", cardId)
          .is("voided_at", null)
          .gte("occurred_local", month.from)
          .lt("occurred_local", month.toExclusive)
          .order("id")
          .range(from, to),
      ),
    ]);
  if (!card) return null;
  if (refuelErr) console.error("[cards] card refuels:", refuelErr.message);
  if (spent.error) console.error("[cards] card month refuels:", spent.error.message);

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

  // Расход за месяц — по САМОЙ карте, по её продукту (литры разных продуктов не
  // складываются, решение 1). Числа, которые были здесь до выписок, считались по
  // машине держателя: они отвечали не на тот вопрос, что задаёт карточка карты.
  const spentInMonth = roundTenth(
    spent.data.filter((r) => r.product === cardProduct(c.fuel_type)).reduce((sum, r) => sum + Number(r.liters), 0),
  );
  const refuels = (refuelRows ?? []).map((r) => ({
    ...r,
    liters: Number(r.liters),
    net_amount: r.net_amount == null ? null : Number(r.net_amount),
  }));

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
      spentInMonth,
      unit: cardUnitKeys(c.fuel_type),
      metricsApply,
    },
    handovers: hs.map((h) => ({
      ...h,
      employeeName: h.employee_id ? (names.get(h.employee_id) ?? null) : null,
      // Автора нет только у системной записи (161) — что писать вместо него,
      // решает экран: перевод не место в слое данных.
      authorName: h.recorded_by ? (authors.get(h.recorded_by) ?? "") : "",
    })),
    pinAccess: acc.map((a) => ({ ...a, userName: authors.get(a.user_id) ?? "" })),
    hasPin,
    // Карту получает любой сотрудник, не только водитель: у управляющего тоже
    // есть машина и заправки (решение владельца 14.09.2026).
    drivers: ((employees ?? []) as { id: string; full_name: string }[]).map((e) => ({ id: e.id, full_name: e.full_name })),
    refuels,
  };
}
