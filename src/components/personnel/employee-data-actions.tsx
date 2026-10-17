"use client";

import { useState, useTransition } from "react";
import { useLeave } from "@/components/layout/use-leave";
import { exportEmployeeData, deleteEmployeeData, employeeErasurePreview } from "@/lib/actions/employee-data";
import { useI18n } from "@/lib/i18n/context";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { downloadBlob } from "@/lib/download/client";
import { notIncludedLine, notIncludedReasonOf } from "@/lib/personnel/export-not-included";

/**
 * Права субъекта данных (DSGVO Art. 15–17): выгрузка всех данных сотрудника в JSON
 * и безвозвратное удаление. Какие кнопки видны — решает карточка по тем же
 * правилам, что и действия: выгрузка — админ или редактор кадров/автопарка
 * (админу и под read-only подпиской), удаление — только админ с правом записи.
 */
export function EmployeeDataActions({
  employeeId,
  canExport = true,
  canErase = false,
  wide = false,
}: {
  employeeId: string;
  canExport?: boolean;
  canErase?: boolean;
  /** Крупная кнопка на всю ячейку — в паре с «Уволить сотрудника». */
  wide?: boolean;
}) {
  const { t, tf, tError } = useI18n();
  const leave = useLeave();
  const [error, setError] = useState<string | null>(null);
  // Чего нет в только что выгруженном файле и почему (нет права — какого; аккаунт провайдера):
  // без этой строки неполная выгрузка ушла бы человеку как полная — в сам JSON сразу никто не заглядывает.
  const [missing, setMissing] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const { confirm, dialog } = useConfirm();

  function onExport() {
    startTransition(async () => {
      setError(null);
      setMissing(null);
      const res = await exportEmployeeData(employeeId);
      // Отказ раньше глотался молча: кнопка «ничего не делала» (LM7).
      if (!res.ok || !res.data) {
        setError(tError(res.error));
        return;
      }
      const blob = new Blob([JSON.stringify(res.data, null, 2)], { type: "application/json" });
      // Общий путь скачивания: на iPhone с экрана «Домой» — меню «Поделиться» (02.10).
      await downloadBlob(blob, `employee-${employeeId}.json`);
      const file = res.data as { notIncluded?: unknown; notIncludedReason?: unknown };
      setMissing(notIncludedLine(file.notIncluded, notIncludedReasonOf(res.notIncludedReason ?? file.notIncludedReason), t, tf));
    });
  }

  async function onDelete() {
    setError(null);
    // Что станет со входом человека в фирму — ДО подтверждения (стыки 28.09, п. 3):
    // стирание отвязывает аккаунт, и открытый вход без карточки иначе никто бы не увидел.
    const preview = await employeeErasurePreview(employeeId);
    if (!preview.ok) {
      setError(tError(preview.error));
      return;
    }
    if (preview.access === "blocked") {
      setError(t("errEraseCloseAccessFirst"));
      return;
    }
    const note =
      preview.access === "stays"
        ? ` ${t("eraseAccountStaysWarning")}`
        : preview.access === "close"
          ? ` ${t("eraseAccountWillClose")}`
          : "";
    if (!(await confirm(`${t("deletePermanentlyConfirm")}${note}`))) return;
    startTransition(async () => {
      const res = await deleteEmployeeData(employeeId);
      // Раньше отказ просто игнорировался: человек подтверждал «безвозвратно»,
      // внешний ключ отказывал, и экран молчал — запрос по Art. 17 считался
      // выполненным, не будучи выполненным.
      if (!res.ok) {
        setError(tError(res.error));
        return;
      }
      // Вход остался открытым (действующий сотрудник) — говорим об этом и после,
      // а не уводим молча в список.
      if (res.accountLeftOpen) {
        setDone(t("eraseDoneAccountOpen"));
        return;
      }
      if (res.mode === "anonymized") {
        setDone(t("employeeAnonymized"));
        return;
      }
      // Карточки больше нет — шаг назад к списку, а не push (17.10).
      leave.back("/employees", { refresh: true });
    });
  }

  if (done) {
    return (
      <div className="space-y-2">
        <p className="text-sm text-muted-foreground">{done}</p>
        <Button type="button" variant="secondary" onClick={() => leave.back("/employees", { refresh: true })} className="min-h-9 px-3">
          {t("back")}
        </Button>
      </div>
    );
  }

  if (wide) {
    return (
      <div className="space-y-2">
        {canExport && (
          <Button type="button" variant="secondary" onClick={onExport} disabled={pending} className="min-h-12 w-full">
            {t("exportData")}
          </Button>
        )}
        {missing && <p className="text-xs text-muted-foreground">{missing}</p>}
        {error && <p className="text-sm text-danger">{error}</p>}
      </div>
    );
  }

  return (
    <div className="flex flex-wrap gap-2">
      {error && <p className="w-full text-sm text-danger">{error}</p>}
      {/* Редкие действия — мелкими вторичными кнопками в один ряд: карточка не
          должна заканчиваться тремя крупными кнопками. «Безвозвратно» — красным
          текстом, но без заливки; настоящий шлагбаум — диалог подтверждения. */}
      {canExport && (
        <Button type="button" variant="secondary" onClick={onExport} disabled={pending} className="min-h-9 px-3 text-xs">
          {t("exportData")}
        </Button>
      )}
      {canErase && (
        <Button type="button" variant="secondary" onClick={onDelete} disabled={pending} className="min-h-9 px-3 text-xs text-danger!">
          {t("deletePermanently")}
        </Button>
      )}
      {missing && <p className="w-full text-xs text-muted-foreground">{missing}</p>}
      {dialog}
    </div>
  );
}
