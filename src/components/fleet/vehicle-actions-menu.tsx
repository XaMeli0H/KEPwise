"use client";

import Link from "next/link";
import { useState } from "react";
import { useI18n } from "@/lib/i18n/context";
import { AppIcon } from "@/components/ui/app-icon";

/**
 * Меню «⋯» в шапке авто: добавить задачу / документ, редактировать. Пункты —
 * по правам: тот, кто может только документы (мастерская), не видит «Изменить»
 * и «Задачу», иначе форма открывалась и отказывала уже при сохранении.
 */
export function VehicleActionsMenu({
  vehicleId,
  canEditFleet,
  canEditDocs,
  canMove = false,
  canTransfer = false,
  canAddRepair = false,
  canRecordWork = false,
  canSeeInspection = true,
  canSeeHistory = true,
}: {
  vehicleId: string;
  canEditFleet: boolean;
  canEditDocs: boolean;
  /** Карточка обхода открывается с правом «Обходы» или «Автопарк» (L3, 27.09). */
  canSeeInspection?: boolean;
  /** История машины — только с правом «Автопарк»: без него пункт уводил на главную. */
  canSeeHistory?: boolean;
  /** Перемещение в другую локацию (132): владелец/админ, локаций больше одной. Последним — редкое действие. */
  canMove?: boolean;
  /** Передача в связанную фирму: есть право правки автопарка и хотя бы одна фирма-получатель. */
  canTransfer?: boolean;
  /** «Добавить ремонт»: `maintenance: edit` или `fleet: edit`; архивной машине — нет (repairMenuRights). */
  canAddRepair?: boolean;
  /** «Записать выполненную работу»: только `maintenance: edit`. */
  canRecordWork?: boolean;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const base = `/fleet/${vehicleId}`;
  const item = "flex items-center gap-2 rounded-lg px-3 py-2.5 text-sm font-medium hover:bg-muted";

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t("more")}
        className="rounded-lg p-2 text-muted-foreground hover:bg-muted"
      >
        <AppIcon name="more" className="size-5" />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} aria-hidden="true" />
          <div
            role="menu"
            className="absolute right-0 z-50 mt-1 w-56 rounded-xl border border-border bg-card p-1 shadow-lg"
          >
            {canEditFleet && (
              <Link prefetch={false} href={`${base}?add=task`} className={item} onClick={() => setOpen(false)}>
                <AppIcon name="plus" className="size-4.5 shrink-0" /> {t("addTask")}
              </Link>
            )}
            {canEditDocs && (
              <Link prefetch={false} href={`${base}?add=doc`} className={item} onClick={() => setOpen(false)}>
                <AppIcon name="file" className="size-4.5 shrink-0" /> {t("addDocument")}
              </Link>
            )}
            {canAddRepair && (
              <Link prefetch={false} href={`${base}?repair=1`} className={item} onClick={() => setOpen(false)}>
                <AppIcon name="wrench" className="size-4.5 shrink-0" /> {t("repairAdd")}
              </Link>
            )}
            {canRecordWork && (
              <Link prefetch={false} href={`${base}?recorded=1`} className={item} onClick={() => setOpen(false)}>
                <AppIcon name="ok" className="size-4.5 shrink-0" /> {t("repairRecordDone")}
              </Link>
            )}
            {canSeeInspection && (
              <Link prefetch={false} href={`/inspection/${vehicleId}`} className={item} onClick={() => setOpen(false)}>
                <AppIcon name="inspection" className="size-4.5 shrink-0" /> {t("inspectionRecord")}
              </Link>
            )}
            {canSeeHistory && (
              <Link prefetch={false} href={`${base}/history`} className={item} onClick={() => setOpen(false)}>
                <AppIcon name="clock" className="size-4.5 shrink-0" /> {t("vehicleHistory")}
              </Link>
            )}
            {canEditFleet && (
              <Link prefetch={false} href={`${base}?edit=1`} className={item} onClick={() => setOpen(false)}>
                <AppIcon name="pencil" className="size-4.5 shrink-0" /> {t("editVehicle")}
              </Link>
            )}
            {canEditFleet && (
              <Link prefetch={false} href={`${base}?status=1`} className={item} onClick={() => setOpen(false)}>
                <AppIcon name="target" className="size-4.5 shrink-0" /> {t("changeStatus")}
              </Link>
            )}
            {canMove && (
              <Link prefetch={false} href={`${base}?move=1`} className={`${item} border-t border-border`} onClick={() => setOpen(false)}>
                <AppIcon name="grid" className="size-4.5 shrink-0" /> {t("locMoveTo")}
              </Link>
            )}
            {canTransfer && (
              <Link prefetch={false} href={`${base}?transfer=1`} className={`${item} ${canMove ? "" : "border-t border-border"}`} onClick={() => setOpen(false)}>
                <AppIcon name="swap" className="size-4.5 shrink-0" /> {t("lnkTrMenu")}
              </Link>
            )}
          </div>
        </>
      )}
    </div>
  );
}
