"use client";

import { useState, useTransition } from "react";
import { setActiveOrg, setOrgLimit, deleteOrganization } from "@/lib/actions/platform";
import { useI18n } from "@/lib/i18n/context";

export function OrgRow({
  org,
  vehicles,
  members,
  isActive,
}: {
  org: { id: string; name: string; vehicle_limit: number };
  vehicles: number;
  members: number;
  isActive: boolean;
}) {
  const { t } = useI18n();
  const [pending, start] = useTransition();
  const [limit, setLimit] = useState(String(org.vehicle_limit));

  return (
    <div className={`rounded-2xl bg-card p-4 shadow-sm ${isActive ? "ring-1 ring-amber-500/50" : ""}`}>
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-semibold">
            {isActive && <span className="text-amber-500">● </span>}
            {org.name}
          </p>
          <p className="text-xs text-muted-foreground">
            🚚 {vehicles}/{org.vehicle_limit} · 👥 {members}
          </p>
        </div>
        <button
          type="button"
          disabled={pending || isActive}
          onClick={() => start(() => setActiveOrg(org.id))}
          className="shrink-0 rounded-xl bg-accent px-3 py-2 text-xs font-medium text-accent-foreground disabled:opacity-50"
        >
          {t("enterAsOrg")}
        </button>
      </div>
      <div className="mt-2 flex items-center gap-2">
        <label className="text-xs text-muted-foreground">{t("vehicleLimit")}</label>
        <input
          type="number"
          min={1}
          value={limit}
          onChange={(e) => setLimit(e.target.value)}
          className="min-h-9 w-20 rounded-lg border border-border bg-card px-2 text-sm"
        />
        <button
          type="button"
          disabled={pending}
          onClick={() => start(() => setOrgLimit(org.id, Number(limit) || 1))}
          className="min-h-9 rounded-lg border border-border px-3 text-xs disabled:opacity-50"
        >
          {t("save")}
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={() => {
            if (!confirm(t("deleteOrgConfirm"))) return;
            start(async () => {
              await deleteOrganization(org.id);
            });
          }}
          className="ml-auto min-h-9 rounded-lg px-2 text-xs text-danger hover:underline disabled:opacity-50"
        >
          {t("deleteOrg")}
        </button>
      </div>
    </div>
  );
}
