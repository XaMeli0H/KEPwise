import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { getRepair } from "@/lib/maintenance/query";
import { isUnderWarranty } from "@/lib/maintenance/calc";
import { PartForm } from "@/components/maintenance/part-form";

export default async function RepairDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "maintenance")) redirect("/fleet");
  const locale = resolveLocale(session.profile?.locale);
  const data = await getRepair(session.organization.id, id);
  if (!data) notFound();

  const { repair, parts, vehicle, total } = data;
  const today = new Date().toISOString().slice(0, 10);
  const warranty = vehicle ? isUnderWarranty(vehicle.warranty_expires_at, today) : false;
  const statusKey =
    repair.status === "open" ? "repairOpen" : repair.status === "in_progress" ? "repairInProgress" : "repairDone";

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h1 className="text-xl font-extrabold tracking-wide">
            {vehicle?.plate_number || vehicle?.fleet_number || "—"}
          </h1>
          <p className="text-xs text-muted-foreground">
            {vehicle?.plate_number ? `№ ${vehicle.fleet_number} · ` : ""}
            {repair.occurred_on} · {t(locale, repair.severity === "major" ? "repairMajor" : "repairMinor")} ·{" "}
            {t(locale, statusKey)}
          </p>
        </div>
        <Link
          href={`/maintenance/${repair.id}/edit`}
          className="shrink-0 rounded-xl border border-border bg-card px-3 py-2 text-sm"
        >
          {t(locale, "edit")}
        </Link>
      </div>

      {warranty && (
        <p className="rounded-xl bg-warning/15 px-3 py-2 text-sm text-warning">
          ⚠ {t(locale, "repairWarrantyAlert")}
          {vehicle?.warranty_dealer_name ? `: ${vehicle.warranty_dealer_name}` : ""}
        </p>
      )}

      <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm text-sm">
        <p className="text-foreground">{repair.description}</p>
        {repair.is_external && (
          <p className="text-muted-foreground">
            {t(locale, "repairExternal")}: {repair.service_name || "—"}
          </p>
        )}
        {repair.invoice_number && (
          <p className="text-muted-foreground">
            {t(locale, "repairInvoice")}: {repair.invoice_number}
          </p>
        )}
        <p className="text-muted-foreground">
          {t(locale, "repairLabor")}: {repair.labor_cost.toFixed(2)} €
        </p>
      </section>

      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <p className="mb-2 text-sm font-medium">{t(locale, "repairParts")}</p>
        {parts.length === 0 ? (
          <p className="text-sm text-muted-foreground">—</p>
        ) : (
          <div className="space-y-2">
            {parts.map((p) => (
              <div key={p.id} className="flex items-center justify-between border-b border-border pb-2 text-sm last:border-0 last:pb-0">
                <div>
                  <p className="font-medium">{p.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {[p.part_number, p.supplier].filter(Boolean).join(" · ") || "—"}
                  </p>
                </div>
                <p className="font-medium">{p.cost.toFixed(2)} €</p>
              </div>
            ))}
          </div>
        )}
      </section>

      <PartForm repairId={repair.id} />

      <p className="text-right text-lg font-semibold">
        {t(locale, "repairTotalLabel")}: {total.toFixed(2)} €
      </p>
    </div>
  );
}
