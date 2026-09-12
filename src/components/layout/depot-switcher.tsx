"use client";

// Переключатель депо (127) под шапкой. Показывается только когда депо больше
// одного — у компании без депо ничего не меняется. Список — только депо с
// членством: о депо без доступа человек отсюда не узнает.
import { useTransition } from "react";
import { switchDepot } from "@/lib/actions/depots";
import { useI18n } from "@/lib/i18n/context";
import { AppIcon } from "@/components/ui/app-icon";
import type { DepotInfo } from "@/lib/auth/active-org";

export function DepotSwitcher({ depots, activeId }: { depots: DepotInfo[]; activeId: string }) {
  const { t } = useI18n();
  const [pending, start] = useTransition();
  if (depots.length < 2) return null;
  return (
    <div className="shrink-0 border-b border-border bg-card/60 px-4 py-1.5">
      <label className="flex items-center gap-2 text-xs text-muted-foreground">
        <AppIcon name="grid" className="size-3.5 shrink-0" />
        <span className="sr-only">{t("depotSwitch")}</span>
        <select
          aria-label={t("depotSwitch")}
          value={activeId}
          disabled={pending}
          onChange={(e) => start(() => switchDepot(e.target.value))}
          className="min-h-8 flex-1 rounded-lg border border-border bg-card px-2 text-sm font-medium text-foreground disabled:opacity-60"
        >
          {depots.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
              {d.isHead ? ` · ${t("depotHead")}` : ""}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
