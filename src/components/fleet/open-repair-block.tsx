// Блок «Открытый ремонт» в карточке машины (спек 2026-10-11 § 3.3): суть, этап, кто и когда завёл.
// Его видят и «Автопарк», и «Мастерская». Ссылка в Веркштат — только с правом на него; «Удалить» —
// когда функция базы разрешила (`canDelete`: свой пустой новый ремонт, даже без права на
// мастерскую). Открытых ремонтов может быть несколько — показываем каждый. Нет ремонтов — нет и
// заголовка (пустой блок «Открытый ремонт» ничего не говорил бы).
"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { deleteRepair, type NotRevertedPoint } from "@/lib/actions/repairs";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { AppIcon } from "@/components/ui/app-icon";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { errorCode } from "@/lib/i18n/action-errors";
import { formatDate } from "@/lib/i18n/datetime";
import { useI18n } from "@/lib/i18n/context";
import { REPAIR_STAGE_KEY } from "@/lib/workshop/labels";
import type { VehicleOpenRepair } from "@/lib/maintenance/query";

const WHY_KEY: Record<string, string> = {
  moved_by_other: "repairNotRevertedMoved",
  point_missing: "repairNotRevertedMissing",
  counter_changed: "repairNotRevertedCounter",
};

export function OpenRepairBlock({
  repairs,
  workshopView,
  canDelete,
  timezone,
}: {
  repairs: VehicleOpenRepair[];
  /** Право на мастерскую фирмы: без него ссылка в Веркштат увела бы на главную. */
  workshopView: boolean;
  /** Запись разрешена подпиской (canWrite): под «только чтение» «Удалить» не показываем. */
  canDelete: boolean;
  timezone: string;
}) {
  const { t, tf, tError, locale } = useI18n();
  const router = useRouter();
  const { confirm, dialog } = useConfirm();
  const [pending, start] = useGuardedSubmit();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<{ id: string; text: string } | null>(null);
  const [notReverted, setNotReverted] = useState<NotRevertedPoint[]>([]);

  if (repairs.length === 0 && notReverted.length === 0) return null;

  const remove = async (id: string) => {
    if (!(await confirm(t("repairDeleteConfirm"), t("delete")))) return;
    setError(null);
    setBusyId(id);
    start(async () => {
      try {
        const r = await deleteRepair(id);
        if (r.notReverted.length > 0) setNotReverted(r.notReverted);
        router.refresh();
      } catch (e) {
        setError({ id, text: tError(errorCode(e)) });
      } finally {
        setBusyId(null);
      }
    });
  };

  return (
    <section aria-label={t("repairOpenBlockTitle")} className="mb-4 rounded-2xl border border-warning/45 bg-warning/10 p-4 shadow-sm">
      {repairs.length > 0 && (
        <>
          <p className="flex items-center gap-2 text-sm font-semibold">
            <AppIcon name="wrench" className="size-4 shrink-0" />
            {t("repairOpenBlockTitle")}
          </p>
          <ul className="mt-3 space-y-3">
            {repairs.map((r) => (
              <li key={r.id} className="rounded-xl bg-card p-3">
                <p className="break-words text-sm font-medium">{r.description}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {t(REPAIR_STAGE_KEY[r.status] ?? "repairStageNew")}
                  {" · "}
                  {[
                    r.createdByName ? tf("repairCreatedBy", { name: r.createdByName }) : "",
                    formatDate(r.recordedAt, timezone, locale),
                  ]
                    .filter(Boolean)
                    .join(", ")}
                </p>
                {(workshopView || (canDelete && r.canDelete)) && (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    {workshopView && (
                      <Link
                        prefetch={false}
                        href={`/workshop/repairs/${r.id}`}
                        className="inline-flex min-h-11 items-center rounded-xl border border-border px-3 text-sm font-medium"
                      >
                        {t("repairOpenInWorkshop")}
                      </Link>
                    )}
                    {canDelete && r.canDelete && (
                      <button
                        type="button"
                        onClick={() => void remove(r.id)}
                        disabled={pending}
                        className="inline-flex min-h-11 items-center rounded-xl border border-border px-3 text-sm font-medium text-danger disabled:opacity-50"
                      >
                        {pending && busyId === r.id ? "…" : t("delete")}
                      </button>
                    )}
                  </div>
                )}
                {error?.id === r.id && (
                  <p role="alert" className="mt-2 text-sm text-danger">
                    {error.text}
                  </p>
                )}
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-muted-foreground">{t("repairStatusHeld")}</p>
        </>
      )}

      {notReverted.length > 0 && (
        <div role="status" className="mt-3 space-y-1 rounded-xl border border-warning/50 bg-card p-3 text-sm">
          <p className="font-medium">{t("repairNotRevertedTitle")}</p>
          <ul className="list-disc space-y-0.5 pl-5">
            {notReverted.map((n, i) => (
              <li key={`${n.itemId || "counter"}-${i}`}>
                {tf(WHY_KEY[n.why] ?? "repairNotRevertedOther", {
                  title: n.why === "counter_changed" || !n.title ? t("repairResetCounter") : n.title,
                })}
              </li>
            ))}
          </ul>
          <button type="button" onClick={() => setNotReverted([])} className="min-h-11 text-sm font-medium text-accent">
            {t("repairNotRevertedOk")}
          </button>
        </div>
      )}
      {dialog}
    </section>
  );
}
