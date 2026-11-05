// Копии Digitaler Fahrzeugschein у сотрудника (спек §6.3): на каких машинах у него копия,
// статус и «с даты». Серверный компонент; «Отозвать» — клиентский EmployeeDfzRevoke.
// Плашка об увольнении — только когда последний день прошёл или карточка в архиве:
// пока увольнение лишь назначено, человек ещё работает и копия ему нужна.
import Link from "next/link";
import { AppIcon } from "@/components/ui/app-icon";
import { EmployeeDfzRevoke } from "@/components/personnel/employee-dfz-revoke";
import type { EmployeeDfzCopy } from "@/lib/dfz/read-server";
import { formatDate } from "@/lib/i18n/datetime";
import { t, tFormat, type Locale } from "@/lib/i18n/messages";

const BADGE: Record<EmployeeDfzCopy["status"], { key: string; cls: string }> = {
  pending: { key: "dfzCopyPending", cls: "bg-warning/15 text-warning" },
  confirmed: { key: "dfzCopyConfirmed", cls: "bg-success/15 text-success" },
  waived: { key: "dfzCopyWaived", cls: "bg-muted text-muted-foreground" },
};

export function EmployeeDfzBlock({
  copies,
  orgId,
  employeeId,
  locale,
  timezone,
  today,
  employedUntil,
  archived,
  canRevoke,
}: {
  /** null — чтение не удалось: блок говорит «Не удалось загрузить», а не «копий нет». */
  copies: EmployeeDfzCopy[] | null;
  /** Активная организация: копию машины другой локации отзывают, переключившись туда. */
  orgId: string;
  employeeId: string;
  locale: Locale;
  timezone: string;
  today: string;
  employedUntil: string | null;
  archived: boolean;
  canRevoke: boolean;
}) {
  const title = (
    <p className="mb-2 text-sm font-medium">
      <AppIcon name="truck" className="inline size-4 -translate-y-px" /> {t(locale, "empDfzTitle")}
    </p>
  );
  if (copies === null) {
    return (
      <section className="rounded-2xl bg-card p-4 shadow-sm">
        {title}
        <p className="text-sm text-warning" role="status">{t(locale, "dfzLoadFailed")}</p>
      </section>
    );
  }
  const left = archived || (employedUntil != null && employedUntil < today);
  const active = copies.filter((c) => c.status !== "waived").length;
  const otherOrg = copies.some((c) => c.status !== "waived" && c.organizationId !== orgId);
  return (
    <section className="rounded-2xl bg-card p-4 shadow-sm">
      {title}
      {left && active > 0 && (
        <p className="mb-2 rounded-xl bg-warning/10 p-3 text-sm text-warning" role="status">
          {tFormat(locale, "empDfzDismissedRevoke", { count: active })}
        </p>
      )}
      {copies.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t(locale, "empDfzNone")}</p>
      ) : (
        <ul className="space-y-2">
          {copies.map((c) => (
            <li key={c.vehicleId} className="rounded-xl border border-border p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <Link href={`/fleet/${c.vehicleId}#veh-dfz`} prefetch={false} className="font-medium break-words hover:underline">
                    {c.plate}
                  </Link>
                  <p className="text-xs text-muted-foreground">
                    {tFormat(locale, "dfzCopySince", { date: formatDate(c.since, timezone, locale) })}
                  </p>
                </div>
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs ${BADGE[c.status].cls}`}>
                  {t(locale, BADGE[c.status].key)}
                </span>
              </div>
              {/* Действие пишет в активную организацию: машину другой локации — оттуда. */}
              {canRevoke && c.status !== "waived" && c.organizationId === orgId && (
                <EmployeeDfzRevoke vehicleId={c.vehicleId} employeeId={employeeId} />
              )}
            </li>
          ))}
        </ul>
      )}
      {!canRevoke && copies.some((c) => c.status !== "waived") && (
        <p className="mt-2 text-xs text-muted-foreground">{t(locale, "empDfzRevokedByFleet")}</p>
      )}
      {canRevoke && otherOrg && <p className="mt-2 text-xs text-muted-foreground">{t(locale, "dfzListOtherOrgHint")}</p>}
    </section>
  );
}
