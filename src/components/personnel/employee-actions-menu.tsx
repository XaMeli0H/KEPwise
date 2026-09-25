"use client";

import Link from "next/link";
import { useState } from "react";
import { useI18n } from "@/lib/i18n/context";
import { AppIcon } from "@/components/ui/app-icon";

/** Меню «⋯» в шапке сотрудника: редактировать, добавить документ / больничный. */
export function EmployeeActionsMenu({
  employeeId,
  canAddSickLeave = true,
  canAddLeave = false,
  canMove = false,
}: {
  employeeId: string;
  /** sick_leaves пишут только hr|scheduling — fleet-редактору пункт не показываем. */
  canAddSickLeave?: boolean;
  /** Отпуск заводится в календаре (scheduling|hr); отсюда — с уже выбранным человеком и возвратом в карточку. */
  canAddLeave?: boolean;
  /** Перемещение в другую локацию (132): владелец/админ, локаций больше одной. Последним — редкое действие. */
  canMove?: boolean;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const base = `/employees/${employeeId}`;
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
          <div role="menu" className="absolute right-0 z-50 mt-1 w-56 rounded-xl border border-border bg-card p-1 shadow-lg">
            <Link prefetch={false} href={`${base}?edit=1`} className={item} onClick={() => setOpen(false)}>
              <AppIcon name="pencil" className="size-4.5 shrink-0" /> {t("editEmployee")}
            </Link>
            <Link prefetch={false} href={`${base}?add=doc`} className={item} onClick={() => setOpen(false)}>
              <AppIcon name="file" className="size-4.5 shrink-0" /> {t("addDocument")}
            </Link>
            {canAddSickLeave && (
              <Link prefetch={false} href={`${base}?add=sick`} className={item} onClick={() => setOpen(false)}>
                <AppIcon name="thermometer" className="size-4.5 shrink-0" /> {t("addSickLeave")}
              </Link>
            )}
            {canAddLeave && (
              <Link prefetch={false} href={`/scheduling?add=1&emp=${employeeId}&back=${encodeURIComponent(base)}`} className={item} onClick={() => setOpen(false)}>
                <AppIcon name="calendar" className="size-4.5 shrink-0" /> {t("addLeave")}
              </Link>
            )}
            {canMove && (
              <Link prefetch={false} href={`${base}?move=1`} className={`${item} border-t border-border`} onClick={() => setOpen(false)}>
                <AppIcon name="grid" className="size-4.5 shrink-0" /> {t("locMoveTo")}
              </Link>
            )}
          </div>
        </>
      )}
    </div>
  );
}
