"use client";

// Переключатель локаций (127; «локации» вместо «депо» с 13.09). Живёт только
// в «Инструментах», чтобы не мозолить глаза в рабочих разделах. Название
// компании — отдельной строкой, список — только локации с членством: о
// локации без доступа человек отсюда не узнает. Главная локация подписана
// «Основная» (или своим именем, 133), а не именем компании — цепочка
// «компания → локация» читается.
import { useTransition } from "react";
import { switchDepot } from "@/lib/actions/depots";
import { useI18n } from "@/lib/i18n/context";
import { AppIcon } from "@/components/ui/app-icon";
import { depotLabel, type DepotInfo } from "@/lib/auth/active-org";

export function DepotSwitcher({
  depots,
  activeId,
  companyName,
}: {
  depots: DepotInfo[];
  activeId: string;
  companyName: string | null;
}) {
  const { t } = useI18n();
  const [pending, start] = useTransition();
  if (depots.length < 2) return null;
  return (
    <div className="mb-3 rounded-2xl bg-card p-3 shadow-sm">
      <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
        {companyName ?? ""}
      </p>
      <label className="flex items-center gap-2">
        <AppIcon name="grid" className="size-4 shrink-0 text-muted-foreground" />
        <span className="sr-only">{t("depotSwitch")}</span>
        <select
          aria-label={t("depotSwitch")}
          value={activeId}
          disabled={pending}
          onChange={(e) => start(() => switchDepot(e.target.value))}
          className="min-h-10 flex-1 rounded-xl border border-border bg-card px-3 text-sm font-medium text-foreground disabled:opacity-60"
        >
          {depots.map((d) => (
            <option key={d.id} value={d.id}>
              {depotLabel(d, t("depotHead"))}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
