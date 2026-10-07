"use client";

// Меню «⋯» в шапке карточки вещи (спек 2026-10-07-ptouch-labels § 8, по образцу
// VehicleActionsMenu). Стоит вне ItemActions: тот блок только для правки и закрыт при
// подписке только для чтения, а печатать наклейку может и тот, у кого «Инвентарь» на
// просмотр. Пункт открывает лист печати, а не печатает вслепую. Если наклейку уже
// отмечали наклеенной, пункт так и подписан — «ещё раз».
import { useCallback, useState } from "react";
import { AppIcon } from "@/components/ui/app-icon";
import { PrintLabelSheet, type PrintLabelItem } from "@/components/inventory/print-label-sheet";
import { useI18n } from "@/lib/i18n/context";
import type { InventoryLabelProfile } from "@/types/inventory";

export function InventoryItemMenu({
  item,
  profiles,
  companyId,
  canEdit,
  readOnly = false,
}: {
  item: PrintLabelItem & { applied: boolean };
  profiles: InventoryLabelProfile[];
  companyId: string;
  canEdit: boolean;
  /** Право правки есть, но подписка только для чтения. */
  readOnly?: boolean;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [printing, setPrinting] = useState(false);
  const closePrint = useCallback(() => setPrinting(false), []);
  const label = t(item.applied ? "invLblPrintAgain" : "invLblPrintOne");
  const row = "flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-medium hover:bg-muted";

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
          <div role="menu" className="absolute right-0 z-50 mt-1 w-60 rounded-xl border border-border bg-card p-1 shadow-lg">
            <button
              type="button"
              role="menuitem"
              className={row}
              onClick={() => {
                setOpen(false);
                setPrinting(true);
              }}
            >
              <AppIcon name="grid" className="size-4.5 shrink-0" /> {label}
            </button>
          </div>
        </>
      )}
      {printing && (
        <PrintLabelSheet
          item={item}
          title={label}
          profiles={profiles}
          companyId={companyId}
          canEdit={canEdit}
          readOnly={readOnly}
          onClose={closePrint}
        />
      )}
    </div>
  );
}
