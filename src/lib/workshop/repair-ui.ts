// Чистые помощники экранов ремонта: подбор запчастей, предупреждение о минусе,
// строки списка «что сбросить при завершении». Без I/O и без React — тестируются отдельно.
import { WORKSHOP_ITEM_CATEGORIES } from "@/types/database";
import type { CompatibleModel, ServicePlanItem, WorkshopItemCategory, WorkshopItemUnit } from "@/types/database";
import { intlLocale } from "@/lib/i18n/datetime";
import { itemFitsVehicle } from "./logic";
import { shownCategory } from "./labels";
import { planKey, type DueInfo, type VehicleLite } from "./service-plan";

/** Сумма до центов — один помощник на всё приложение (`@/lib/maintenance/calc`). */
export { cents } from "@/lib/maintenance/calc";

/** Позиция склада в шторке «Добавить со склада» (сериализуемая, без лишнего). */
export type StockPartOption = {
  id: string;
  name: string;
  partNumber: string;
  unit: WorkshopItemUnit;
  /** Категория склада: по ней шторка делит список на разделы, как экран склада. */
  category: WorkshopItemCategory;
  /** Остаток на момент загрузки страницы; база всё равно пустит в минус. */
  balance: number;
  /** Последняя цена прихода — справка; списание идёт по партиям (279). */
  lastUnitPrice: number | null;
  /** Партия, которая уйдёт первой (279): её цена и остаток; null — партий с остатком нет. */
  nextLot: { unitPrice: number | null; remaining: number } | null;
  /** Цена следующей партии с остатком — «дальше по …». */
  nextLotAfter: number | null;
  compatibleModels: CompatibleModel[];
};

/** Списание уводит остаток в минус: предупреждаем с числами до подтверждения. */
export function goesNegative(balance: number, quantity: number): boolean {
  return quantity > balance;
}

/**
 * Что показать в списке выбора запчасти. Без запроса — подходящие к машине и
 * универсальные (спек 3.4); с запросом — поиск по ВСЕМ позициям, подходящие выше.
 * Машина без года проходит `itemFitsVehicle` по ключам — это не ошибка выбора.
 */
export function partCandidates(
  items: StockPartOption[],
  vehicle: VehicleLite | null,
  query: string,
): { fitting: StockPartOption[]; other: StockPartOption[] } {
  const q = query.trim().toLowerCase();
  const fits = (i: StockPartOption) =>
    vehicle ? itemFitsVehicle({ compatible_models: i.compatibleModels }, vehicle) : true;
  const match = (i: StockPartOption) => `${i.name} ${i.partNumber}`.toLowerCase().includes(q);
  const byName = (a: StockPartOption, b: StockPartOption) => a.name.localeCompare(b.name);
  if (!q) return { fitting: items.filter(fits).sort(byName), other: [] };
  return {
    fitting: items.filter((i) => fits(i) && match(i)).sort(byName),
    other: items.filter((i) => !fits(i) && match(i)).sort(byName),
  };
}

/** Позиции по категориям склада — в порядке экрана склада, пустые категории не показываются. */
export function partsByCategory(items: StockPartOption[]): { category: WorkshopItemCategory; rows: StockPartOption[] }[] {
  return WORKSHOP_ITEM_CATEGORIES.map((category) => ({
    category,
    rows: items.filter((i) => shownCategory(i.category) === category),
  })).filter((g) => g.rows.length > 0);
}

/** Строка списка завершения: пункт регламента с остатком. */
export type ResetChoiceRow = {
  itemId: string;
  title: string;
  state: DueInfo["state"];
  severity: DueInfo["severity"];
  kmLeft: number | null;
  daysLeft: number | null;
};

export function toResetRows(choices: { item: Pick<ServicePlanItem, "id" | "title">; due: DueInfo }[]): ResetChoiceRow[] {
  return choices.map(({ item, due }) => ({
    itemId: item.id,
    title: item.title,
    state: due.state,
    severity: due.severity,
    kmLeft: due.kmLeft,
    daysLeft: due.daysLeft,
  }));
}

export type DueKey = "left_km" | "over_km" | "left_days" | "over_days" | "not_set" | "skipped" | "ahead";

/** Как подписать остаток пункта: «осталось 300 км», «просрочено на 1 200 км», по дням, либо ничего. */
export function dueDescriptor(row: Pick<ResetChoiceRow, "state" | "kmLeft" | "daysLeft">): { key: DueKey; n: number } {
  if (row.state === "not_set") return { key: "not_set", n: 0 };
  if (row.state === "skipped") return { key: "skipped", n: 0 };
  if (row.state === "ahead") return { key: "ahead", n: 0 };
  // Просрочка важнее остатка: берём то, что наступило раньше.
  const km = row.kmLeft;
  const days = row.daysLeft;
  if (km != null && km < 0) return { key: "over_km", n: -km };
  if (days != null && days < 0) return { key: "over_days", n: -days };
  if (km != null) return { key: "left_km", n: km };
  if (days != null) return { key: "left_days", n: days };
  return { key: "not_set", n: 0 };
}

/**
 * Почему список пунктов пуст: регламента на модель не заведено совсем, или он заведён,
 * но машине не подходит (у машины нет года, а пункт с диапазоном годов). Пункты есть — "ok".
 * `itemAppliesTo` и `itemFitsVehicle` по годам расходятся намеренно.
 */
export type PlanState = "ok" | "no_plan" | "no_fit" | "no_vehicle" | "no_model";

export function planState(
  items: ServicePlanItem[],
  vehicle: VehicleLite | null,
  choicesCount: number,
): PlanState {
  if (choicesCount > 0) return "ok";
  // Машина ещё не выбрана — регламент у фирмы может быть; сказать «не заведён» было бы неправдой.
  if (!vehicle) return "no_vehicle";
  const mk = planKey(vehicle.make);
  const md = planKey(vehicle.model);
  // Без марки и модели пункт для машины не завести: вкладка «Регламент» строит пары из них.
  if (!mk || !md) return "no_model";
  const any = items.some((i) => !i.archived_at && i.make_key === mk && i.model_key === md);
  return any ? "no_fit" : "no_plan";
}

/** Количество на экране: до двух знаков, хвостовые нули не печатаем (4,3 л; 0,25 л; 2 шт). */
export function formatQty(n: number, locale: string): string {
  return new Intl.NumberFormat(intlLocale(locale), { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(n);
}

/** Шаг поля количества: штуки и комплекты — целые, литры — до сотых. */
export function qtyStep(unit: WorkshopItemUnit): "1" | "0.01" {
  return unit === "liter" ? "0.01" : "1";
}

/** Количество допустимо: больше нуля; штуки и комплекты — целое. */
export function qtyValid(unit: WorkshopItemUnit, q: number): boolean {
  if (!(q > 0) || !Number.isFinite(q)) return false;
  return unit === "liter" || Number.isInteger(q);
}
