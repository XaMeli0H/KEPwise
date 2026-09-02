// Оборудование мастерской: реестр + гарантия + UVV-проверки с журналом.
import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, isAdmin, canEditModule } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { formatDate, formatNumber } from "@/lib/i18n/datetime";
import { getEquipmentList, type EquipmentRow } from "@/lib/workshop/query";
import { daysUntil } from "@/lib/workshop/logic";
import { EquipmentForm } from "@/components/workshop/equipment-form";
import {
  EquipmentCheckForm,
  RetireEquipmentButton,
} from "@/components/workshop/equipment-check-form";
import type { Locale } from "@/lib/i18n/messages";

const CHECK_WARN_DAYS = 30;

function CheckBadge({ eq, today, locale }: { eq: EquipmentRow; today: string; locale: Locale }) {
  if (!eq.uvv_interval_months) {
    return <span className="text-xs text-muted-foreground">{t(locale, "wsNoUvv")}</span>;
  }
  if (!eq.lastCheck || !eq.nextCheckOn) {
    return (
      <span className="rounded-full bg-warning/15 px-2 py-0.5 text-xs font-medium text-warning">
        {t(locale, "wsCheckFirstDue")}
      </span>
    );
  }
  const days = daysUntil(eq.nextCheckOn, today);
  if (days < 0) {
    return (
      <span className="rounded-full bg-danger/15 px-2 py-0.5 text-xs font-medium text-danger">
        {t(locale, "wsCheckOverdue")} · {formatDate(eq.nextCheckOn, null, locale)}
      </span>
    );
  }
  return (
    <span
      className={`rounded-full px-2 py-0.5 text-xs font-medium ${
        days <= CHECK_WARN_DAYS ? "bg-warning/15 text-warning" : "bg-success/15 text-success"
      }`}
    >
      {t(locale, "wsNextCheck")}: {formatDate(eq.nextCheckOn, null, locale)}
    </span>
  );
}

export default async function WorkshopEquipmentPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "maintenance")) redirect("/workshop");
  const locale = resolveLocale(session.profile?.locale);
  const canEdit = canEditModule(session, "maintenance");
  const today = new Date().toISOString().slice(0, 10);

  const equipment = await getEquipmentList(session.organization.id);
  const active = equipment.filter((e) => e.status === "active");
  const retired = equipment.filter((e) => e.status === "retired");
  const totalCost = active.reduce((sum, e) => sum + (e.purchase_cost ?? 0), 0);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold">{t(locale, "workshopEquipment")}</h1>
          {totalCost > 0 && (
            <p className="text-sm text-muted-foreground">
              {t(locale, "repairsTotal")}: {formatNumber(totalCost, locale, 2)} €
            </p>
          )}
        </div>
        <Link href="/workshop" className="shrink-0 text-sm text-accent underline">
          {t(locale, "back")}
        </Link>
      </div>

      {canEdit && (
        <details className="group rounded-2xl bg-card p-4 shadow-sm">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-medium [&::-webkit-details-marker]:hidden">
            ＋ {t(locale, "wsAddEquipment")}
            <span className="text-xs text-muted-foreground transition group-open:rotate-90">›</span>
          </summary>
          <div className="mt-3">
            <EquipmentForm />
          </div>
        </details>
      )}

      {active.length === 0 && (
        <p className="rounded-2xl bg-card p-4 text-sm text-muted-foreground shadow-sm">
          {t(locale, "wsNoEquipment")}
        </p>
      )}

      {[...active, ...retired].map((eq) => {
        const warrantyDays = eq.warranty_until ? daysUntil(eq.warranty_until, today) : null;
        return (
          <div
            key={eq.id}
            className={`rounded-2xl bg-card p-4 shadow-sm ${eq.status === "retired" ? "opacity-60" : ""}`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold">
                  {eq.name}
                  {eq.status === "retired" && (
                    <span className="ml-2 text-xs font-normal text-muted-foreground">
                      {t(locale, "wsRetired")}
                    </span>
                  )}
                </p>
                {eq.description && (
                  <p className="mt-0.5 text-xs text-muted-foreground">{eq.description}</p>
                )}
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {eq.purchased_on && `${t(locale, "wsPurchasedOn")} ${formatDate(eq.purchased_on, null, locale)}`}
                  {eq.purchase_cost != null && ` · ${formatNumber(eq.purchase_cost, locale, 2)} €`}
                  {eq.serial_number && ` · ${t(locale, "wsSerialNumber")} ${eq.serial_number}`}
                  {eq.supplier && ` · ${eq.supplier}`}
                </p>
              </div>
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {eq.status === "active" && <CheckBadge eq={eq} today={today} locale={locale} />}
              {eq.warranty_until && warrantyDays != null && (
                <span
                  className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                    warrantyDays < 0
                      ? "bg-muted text-muted-foreground"
                      : warrantyDays <= 30
                        ? "bg-warning/15 text-warning"
                        : "bg-success/15 text-success"
                  }`}
                >
                  {t(locale, "wsWarrantyUntil")} {formatDate(eq.warranty_until, null, locale)}
                  {warrantyDays < 0 && ` · ${t(locale, "wsExpired")}`}
                </span>
              )}
            </div>

            {(eq.checks.length > 0 || (canEdit && eq.status === "active" && eq.uvv_interval_months)) && (
              <details className="group mt-2">
                <summary className="flex cursor-pointer list-none items-center gap-1 text-xs font-medium text-accent [&::-webkit-details-marker]:hidden">
                  {t(locale, "wsChecksLog")} · {eq.checks.length}
                  <span className="transition group-open:rotate-90">›</span>
                </summary>
                <div className="mt-2 space-y-2">
                  {eq.checks.length > 0 && (
                    <ul className="divide-y divide-border text-sm">
                      {eq.checks.map((c) => (
                        <li key={c.id} className="flex items-center gap-2 py-1.5">
                          <span
                            className={`shrink-0 text-xs font-medium ${
                              c.result === "passed" ? "text-success" : "text-warning"
                            }`}
                          >
                            {c.result === "passed" ? "✓" : "!"}
                          </span>
                          <span className="min-w-0 flex-1 text-xs text-muted-foreground">
                            {formatDate(c.checked_on, null, locale)} ·{" "}
                            {t(locale, c.result === "passed" ? "wsCheckPassed" : "wsCheckIssues")}
                            {c.authorName && ` · ${c.authorName}`}
                            {c.note && ` · ${c.note}`}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {canEdit && eq.status === "active" && eq.uvv_interval_months && (
                    <EquipmentCheckForm equipmentId={eq.id} />
                  )}
                </div>
              </details>
            )}

            {canEdit && (
              <details className="group mt-2">
                <summary className="flex cursor-pointer list-none items-center gap-1 text-xs font-medium text-muted-foreground [&::-webkit-details-marker]:hidden">
                  {t(locale, "edit")}
                  <span className="transition group-open:rotate-90">›</span>
                </summary>
                <div className="mt-2 space-y-2">
                  <EquipmentForm equipment={eq} />
                  <RetireEquipmentButton equipmentId={eq.id} retired={eq.status === "retired"} />
                </div>
              </details>
            )}
          </div>
        );
      })}
    </div>
  );
}
