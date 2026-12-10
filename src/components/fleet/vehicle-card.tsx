import Link from "next/link";
import type { Vehicle, VehicleHealth } from "@/types/database";
import { StageBadge } from "@/components/fleet/stage-badge";
import { serviceOverdueBesideStage, STAGE_COLOR } from "@/lib/fleet/stage";
import { PhotoImg } from "@/components/ui/photo-img";
import { VehicleImage } from "@/components/fleet/vehicle-image";
import { MakeLogo } from "@/components/fleet/make-logo";
import { FuelBadge } from "@/components/fleet/fuel-badge";
import { t, type Locale } from "@/lib/i18n/messages";
import { hasServiceBase } from "@/lib/maintenance/calc";

function initials(name: string): string {
  const p = name.trim().split(/\s+/);
  return ((p[0]?.[0] ?? "") + (p[1]?.[0] ?? "")).toUpperCase() || "?";
}

export function VehicleCard({
  vehicle,
  health,
  driverName,
  driverPhotoUrl,
  locale,
  attention = null,
  driverAwayText = null,
  href,
  locationLabel,
}: {
  vehicle: Vehicle;
  health?: VehicleHealth | null;
  driverName?: string | null;
  driverPhotoUrl?: string | null;
  locale: Locale;
  /** Огнетушитель (211): жёлтая за месяц, красная за неделю — метка на строке парка. */
  /** На что обратить внимание (10.12): одна метка — худшее и «+N» (`issuesPill`). */
  attention?: { tone: "yellow" | "red"; text: string; more: string | null; title: string } | null;
  /** Ответственный сегодня в отпуске/отсутствует (05.10): машина свободна, но за ним. Готовая подпись. */
  driverAwayText?: string | null;
  /**
   * «Все локации» (07.10): вход в депо машины (`/locations/open?…`). Такой адрес —
   * обычной `<a>`: GET с побочным эффектом не должен попасть под предзагрузку
   * `<Link>`. Без него — карточка `/fleet/<id>`, как всегда.
   */
  href?: string;
  /** «Все локации»: плашка локации под госномером (депо машины). */
  locationLabel?: string;
}) {
  // Номер парка людям не показываем (23.10): без марки (машина из импорта) заголовок —
  // госномер; прочерк вместо него выглядел пустой карточкой.
  const brand = vehicle.make?.toUpperCase() || vehicle.plate_number;
  // Пока первое ТО не внесено, счётчика нет вовсе (решение владельца 22.09): иначе
  // машина из импорта показывала бы «до ТО», посчитанное от нулевого пробега.
  const showService =
    health && Number.isFinite(health.km_until_service) && hasServiceBase(vehicle.last_service_odometer);
  const serviceLow = health ? health.km_until_service <= 2000 : false;
  // Машина сломана или в ремонте, а ТО просрочено: метка стадии про сервис молчит,
  // поэтому рядом — вторая, сервисная (владелец 24.11: «мы даже не знаем, что там
  // ТО просроченное»). Такая строка стоит в верхней группе списка.
  const overdueBeside = serviceOverdueBesideStage(
    vehicle.status,
    health?.health_status ?? "green",
    hasServiceBase(vehicle.last_service_odometer),
  );
  const target = href ?? `/fleet/${vehicle.id}`;
  const cardClass =
    "block rounded-2xl border border-border bg-card p-4 shadow-sm transition duration-100 hover:border-accent/40 active:scale-[0.99]";

  const body = (
    <>
      {/* Шапка: марка / модель / год  +  бейдж топлива и здоровья.
          Справа — слот под фото (пока пуст: VehicleImage без ключа = null). */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          {/* Фиксированная колонка под логотип → названия марок в одну линию. */}
          <span className="flex h-12 w-16 shrink-0 items-center justify-center">
            <MakeLogo make={vehicle.make} className="max-h-11 max-w-full" />
          </span>
          <div className="min-w-0">
            <p className="truncate text-lg font-extrabold leading-tight tracking-tight text-foreground">
              {brand}
            </p>
            {vehicle.model && (
              <p className="truncate text-sm font-medium text-foreground/80">
                {vehicle.model}
              </p>
            )}
            {vehicle.year && (
              <p className="text-xs text-muted-foreground">{vehicle.year}</p>
            )}
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1.5">
          <FuelBadge fuel={vehicle.fuel_type ?? "diesel"} locale={locale} />
          <StageBadge
            status={vehicle.status}
            health={health?.health_status ?? "green"}
            hasDriver={Boolean(vehicle.assigned_employee_id) && !driverAwayText}
            hasServiceBase={hasServiceBase(vehicle.last_service_odometer)}
          />
          {overdueBeside && (
            <span className="inline-flex items-center gap-2 text-xs font-medium">
              <span className={`size-2.5 rounded-full ${STAGE_COLOR.service_overdue}`} />
              {t(locale, "vehicleStageServiceOverdue")}
            </span>
          )}
        </div>
      </div>

      {/* Слот под реальное фото авто (см. vehicle-image.tsx). Без ключа не рендерится. */}
      <div className="pointer-events-none mt-1 flex h-0 items-center justify-end overflow-visible">
        <VehicleImage make={vehicle.make} model={vehicle.model} year={vehicle.year} />
      </div>

      {/* Водитель */}
      <div className="mt-3 flex items-center gap-2 text-sm">
        {driverName ? (
          <>
            {driverPhotoUrl ? (
              <PhotoImg
                src={driverPhotoUrl}
                alt={driverName}
                className="size-9 shrink-0 rounded-full object-cover"
                brokenView={<DriverInitials name={driverName} />}
              />
            ) : (
              <DriverInitials name={driverName} />
            )}
            <span className="min-w-0 truncate text-muted-foreground">
              {driverName}
              {/* Причина — только у отпуска; больничный строке парка не называем (ст. 9 DSGVO). */}
              {driverAwayText && <span className="text-sky-600 dark:text-sky-400">{` · ${driverAwayText}`}</span>}
            </span>
          </>
        ) : (
          <span className="truncate text-xs text-muted-foreground/70">
            {t(locale, "noDriver")}
          </span>
        )}
      </div>

      {attention && (
        <p
          title={attention.title}
          className={`mt-2 flex w-fit max-w-full items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${
            attention.tone === "red" ? "bg-danger/15 text-danger" : "bg-warning/15 text-warning"
          }`}
        >
          <span className="min-w-0 truncate">{attention.text}</span>
          {attention.more && <span className="shrink-0 font-semibold">{attention.more}</span>}
        </p>
      )}

      {/* Низ: гос-номер  +  пробег и «до ТО» */}
      <div className="mt-3 flex items-end justify-between gap-3 border-t border-border pt-3">
        <div className="min-w-0">
          <p className="truncate text-lg font-extrabold tracking-wide text-foreground">
            {vehicle.plate_number}
          </p>
          {locationLabel && (
            <p className="truncate text-[11px] text-muted-foreground">
              <span className="rounded-full bg-muted px-1.5 py-0.5 font-medium text-foreground/80">
                {locationLabel}
              </span>
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-end gap-4 text-right">
          <div>
            <p className="text-sm font-semibold text-foreground">
              {vehicle.current_odometer.toLocaleString(locale)}
            </p>
            <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
              {t(locale, "km")}
            </p>
          </div>
          {showService && (
            <div>
              <p
                className={`text-sm font-semibold ${
                  serviceLow ? "text-warning" : "text-foreground"
                }`}
              >
                {health!.km_until_service.toLocaleString(locale)}
              </p>
              <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
                {t(locale, "untilService")}
              </p>
            </div>
          )}
        </div>
      </div>
    </>
  );

  if (target.startsWith("/locations/open")) {
    return (
      <a href={target} className={cardClass}>
        {body}
      </a>
    );
  }
  return (
    <Link prefetch={false} href={target} className={cardClass}>
      {body}
    </Link>
  );
}

function DriverInitials({ name }: { name: string }) {
  return (
    <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-semibold text-muted-foreground">
      {initials(name)}
    </span>
  );
}
