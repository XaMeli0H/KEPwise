import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { getRepair } from "@/lib/maintenance/query";
import { updateRepair, deleteRepair } from "@/lib/actions/maintenance";
import { isUnderWarranty } from "@/lib/maintenance/calc";
import { PartForm } from "@/components/maintenance/part-form";
import { RepairActionsMenu } from "@/components/maintenance/repair-actions-menu";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";

export default async function RepairDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ add?: string; finish?: string; delete?: string }>;
}) {
  const { id } = await params;
  const sp = await searchParams;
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
  const showAddPart = sp.add === "part";
  const showFinish = sp.finish === "1";
  const showDelete = sp.delete === "1";

  async function deleteRepairAction() {
    "use server";
    await deleteRepair(id);
    redirect(vehicle?.id ? `/fleet/${vehicle.id}?tab=repairs` : "/fleet");
  }

  async function startRepair() {
    "use server";
    await updateRepair({ id, status: "in_progress" });
  }
  async function reopenRepair() {
    "use server";
    await updateRepair({ id, status: "in_progress" });
  }
  async function finishRepair(formData: FormData) {
    "use server";
    const laborRaw = String(formData.get("labor_cost") ?? "").trim();
    await updateRepair({
      id,
      status: "done",
      ...(laborRaw ? { laborCost: Number(laborRaw) } : {}),
    });
    redirect(`/maintenance/${id}`);
  }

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
        <RepairActionsMenu repairId={repair.id} />
      </div>

      {showDelete && (
        <section className="rounded-2xl border border-danger/40 bg-danger/10 p-4">
          <div className="mb-1 flex items-center justify-between">
            <p className="text-sm font-semibold text-danger">{t(locale, "deleteRepair")}?</p>
            <Link href={`/maintenance/${id}`} className="text-xs text-muted-foreground hover:underline">
              ✕ {t(locale, "cancel")}
            </Link>
          </div>
          <p className="mb-3 text-xs text-muted-foreground">{t(locale, "deleteIrreversible")}</p>
          <form action={deleteRepairAction}>
            <Button type="submit" variant="danger" className="w-full">
              🗑 {t(locale, "deleteRepair")}
            </Button>
          </form>
        </section>
      )}

      {warranty && (
        <p className="rounded-xl bg-warning/15 px-3 py-2 text-sm text-warning">
          ⚠ {t(locale, "repairWarrantyAlert")}
          {vehicle?.warranty_dealer_name ? `: ${vehicle.warranty_dealer_name}` : ""}
        </p>
      )}

      {/* Стадии: Запланирован → В процессе → Готов */}
      {repair.status === "open" && (
        <form action={startRepair}>
          <Button type="submit" className="w-full">
            ▶ {t(locale, "startRepair")}
          </Button>
        </form>
      )}
      {repair.status === "in_progress" && !showFinish && (
        <Link href={`/maintenance/${id}?finish=1`} className="block">
          <Button className="w-full">✓ {t(locale, "finishRepair")}</Button>
        </Link>
      )}
      {repair.status === "done" && (
        <form action={reopenRepair}>
          <Button type="submit" variant="secondary" className="w-full">
            ↻ {t(locale, "reopenRepair")}
          </Button>
        </form>
      )}

      {/* Панель завершения: внести/подтвердить расходы */}
      {repair.status === "in_progress" && showFinish && (
        <section className="rounded-2xl border border-accent/40 bg-accent/10 p-4">
          <div className="mb-2 flex items-center justify-between">
            <p className="text-sm font-semibold">{t(locale, "finishRepair")}</p>
            <Link href={`/maintenance/${id}`} className="text-xs text-muted-foreground hover:underline">
              ✕ {t(locale, "cancel")}
            </Link>
          </div>
          <form action={finishRepair} className="space-y-3">
            <div>
              <Label htmlFor="labor_cost">{t(locale, "repairLabor")} (€)</Label>
              <Input
                id="labor_cost"
                name="labor_cost"
                type="number"
                step="0.01"
                inputMode="decimal"
                defaultValue={repair.labor_cost || ""}
                placeholder="0"
              />
            </div>
            <p className="text-sm text-muted-foreground">
              {t(locale, "repairTotalLabel")}: {total.toFixed(2)} €
            </p>
            <Button type="submit" className="w-full">
              {t(locale, "confirmFinish")}
            </Button>
          </form>
        </section>
      )}

      <section className="space-y-2 rounded-2xl bg-card p-4 text-sm shadow-sm">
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

      {showAddPart && (
        <div>
          <div className="mb-2 flex items-center justify-end">
            <Link href={`/maintenance/${id}`} className="text-xs text-muted-foreground hover:underline">
              ✕ {t(locale, "cancel")}
            </Link>
          </div>
          <PartForm repairId={repair.id} />
        </div>
      )}

      <p className="text-right text-lg font-semibold">
        {t(locale, "repairTotalLabel")}: {total.toFixed(2)} €
      </p>
    </div>
  );
}
