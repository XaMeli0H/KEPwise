// src/lib/fuel-audit/groups-export-rows.ts — листы выгрузки «Расход по группам». Чистые, без БД.
//
// «Расход выше группы» — обвинение, и в файле человек обязан видеть, ВЫШЕ ЧЕГО: поэтому
// у группы подписаны медиана, граница выброса и число машин, а второй лист показывает
// сами машины с их расходом. Числа считают те же функции, что и правило A11 (`groups.ts`):
// файл и экран не имеют права разойтись.
//
// Имя водителя приходит УЖЕ обезличенным (решение 47).
import { productLabelKey } from "./labels";
import type { FuelProduct } from "@/types/database";

export type GroupExportVehicle = {
  id: string;
  fleetNumber: string;
  plateNumber: string;
  make: string;
  model: string;
  /** Ключ словаря типа машины — подпись, а не код. */
  vehicleTypeKey: string;
  /** Ключ словаря типа маршрута эффективного водителя; «не задан» — тоже ключ. */
  routeKey: string;
  product: FuelProduct;
  /** л/100 км (кВт·ч/100 км у электро); null — считать не из чего. */
  consumption: number | null;
  /** Расход посчитан по части периода — в файле «≈», как на экране. */
  estimated: boolean;
  /** Находка «показание не растёт»: машина вне медиан и границ (§ 5.5). */
  odoDoubt: boolean;
  groupKey: string | null;
  driver: string;
};

/**
 * Статистика группы для листов. `bound` приходит УЖЕ с порогом `group_min_size`
 * (`boundWithin` в `groups-export-server.ts`): у группы меньше порога границы нет,
 * и колонка «выше границы» по ней молчит — как молчит правило A11.
 */
export type GroupExportStat = { size: number; median: number | null; bound: number | null };

/**
 * Граница группы с учётом порога «группа набралась»: меньше порога — границы НЕТ.
 *
 * На квартилях Тьюки выборка из 4–5 машин свою границу превысить не может в
 * принципе, поэтому граница по такой группе — число без смысла. Но в файле под
 * колонкой «выше границы» человек разговаривает с водителем: «да» там, где аудит
 * находки не выдал, — это обвинение, которого никто не подтвердит.
 */
export function boundWithin(
  stat: { size: number; bound: number | null } | null | undefined,
  groupMinSize: number,
): number | null {
  if (!stat || stat.size < groupMinSize) return null;
  return stat.bound;
}

export type GroupExportLabels = { t: (key: string) => string };

type Sheet = { headers: string[]; rows: (string | number | null)[][] };

/** Единица расхода продукта: у электро своя. */
function per100Key(product: FuelProduct): string {
  return product === "electric" ? "fuelKwhPer100" : "fuelPer100";
}

/**
 * Подпись группы словами: марка с моделью, тип машины, тип маршрута и продукт — ровно
 * те признаки, из которых собран её ключ (`groupKeyOf`). Ключ в файл не идёт: это
 * внутренняя строка с идентификатором локации, человеку она ничего не говорит.
 */
function groupLabel(v: GroupExportVehicle, l: GroupExportLabels): string {
  const name = `${v.make ?? ""} ${v.model ?? ""}`.trim();
  return [
    name || l.t("fuelExportNoGroup"),
    l.t(v.vehicleTypeKey),
    l.t(v.routeKey),
    l.t(productLabelKey(v.product)),
  ].join(" · ");
}

function byGroup(vehicles: readonly GroupExportVehicle[]): Map<string, GroupExportVehicle[]> {
  const out = new Map<string, GroupExportVehicle[]>();
  for (const v of vehicles) {
    // Машина без группы (нет марки, типа или локации) — своя строка «нет сравнимой
    // группы»: свалить их в одну кучу значило бы сравнить седан курьера с семитонником.
    const key = v.groupKey ?? `__none__:${v.id}`;
    out.set(key, [...(out.get(key) ?? []), v]);
  }
  return out;
}

export function groupSheet(
  vehicles: readonly GroupExportVehicle[],
  stats: ReadonlyMap<string, GroupExportStat>,
  l: GroupExportLabels,
): Sheet {
  const groups = byGroup(vehicles);
  return {
    headers: [
      l.t("fuelExportColGroup"), l.t("fuelExportColVehicleCount"), l.t("fuelAnalyticsKpiMedian"),
      l.t("fuelAnalyticsBound"), l.t("fuelExportColUnit"),
    ],
    rows: [...groups.entries()]
      .map(([key, members]) => {
        const first = members[0];
        const stat = first.groupKey ? stats.get(first.groupKey) : undefined;
        return {
          label: first.groupKey ? groupLabel(first, l) : l.t("fuelExportNoGroup"),
          key,
          row: [
            first.groupKey ? groupLabel(first, l) : l.t("fuelExportNoGroup"),
            members.length,
            // Медианы нет — прочерк пустой ячейкой: ноль читался бы как «расход нулевой».
            stat?.median ?? null,
            stat?.bound ?? null,
            l.t(per100Key(first.product)),
          ] as (string | number | null)[],
        };
      })
      .sort((a, b) => a.label.localeCompare(b.label) || a.key.localeCompare(b.key))
      .map((g) => g.row),
  };
}

export function vehicleSheet(
  vehicles: readonly GroupExportVehicle[],
  stats: ReadonlyMap<string, GroupExportStat>,
  l: GroupExportLabels,
): Sheet {
  return {
    headers: [
      l.t("fuelExportColGroup"), l.t("vehicle"), l.t("fleetNumber"), l.t("vehicleType"), l.t("empRouteType"), l.t("driver"),
      l.t("fuelExportColConsumption"), l.t("fuelExportColUnit"), l.t("fuelExportColEstimated"),
      l.t("fuelExportColAboveBound"), l.t("fuelExportColOdoDoubt"),
    ],
    rows: [...vehicles]
      // По госномеру, как в списках на экране (номер в парке — отдельной колонкой, 07.10).
      .sort((a, b) => a.plateNumber.localeCompare(b.plateNumber, undefined, { numeric: true }) || a.id.localeCompare(b.id))
      .map((v) => {
        const bound = v.groupKey ? (stats.get(v.groupKey)?.bound ?? null) : null;
        // Сравнение строгое — то же, что в правиле A11 (`outlierBound`). Машина с
        // сомнительным одометром в сравнение не идёт вовсе: её расход посчитан по мусору.
        const above = !v.odoDoubt && bound !== null && v.consumption !== null && v.consumption > bound;
        return [
          v.groupKey ? groupLabel(v, l) : l.t("fuelExportNoGroup"),
          v.plateNumber,
          v.fleetNumber,
          l.t(v.vehicleTypeKey),
          l.t(v.routeKey),
          v.driver,
          v.consumption,
          l.t(per100Key(v.product)),
          v.estimated ? "≈" : "",
          above ? l.t("yes") : "",
          v.odoDoubt ? l.t("yes") : "",
        ];
      }),
  };
}
