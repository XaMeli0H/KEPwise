import Link from "next/link";
import { partDisplayName } from "@/lib/maintenance/parts-label";
import { homePath } from "@/lib/auth/home";
import { AppIcon } from "@/components/ui/app-icon";
import { notFound, redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, isAdmin, canEditModule } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { formatNumber, formatDate, todayIn } from "@/lib/i18n/datetime";
import { getRepair } from "@/lib/maintenance/query";
import {
  updateRepair,
  startRepairWork,
  completeRepair,
  deleteRepair,
  deleteRepairPart,
} from "@/lib/actions/maintenance";
import { isUnderWarranty } from "@/lib/maintenance/calc";
import { PartForm } from "@/components/maintenance/part-form";
import { RepairActionsMenu } from "@/components/maintenance/repair-actions-menu";
import { SubmitButton } from "@/components/ui/submit-button";
import { Input, Label } from "@/components/ui/input";
import type { RepairStatus } from "@/types/database";

export default async function RepairDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ delete?: string }>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "maintenance")) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  const data = await getRepair(session.organization.id, id);
  if (!data) notFound();

  const { repair, parts, vehicle, total, serviceItem } = data;
  const today = todayIn(session.organization.timezone);
  const warranty = vehicle ? isUnderWarranty(vehicle.warranty_expires_at ?? null, today) : false;
  const canEdit = canEditModule(session, "maintenance");
  const showDelete = canEdit && sp.delete === "1";

  // Один тап по стадии = смена статуса. «Готов» дополнительно освобождает машину.
  async function setStage(formData: FormData) {
    "use server";
    const s = String(formData.get("status")) as RepairStatus;
    if (s === "done") await completeRepair({ id });
    else if (s === "in_progress") await startRepairWork({ id });
    else await updateRepair({ id, status: s });
  }
  async function saveLabor(formData: FormData) {
    "use server";
    const raw = String(formData.get("labor_cost") ?? "").trim();
    await updateRepair({ id, laborCost: raw ? Number(raw) : 0 });
  }
  async function deleteRepairAction() {
    "use server";
    await deleteRepair(id);
    redirect(vehicle?.id ? `/fleet/${vehicle.id}?tab=repairs` : "/fleet");
  }

  const STAGES: { value: RepairStatus; label: string }[] = [
    { value: "open", label: t(locale, "repairOpen") },
    { value: "in_progress", label: t(locale, "repairInProgress") },
    { value: "done", label: t(locale, "repairDone") },
  ];

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h1 className="text-xl font-extrabold tracking-wide">
            {vehicle?.plate_number || vehicle?.fleet_number || "—"}
          </h1>
          <p className="text-xs text-muted-foreground">
            {vehicle?.plate_number ? `№ ${vehicle.fleet_number} · ` : ""}
            {repair.occurred_on} · {t(locale, repair.severity === "major" ? "repairMajor" : "repairMinor")}
            {repair.authorName ? <> · <AppIcon name="user" className="inline size-3 -translate-y-px" /> {repair.authorName}</> : ""}
          </p>
        </div>
        {canEdit && <RepairActionsMenu repairId={repair.id} />}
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
            <SubmitButton variant="danger" className="w-full">
              <AppIcon name="trash" className="inline size-4 -translate-y-px" /> {t(locale, "deleteRepair")}
            </SubmitButton>
          </form>
        </section>
      )}

      {warranty && (
        <p className="rounded-xl bg-warning/15 px-3 py-2 text-sm text-warning">
          <AppIcon name="warn" className="inline size-4 -translate-y-px" /> {t(locale, "repairWarrantyAlert")}
          {vehicle?.warranty_dealer_name ? `: ${vehicle.warranty_dealer_name}` : ""}
        </p>
      )}

      {repair.work_warranty_until && (
        <p className="rounded-xl bg-success/15 px-3 py-2 text-sm text-success">
          {t(locale, "wsWorkWarrantyUntil")} {formatDate(repair.work_warranty_until, null, locale)}
        </p>
      )}

      {/* Стадия — переключатель (для редактирования) или статус (для просмотра) */}
      {canEdit ? (
        <div className="grid grid-cols-3 gap-1 rounded-2xl bg-muted/40 p-1">
          {STAGES.map((s) => {
            const active = repair.status === s.value;
            return (
              <form key={s.value} action={setStage}>
                <input type="hidden" name="status" value={s.value} />
                <button
                  type="submit"
                  className={`w-full rounded-xl px-2 py-2 text-xs font-semibold transition ${
                    active ? "bg-accent text-accent-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {s.label}
                </button>
              </form>
            );
          })}
        </div>
      ) : (
        <div className="rounded-2xl bg-muted/40 p-3 text-center text-sm font-semibold">
          {STAGES.find((s) => s.value === repair.status)?.label}
        </div>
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
        {repair.odometer != null && (
          <p className="text-muted-foreground">
            {t(locale, "odometer")}: {formatNumber(repair.odometer, locale)} {t(locale, "km")}
          </p>
        )}
        {/* Пункт регламента: от него закрытый ремонт ставит точку отсчёта (143).
            Виден здесь, чтобы ошибку в выборе пункта было где заметить. */}
        {serviceItem && (
          <p className="text-muted-foreground">
            <AppIcon name="belt" className="inline size-3.5 -translate-y-px" /> {t(locale, "repairServiceItem")}:{" "}
            {serviceItem.title}
            {serviceItem.archived_at ? ` · ${t(locale, "archivedLabel")}` : ""}
          </p>
        )}
      </section>

      {/* Расходы — всё инлайн: работа + запчасти */}
      <section className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
        {canEdit ? (
          <form action={saveLabor} className="flex items-end gap-2">
            <div className="flex-1">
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
            <SubmitButton variant="secondary">
              {t(locale, "save")}
            </SubmitButton>
          </form>
        ) : (
          <div className="flex justify-between text-sm">
            <span className="text-muted-foreground">{t(locale, "repairLabor")} (€)</span>
            <span className="font-medium tabular-nums">{formatNumber(repair.labor_cost, locale, 2)} €</span>
          </div>
        )}

        <div className="border-t border-border pt-3">
          <p className="mb-2 text-sm font-medium">{t(locale, "repairParts")}</p>
          {parts.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t(locale, "partsNone")}</p>
          ) : (
            <div className="mb-3 space-y-2">
              {parts.map((p) => (
                <div key={p.id} className="flex items-center justify-between gap-2 border-b border-border pb-2 text-sm last:border-0 last:pb-0">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{partDisplayName(p.name, locale)}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {[p.part_number, p.supplier].filter(Boolean).join(" · ") || "—"}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-3">
                    <p className="font-medium tabular-nums">{formatNumber(p.cost, locale, 2)} €</p>
                    {canEdit && (
                      <form
                        action={async () => {
                          "use server";
                          await deleteRepairPart(p.id);
                        }}
                      >
                        <button type="submit" className="text-xs text-muted-foreground hover:text-red-600" aria-label={t(locale, "delete")}>
                          ✕
                        </button>
                      </form>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
          {canEdit && <PartForm repairId={repair.id} />}
        </div>
      </section>

      <p className="text-right text-lg font-semibold">
        {t(locale, "repairTotalLabel")}: {formatNumber(total, locale, 2)} €
      </p>
    </div>
  );
}
