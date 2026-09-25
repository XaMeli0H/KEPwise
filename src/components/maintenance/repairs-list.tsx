"use client";

import { AppIcon } from "@/components/ui/app-icon";
import Link from "next/link";
import { useState } from "react";
import { useI18n } from "@/lib/i18n/context";
import { formatDate } from "@/lib/i18n/datetime";
import { advanceRepairStage } from "@/lib/actions/maintenance";
import type { RepairListItem } from "@/lib/maintenance/query";
import type { RepairStatus, RepairSeverity } from "@/types/database";

function statusKey(s: RepairStatus) {
  return s === "open" ? "repairOpen" : s === "in_progress" ? "repairInProgress" : "repairDone";
}
function statusClass(s: RepairStatus) {
  return s === "done" ? "text-success" : s === "in_progress" ? "text-warning" : "text-muted-foreground";
}
function severityKey(s: RepairSeverity) {
  return s === "major" ? "repairMajor" : "repairMinor";
}

export function RepairsList({ repairs, canEdit = true }: { repairs: RepairListItem[]; canEdit?: boolean }) {
  const { t, locale } = useI18n();
  const [q, setQ] = useState("");

  const query = q.trim().toLowerCase();
  const shown = query
    ? repairs.filter((r) =>
        `${r.fleetNumber} ${r.plateNumber} ${r.make} ${r.model} ${r.description}`
          .toLowerCase()
          .includes(query),
      )
    : repairs;

  return (
    <div className="space-y-3">
      <input
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder={t("repairVehicleSearch")}
        className="min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm"
      />

      {shown.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("repairNone")}</p>
      ) : (
        <div className="space-y-2">
          {shown.map((r) => (
            <div key={r.id} className="flex items-stretch gap-2">
              <Link prefetch={false} href={`/maintenance/${r.id}`} className="block min-w-0 flex-1 rounded-2xl bg-card p-4 shadow-sm">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-base font-extrabold tracking-wide">
                      {r.plateNumber || r.fleetNumber}
                      <span className="text-xs font-normal text-muted-foreground"> · {formatDate(r.occurred_on, null, locale)}</span>
                    </p>
                    <p className="truncate text-sm text-muted-foreground">{r.description}</p>
                    <p className="text-xs text-muted-foreground">
                      {t(severityKey(r.severity))} ·{" "}
                      <span className={statusClass(r.status)}>{t(statusKey(r.status))}</span>
                      {r.under_warranty ? ` · ${t("repairWarranty")}` : ""}
                      {r.authorName ? <> · <AppIcon name="user" className="inline size-3 -translate-y-px" /> {r.authorName}</> : ""}
                    </p>
                  </div>
                  <p className="shrink-0 pl-2 text-right font-semibold">{r.total.toFixed(0)} €</p>
                </div>
              </Link>
              {canEdit && r.status !== "done" && (
                <form action={advanceRepairStage} className="flex shrink-0">
                  <input type="hidden" name="id" value={r.id} />
                  <input type="hidden" name="to" value={r.status === "open" ? "in_progress" : "done"} />
                  <button
                    type="submit"
                    aria-label={r.status === "open" ? t("startRepair") : t("repairDone")}
                    className="flex w-14 items-center justify-center rounded-2xl bg-accent/15 text-xl text-accent shadow-sm hover:bg-accent/25"
                  >
                    {r.status === "open" ? "▶" : "✓"}
                  </button>
                </form>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
