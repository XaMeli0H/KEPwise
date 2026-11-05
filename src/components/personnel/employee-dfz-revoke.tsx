"use client";

// «Отозвать» в блоке Fahrzeugschein карточки сотрудника: та же форма, что в списке копий машины.
import { useState } from "react";
import { useI18n } from "@/lib/i18n/context";
import { Button } from "@/components/ui/button";
import { RevokeForm } from "@/components/fleet/dfz-issue-sheet";

export function EmployeeDfzRevoke({ vehicleId, employeeId }: { vehicleId: string; employeeId: string }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-2">
      {!open && (
        <Button type="button" variant="ghost" className="min-h-9 px-3 text-xs text-danger" onClick={() => setOpen(true)}>
          {t("dfzBtnRevoke")}
        </Button>
      )}
      {open && <RevokeForm vehicleId={vehicleId} employeeId={employeeId} onDone={() => setOpen(false)} />}
    </div>
  );
}
