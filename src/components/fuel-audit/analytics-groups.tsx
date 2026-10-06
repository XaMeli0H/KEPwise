// Полосы медиан по группам машин (§ 7, экран 3 «Аналитика»).
//
// «Расход выше группы» — обвинение, и человек обязан видеть, ВЫШЕ ЧЕГО: поэтому у
// машины, помеченной красным, подписана сама граница, а раскрытие полосы показывает
// все машины с их расходом. Считают это те же функции, что и правило A11
// (`buildGroups`, `outlierBound`), тем же ключом `groupKeyOf` и с тем же порогом
// `group_min_size`, — экран и находка не имеют права разойтись в числах.
//
// ВКЛАДКА — НЕ ГРУППА СРАВНЕНИЯ. Вкладка режет парк по одному признаку (модель, тип,
// маршрут), а группа правила собрана из всех сразу: продукт, марка с моделью, тип,
// локация и маршрут. Поэтому граница и красная пометка берутся у НАСТОЯЩЕЙ группы
// машины, а не у полосы: иначе на вкладке «Модель» семитонник и курьерский фургон
// оказались бы в одном сравнении. Подпись «Граница» у самой полосы стоит только
// тогда, когда полоса целиком и есть одна группа сравнения, — в остальных случаях
// это было бы второе определение группы.
//
// Продукт входит в ключ группы (решение 1): дизель и электро в одной полосе — не
// сравнение, а бессмыслица. Поэтому подпись группы называет продукт, когда в парке их
// больше одного.
//
// Раскрытие — `<details>`: работает без JS, на телефоне раскрывается пальцем, и ничего
// не прыгает при обновлении страницы.
import { formatNumber } from "@/lib/i18n/datetime";
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import { buildGroups, type GroupMember } from "@/lib/fuel-audit/groups";
import { normalizeMakeModel } from "@/lib/fleet/make-normalize";
import { median } from "@/lib/stats/quantiles";
import { productLabelKey } from "@/lib/fuel-audit/labels";
import type { AnalyticsVehicle, GroupTab } from "@/lib/fuel-audit/analytics-query";
import { fuelVehicleHref } from "@/lib/fuel/vehicle-link";
import type { VehicleType } from "@/types/database";

const VEHICLE_TYPE_KEY: Record<VehicleType, string> = {
  van: "typeVan",
  truck_small: "typeTruckSmall",
  truck_large: "typeTruckLarge",
  // Ключа «typeOther» в словаре нет: форма машины подписывает этот вариант
  // общим «optionOther» — берём его же, чтобы подписи не разошлись.
  other: "optionOther",
};

const ROUTE_KEY: Record<"via_depot" | "direct_home", string> = {
  via_depot: "empRouteViaDepot",
  direct_home: "empRouteDirectHome",
};

/** Единица расхода продукта: у электро своя (кВт·ч/100 км). */
function per100Key(vehicle: AnalyticsVehicle): string {
  return vehicle.product === "electric" ? "fuelKwhPer100" : "fuelPer100";
}

/**
 * Машина участвует в медианах и границах: расход есть и одометр без сомнений (§ 5.5).
 * Мусор в показаниях сдвинул бы границу всей группе.
 */
function counted(v: AnalyticsVehicle): boolean {
  return !v.odoDoubt && typeof v.consumption === "number" && v.consumption > 0;
}

/** Значение измерения вкладки — по нему режется ПОЛОСА (но не группа сравнения). */
function dimensionOf(v: AnalyticsVehicle, tab: GroupTab, locale: Locale): { key: string; label: string } {
  if (tab === "type") return { key: v.vehicleType, label: t(locale, VEHICLE_TYPE_KEY[v.vehicleType]) };
  if (tab === "route") {
    return v.routeType
      ? { key: v.routeType, label: t(locale, ROUTE_KEY[v.routeType]) }
      : { key: "unset", label: t(locale, "empRouteNotSet") };
  }
  // Марка и модель — в том же принятом виде, что у ключа группы: иначе «MB Sprinter»
  // и «Mercedes-Benz Sprinter» встали бы разными полосами внутри одной группы.
  const { make, model } = normalizeMakeModel(v.make, v.model);
  const name = `${make} ${model}`.trim();
  // Марки нет — группы сравнения у машины нет вовсе (`groupKeyOf` вернул null), и
  // подпись говорит именно это. «Не задано» здесь — слово поля «маршрут», не модели.
  return { key: name.toLowerCase() || "unset", label: name || t(locale, "fuelExportNoGroup") };
}

/** Медиана и граница группы сравнения: `null` у границы — группа меньше порога. */
export type RealGroupStat = { size: number; median: number | null; bound: number | null };

/**
 * Статистика НАСТОЯЩИХ групп сравнения по ключу `groupKeyOf` — ровно та, по которой
 * правило A11 выдаёт находку. Группа меньше `group_min_size` границы НЕ имеет: на
 * квартилях Тьюки выборка из 4–5 машин свою границу превысить не может в принципе,
 * и красная пометка без находки была бы обвинением, которого аудит не подтверждает.
 */
export function realGroupStats(
  vehicles: readonly AnalyticsVehicle[],
  groupMinSize: number,
): Map<string, RealGroupStat> {
  const members: GroupMember[] = vehicles
    .filter((v) => v.groupKey && counted(v))
    .map((v) => ({ vehicleId: v.id, key: v.groupKey as string, consumption: v.consumption as number }));
  const out = new Map<string, RealGroupStat>();
  for (const [key, stat] of buildGroups(members)) {
    out.set(key, { size: stat.size, median: stat.median, bound: stat.size >= groupMinSize ? stat.bound : null });
  }
  return out;
}

/** Машина в полосе: своя граница (от своей группы) и пометка «выше границы». */
export type GroupRowVehicle = { vehicle: AnalyticsVehicle; bound: number | null; above: boolean };

export type GroupRow = {
  key: string;
  label: string;
  /** Медиана машин ЭТОЙ полосы — ровно тех, что видно в раскрытии. */
  median: number | null;
  /** Граница — только если полоса целиком и есть одна группа сравнения; иначе null. */
  bound: number | null;
  vehicles: GroupRowVehicle[];
};

/**
 * Полосы вкладки: режем по измерению вкладки, а числа обвинения берём у групп
 * сравнения. Каждая группа целиком лежит внутри одной полосы (её ключ содержит
 * измерение вкладки), поэтому у однородной полосы медиана совпадает с медианой
 * группы — и с медианой того же периода в выгрузке.
 */
export function analyticsGroupRows(
  vehicles: readonly AnalyticsVehicle[],
  tab: GroupTab,
  locale: Locale,
  groupMinSize: number,
): GroupRow[] {
  const products = new Set(vehicles.map((v) => v.product));
  const stats = realGroupStats(vehicles, groupMinSize);

  const byTab = new Map<string, { label: string; vehicles: AnalyticsVehicle[] }>();
  for (const v of vehicles) {
    const dimension = dimensionOf(v, tab, locale);
    const key = `${v.product}|${dimension.key}`;
    const row = byTab.get(key) ?? {
      label: dimension.label + (products.size > 1 ? ` · ${t(locale, productLabelKey(v.product))}` : ""),
      vehicles: [],
    };
    row.vehicles.push(v);
    byTab.set(key, row);
  }

  return [...byTab.entries()]
    .map(([key, row]) => {
      const inMedian = row.vehicles.filter(counted);
      const keys = new Set(inMedian.map((v) => v.groupKey ?? "__none__"));
      const only = keys.size === 1 ? [...keys][0] : null;
      const single = only && only !== "__none__" ? stats.get(only) : undefined;
      return {
        key,
        label: row.label,
        median: median(inMedian.map((v) => v.consumption as number)),
        bound: single?.bound ?? null,
        vehicles: row.vehicles
          .slice()
          .sort((a, b) => (b.consumption ?? -1) - (a.consumption ?? -1))
          .map((v) => {
            const bound = (v.groupKey ? stats.get(v.groupKey)?.bound : null) ?? null;
            // Сравнение строгое — то же, что в правиле A11 (`outlierBound`). Машина с
            // сомнительным одометром в сравнение не идёт: её расход посчитан по мусору.
            const above = counted(v) && bound !== null && (v.consumption as number) > bound;
            return { vehicle: v, bound, above };
          }),
      };
    })
    // Сверху — самые прожорливые полосы: вопрос экрана «кто вне группы», и начинать
    // читать снизу человеку незачем. Полосы без медианы (расхода ещё нет) — в конец.
    .sort((a, b) => (b.median ?? -1) - (a.median ?? -1) || a.label.localeCompare(b.label, "de"))
    .filter((row) => row.vehicles.length > 0);
}

export function AnalyticsGroups({
  vehicles,
  tab,
  locale,
  groupMinSize,
  empty,
  here,
  canOpenFleet,
}: {
  vehicles: AnalyticsVehicle[];
  /**
   * Локация, где человек сейчас, и пустит ли его автопарк: номер машины ведёт в `/fleet`
   * только для машины этой локации, иначе — в топливную карточку (230, решение 2).
   */
  here: string;
  canOpenFleet: boolean;
  tab: GroupTab;
  locale: Locale;
  /** Порог «группа набралась» из настроек аудита: тот же, по которому молчит правило. */
  groupMinSize: number;
  /** Текст пустого состояния — с действием, а не «список пуст». */
  empty: React.ReactNode;
}) {
  const rows = analyticsGroupRows(vehicles, tab, locale, groupMinSize);

  if (rows.length === 0 || !vehicles.some(counted)) {
    return <div className="rounded-2xl bg-card p-4 text-sm text-muted-foreground shadow-sm">{empty}</div>;
  }

  const maxMedian = Math.max(...rows.map((row) => row.median ?? 0), 0.0001);

  return (
    <ul className="space-y-2">
      {rows.map((row) => {
        const unit = t(locale, per100Key(row.vehicles[0].vehicle));
        return (
          <li key={row.key} className="rounded-2xl bg-card p-3 shadow-sm">
            <details>
              <summary className="cursor-pointer list-none">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="min-w-0 truncate text-sm font-medium">{row.label}</span>
                  <span className="shrink-0 text-sm font-semibold tabular-nums">
                    {row.median != null ? `${formatNumber(row.median, locale, 1)} ${unit}` : "—"}
                  </span>
                </div>
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted">
                  <span
                    className="block h-full rounded-full bg-accent"
                    style={{ width: `${Math.min(100, ((row.median ?? 0) / maxMedian) * 100)}%` }}
                  />
                </div>
                <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                  <span className="tabular-nums">
                    {tFormat(locale, "fuelAnalyticsGroupSize", { n: String(row.vehicles.length) })}
                  </span>
                  {row.bound != null && (
                    <span className="tabular-nums">
                      {t(locale, "fuelAnalyticsBound")}: {formatNumber(row.bound, locale, 1)} {unit}
                    </span>
                  )}
                </div>
              </summary>

              <ul className="mt-2 divide-y divide-border border-t border-border">
                {row.vehicles.map(({ vehicle: v, bound, above }) => (
                  <li key={v.id} className="flex items-center justify-between gap-2 py-1.5">
                    <span className="min-w-0">
                      <a
                        href={fuelVehicleHref({ vehicleId: v.id, vehicleOrgId: v.locationId, hereOrgId: here, canOpenFleet })}
                        className="block truncate text-sm font-medium text-accent underline"
                      >
                        {v.plateNumber} · № {v.fleetNumber}
                      </a>
                      {/* Машина другого депо: аналитика общая на фирму, и человек должен
                          видеть, где она стоит, — расход сравнивается в группе ЕЁ локации. */}
                      {v.locationName && (
                        <span className="block truncate text-xs text-muted-foreground">
                          {tFormat(locale, "auditInLocation", { name: v.locationName })}
                        </span>
                      )}
                    </span>
                    <span className="shrink-0 text-right">
                      <span className={`block text-sm tabular-nums ${above ? "font-semibold text-danger" : ""}`}>
                        {typeof v.consumption === "number"
                          ? // «≈» — расход посчитан по пропорции дней или по части периода:
                            // без знака число выглядит точнее, чем оно есть.
                            `${v.estimated ? "≈ " : ""}${formatNumber(v.consumption, locale, 1)} ${t(locale, per100Key(v))}`
                          : "—"}
                      </span>
                      {above && bound != null && (
                        // Граница — своей группы машины, а не полосы: человек должен видеть,
                        // ВЫШЕ ЧЕГО именно, и это то же число, что в находке аудита.
                        <span className="block text-xs text-danger">
                          {t(locale, "fuelAnalyticsAboveBound")} ({formatNumber(bound, locale, 1)}{" "}
                          {t(locale, per100Key(v))})
                        </span>
                      )}
                      {v.odoDoubt && (
                        <span className="block text-xs text-warning">{t(locale, "fuelAnalyticsOdoDoubt")}</span>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          </li>
        );
      })}
    </ul>
  );
}
