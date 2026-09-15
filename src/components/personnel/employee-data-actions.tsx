"use client";

import { useState, useTransition } from "react";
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
  const { t, tError } = useI18n();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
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
    setError(null);
    startTransition(async () => {
      const res = await deleteEmployeeData(employeeId);
      // Раньше отказ просто игнорировался: человек подтверждал «безвозвратно»,
      // внешний ключ отказывал, и экран молчал — запрос по Art. 17 считался
      // выполненным, не будучи выполненным.
      if (!res.ok) {
        setError(tError(res.error));
        return;
      }
      if (res.mode === "anonymized") {
        setDone(t("employeeAnonymized"));
        return;
      }
      router.push("/employees");
    });
  }

  if (done) {
    return (
      <div className="space-y-2">
        <p className="text-sm text-muted-foreground">{done}</p>
        <Button type="button" variant="secondary" onClick={() => router.push("/employees")} className="min-h-9 px-3">
          {t("back")}
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap gap-2">
      {error && <p className="w-full text-sm text-danger">{error}</p>}
      {/* Редкие действия — мелкими вторичными кнопками в один ряд: карточка не
          должна заканчиваться тремя крупными кнопками. «Безвозвратно» — красным
          текстом, но без заливки; настоящий шлагбаум — диалог подтверждения. */}
      <Button type="button" variant="secondary" onClick={onExport} disabled={pending} className="min-h-9 px-3 text-xs">
        {t("exportData")}
      </Button>
      <Button type="button" variant="secondary" onClick={onDelete} disabled={pending} className="min-h-9 px-3 text-xs text-danger!">
        {t("deletePermanently")}
      </Button>
      {dialog}
    </div>
  );
}
