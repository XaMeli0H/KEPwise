import Link from "next/link";
import { homePath } from "@/lib/auth/home";
import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { formatDate, formatNumber } from "@/lib/i18n/datetime";
import { getFuelOverview, type FuelMonthRow } from "@/lib/fuel/query";
import { getFuelResetNotice } from "@/lib/fuel/reset-notice";
import { summarizeFleetFuelByEnergy, MILEAGE_GAP_KEY, type FleetFuelStats } from "@/lib/fuel/calc";
import { fuelUnitKeys, isElectric } from "@/lib/fuel/units";
import { SectionMenu } from "@/components/ui/section-menu";
import { AppIcon } from "@/components/ui/app-icon";
import { FuelBadge } from "@/components/fleet/fuel-badge";
import type { Locale } from "@/lib/i18n/messages";
import type { VehicleFuelType } from "@/types/database";

function Metric({
  row,
  fuelType,
  locale,
}: {
  row: FuelMonthRow | null;
  fuelType: VehicleFuelType;
  locale: Locale;
}) {
  if (!row) return <p className="text-xs text-muted-foreground">{t(locale, "fuelNoData")}</p>;
  // Расхода нет — говорим, ПОЧЕМУ его нет: пробег месяца берётся из журнала одометра, и
  // «нет показания за месяц» — это работа, которую человек может сделать (обход), а не
  // молчаливый прочерк. Подставить число из другого места было бы враньём (решение 32).
  if (row.lPer100 == null)
    return (
      <p className="text-xs text-muted-foreground">
        {t(locale, row.mileageGap ? MILEAGE_GAP_KEY[row.mileageGap] : "fuelBaseline")}
      </p>
    );
  const units = fuelUnitKeys(fuelType);
  const dir = row.trend?.direction;
  const trendClass =
    dir === "up" ? "text-danger" : dir === "down" ? "text-success" : "text-muted-foreground";
  return (
    <div className="text-right">
      <p className="text-lg font-semibold">
        {formatNumber(row.lPer100, locale, 1)}{" "}
        <span className="text-xs font-normal text-muted-foreground">{t(locale, units.per100)}</span>
      </p>
      {row.trend && (
        <p className={`text-xs ${trendClass}`}>
          {row.trend.deltaPct > 0 ? "+" : ""}
          {formatNumber(row.trend.deltaPct, locale, 1)}%
        </p>
      )}
      {row.anomaly && <p className="text-xs text-danger"><AppIcon name="warn" className="inline size-3.5 -translate-y-px" /> {t(locale, "fuelAnomaly")}</p>}
    </div>
  );
}

export default async function FuelPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "fuel")) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  // Одной волной: плашка «обнулено» не зависит от списка машин, а ступенью она
  // добавила бы экрану целый запрос ожидания (AGENTS.md про оболочку и страницы).
  const [vehicles, resetAt] = await Promise.all([
    getFuelOverview(session.organization.id),
    getFuelResetNotice(session.organization.id),
  ]);
  // Литры и кВт·ч не усредняем вместе: две группы, у каждой своя единица.
  const byEnergy = summarizeFleetFuelByEnergy(
    vehicles.map((v) => ({
      vehicleId: v.vehicleId,
      fleetNumber: v.fleetNumber,
      plateNumber: v.plateNumber,
      lPer100: v.latest?.lPer100 ?? null,
      anomaly: v.latest?.anomaly ?? false,
      electric: isElectric(v.fuelType),
    })),
  );
  const groups: { stats: FleetFuelStats; per100: string; avgKey: string }[] = [
    { stats: byEnergy.liquid, per100: fuelUnitKeys("diesel").per100, avgKey: "fuelAvg" },
    { stats: byEnergy.electric, per100: fuelUnitKeys("electric").per100, avgKey: "fuelAvgElectric" },
  ].filter((g) => g.stats.tracked > 0 || g.stats.anomalies > 0);
  const anomalies = byEnergy.liquid.anomalies + byEnergy.electric.anomalies;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        {/* Заголовок — тем же ключом, что и пункт хаба («Учёт по машинам»): ключ `fuel`
            («Топливо») носит вкладка нижнего меню и весь раздел, и человек, нажавший
            «Учёт по машинам», попадал на экран с другим названием. */}
        <h1 className="text-xl font-semibold">{t(locale, "cardsFuelLog")}</h1>
        <SectionMenu
          items={[
            { label: t(locale, "exportExcel"), href: "/api/fuel/export", icon: "chart" },
            { label: t(locale, "exportPdf"), href: "/api/fuel/export?format=pdf", icon: "chart" },
          ]}
        />
      </div>

      {/* Раздел обнулили — причина стоит на экране, а не в чужом кабинете.
          Пустой список без объяснения читается как «программа потеряла данные». */}
      {resetAt && (
        <p className="rounded-xl border border-border bg-muted/50 p-3 text-sm text-muted-foreground">
          {/* Обнуляли другую локацию компании (там лежат выписки фирмы) — называем её. */}
          {t(locale, resetAt.location ? "fuelResetBannerCompany" : "fuelResetBanner")
            .replace("{date}", formatDate(resetAt.at, session.organization.timezone, locale))
            .replace("{location}", resetAt.location ?? "")}
        </p>
      )}

      {groups.length > 0 && (
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-2">
            {groups.map((g) => (
              <div key={g.avgKey} className="rounded-2xl bg-card p-3 text-center shadow-sm">
                <p className="text-2xl font-semibold">
                  {g.stats.avgLPer100 != null ? formatNumber(g.stats.avgLPer100, locale, 1) : "—"}{" "}
                  <span className="text-xs font-normal text-muted-foreground">{t(locale, g.per100)}</span>
                </p>
                <p className="text-xs text-muted-foreground">{t(locale, g.avgKey)}</p>
              </div>
            ))}
            <div className="rounded-2xl bg-card p-3 text-center shadow-sm">
              <p className={`text-2xl font-semibold ${anomalies ? "text-danger" : ""}`}>{anomalies}</p>
              <p className="text-xs text-muted-foreground">{t(locale, "fuelAnomalies")}</p>
            </div>
          </div>
          {groups.map((g) =>
            g.stats.worst ? (
              <Link
                prefetch={false}
                key={`worst-${g.avgKey}`}
                href={`/fuel/${g.stats.worst.vehicleId}`}
                className="flex items-center justify-between gap-3 rounded-2xl bg-danger/10 p-3 shadow-sm"
              >
                <span className="min-w-0 truncate text-sm">
                  <span className="text-danger"><AppIcon name="warn" className="inline size-4 -translate-y-px" /> {t(locale, "fuelWorst")}: </span>
                  <span className="font-extrabold tracking-wide">{g.stats.worst.plateNumber}</span>
                </span>
                <span className="flex shrink-0 items-center gap-1.5">
                  <span className="font-semibold">{formatNumber(g.stats.worst.lPer100, locale, 1)}</span>
                  {/* Единица — рода энергии этой машины, а не всегда «л/100 км». */}
                  <span className="text-xs text-muted-foreground">{t(locale, g.per100)}</span>
                  <span className="text-muted-foreground">›</span>
                </span>
              </Link>
            ) : null,
          )}
        </div>
      )}
      <div className="space-y-2">
        {vehicles.length === 0 && (
          <p className="rounded-2xl bg-card p-4 text-sm text-muted-foreground shadow-sm">{t(locale, "noVehicles")}</p>
        )}
        {vehicles.map((v) => (
          <Link prefetch={false}
            key={v.vehicleId}
            href={`/fuel/${v.vehicleId}`}
            className="flex items-center justify-between gap-3 rounded-2xl bg-card p-4 shadow-sm transition duration-100 active:scale-[0.99]"
          >
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <p className="text-base font-extrabold tracking-wide">{v.plateNumber}</p>
                <FuelBadge fuel={v.fuelType} locale={locale} />
              </div>
              <p className="truncate text-xs text-muted-foreground">
                {[v.make, v.model].filter(Boolean).join(" ")}
                {(v.make || v.model) ? " · " : ""}№ {v.fleetNumber}
              </p>
            </div>
            <Metric row={v.latest} fuelType={v.fuelType} locale={locale} />
          </Link>
        ))}
      </div>
    </div>
  );
}
