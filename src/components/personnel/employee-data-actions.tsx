"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { exportEmployeeData, deleteEmployeeData } from "@/lib/actions/employee-data";
import { useI18n } from "@/lib/i18n/context";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";

/**
 * Права субъекта данных (DSGVO Art. 15–17): выгрузка всех данных сотрудника в JSON
 * и безвозвратное удаление. Только для админов (рендерится при canEdit).
 */
export function EmployeeDataActions({ employeeId }: { employeeId: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const { confirm, dialog } = useConfirm();

  function onExport() {
    startTransition(async () => {
      const res = await exportEmployeeData(employeeId);
      if (!res.ok || !res.data) return;
      const blob = new Blob([JSON.stringify(res.data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `employee-${employeeId}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    });
  }

  async function onDelete() {
    if (!(await confirm(t("deletePermanentlyConfirm")))) return;
    startTransition(async () => {
      const res = await deleteEmployeeData(employeeId);
      if (res.ok) router.push("/employees");
    });
  }

  return (
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="secondary" onClick={onExport} disabled={pending}>
        {t("exportData")}
      </Button>
      <Button type="button" variant="danger" onClick={onDelete} disabled={pending}>
        {t("deletePermanently")}
      </Button>
      {dialog}
    </div>
  );
}
