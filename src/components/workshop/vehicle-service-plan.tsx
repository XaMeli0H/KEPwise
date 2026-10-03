// Блок «Регламент» в карточке машины (143). Только показ: заводят пункты в
// «Мастерской», обнуляет счётчик закрытый ремонт.
//
// Читается правом АВТОПАРКА тоже, не только мастерской: тот, кто планирует
// загрузку машины, должен видеть её сроки — иначе поставит её в тур на тот день,
// когда её ждут в сервисе (прецедент 115).
import { AppIcon, type AppIconName } from "@/components/ui/app-icon";
import { t, type Locale } from "@/lib/i18n/messages";
import {
  dueFor,
  itemAppliesTo,
  rangedItemsWithoutYear,
  type VehicleLite,
} from "@/lib/workshop/service-plan";
import type { ServicePlanItem, VehicleServicePoint } from "@/types/database";

const TONE = {
  green: "text-success",
  yellow: "text-warning",
  red: "text-danger",
} as const;

/**
 * Есть ли у машины что показать в «Регламенте». Тем же правилом карточка машины
 * решает, ставить ли пункт в оглавление: блок возвращает null, и пункт без
 * блока вёл бы в никуда.
 */
export function servicePlanShown(items: ServicePlanItem[], vehicle: VehicleLite): boolean {
  return items.some((i) => itemAppliesTo(i, vehicle)) || rangedItemsWithoutYear(items, vehicle) > 0;
}

export function VehicleServicePlan({
  items,
  points,
  vehicle,
  today,
  odometerOn,
  locale,
}: {
  items: ServicePlanItem[];
  points: VehicleServicePoint[];
  vehicle: VehicleLite;
  today: string;
  /** Дата пробега, от которого считали: строк на машину теперь несколько. */
  odometerOn?: string | null;
  locale: Locale;
}) {
  if (!servicePlanShown(items, vehicle)) return null;
  const mine = items.filter((i) => itemAppliesTo(i, vehicle));
  // Пункты с диапазоном лет, которые мимо машины без года: молчание здесь было бы
  // невидимостью — блока нет, напоминаний нет, и никто не знает почему (E4).
  const noYear = rangedItemsWithoutYear(items, vehicle);
  const pointOf = new Map(points.map((p) => [p.item_id, p]));

  return (
    <section className="rounded-2xl bg-card p-4 shadow-sm">
      <p className="mb-2 text-sm font-medium">
        <AppIcon name="belt" className="inline size-4 -translate-y-px" /> {t(locale, "servicePlan")}
      </p>
      {mine.length > 0 && (
        <ul className="space-y-1.5">
          {mine.map((item) => {
            const point = pointOf.get(item.id) ?? null;
            const due = dueFor(item, point, vehicle.current_odometer, today);
            const text =
              due.state === "skipped"
                ? t(locale, "servicePlanSkip")
                : due.state === "not_set"
                  ? t(locale, "servicePlanNotSet")
                  : due.state === "ahead"
                    ? t(locale, "servicePlanAhead")
                    : due.kmLeft! >= 0
                      ? t(locale, "servicePlanDue").replace("{n}", due.kmLeft!.toLocaleString(locale))
                      : t(locale, "servicePlanOverdue").replace(
                          "{n}",
                          Math.abs(due.kmLeft!).toLocaleString(locale),
                        );
            const tone =
              due.state === "due"
                ? TONE[due.severity]
                : due.state === "ahead"
                  ? "text-warning"
                  : "text-muted-foreground";
            return (
              <li key={item.id} className="flex items-center gap-2 text-sm">
                <AppIcon name={item.icon as AppIconName} className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{item.title}</span>
                <span className={`shrink-0 tabular-nums ${tone}`}>{text}</span>
              </li>
            );
          })}
        </ul>
      )}
      {noYear > 0 && (
        <p className="mt-2 text-xs text-warning">
          {t(locale, "servicePlanVehicleNoYear").replace("{n}", String(noYear))}
        </p>
      )}
      {odometerOn && (
        <p className="mt-2 text-xs text-muted-foreground">
          {t(locale, "servicePlanFromOdometer").replace("{date}", odometerOn)}
        </p>
      )}
    </section>
  );
}
