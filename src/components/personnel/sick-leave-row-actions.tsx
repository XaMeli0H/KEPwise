"use client";

// Правка дат и удаление больничного прямо в строке.
//
// До 11.09 у больничного не было ни удаления, ни правки — только «Закончить»,
// которое ставит конец сегодняшним числом. Промахнулся человеком или датой —
// запись оставалась навсегда, хотя рядом у отпусков кнопка ✕ есть, а база и
// удаление, и правку разрешает. Обратный путь есть у каждой записи.

import { useState, useTransition } from "react";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { deleteSickLeave, setSickLeaveDates } from "@/lib/actions/personnel";

export function SickLeaveRowActions({
  leave,
  employeeId,
}: {
  leave: { id: string; starts_on: string; ends_on: string | null };
  employeeId: string;
}) {
  const { t, tError } = useI18n();
  const { confirm, dialog } = useConfirm();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const run = (fn: () => Promise<unknown>) => {
    setError(null);
    startTransition(async () => {
      try {
        await fn();
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  };

  const dates = (starts_on: string, ends_on: string | null) =>
    run(() => setSickLeaveDates({ id: leave.id, employee_id: employeeId, starts_on, ends_on }));

  const input = "rounded-lg border border-border bg-background px-1.5 py-0.5 text-xs";

  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      <input
        type="date"
        defaultValue={leave.starts_on}
        disabled={pending}
        aria-label={t("sickFrom")}
        onChange={(e) => {
          if (e.target.value && e.target.value !== leave.starts_on) dates(e.target.value, leave.ends_on);
        }}
        className={input}
      />
      <span aria-hidden>—</span>
      <input
        type="date"
        defaultValue={leave.ends_on ?? ""}
        disabled={pending}
        aria-label={t("sickUntil")}
        onChange={(e) => {
          if ((e.target.value || null) !== leave.ends_on) dates(leave.starts_on, e.target.value || null);
        }}
        className={input}
      />
      <button
        type="button"
        disabled={pending}
        onClick={async () => {
          if (!(await confirm(t("sickDeleteConfirm")))) return;
          run(() => deleteSickLeave({ id: leave.id, employee_id: employeeId }));
        }}
        className="ml-auto text-danger hover:underline disabled:opacity-50"
      >
        ✕ {t("delete")}
      </button>
      {error && <p className="w-full text-danger">{error}</p>}
      {dialog}
    </div>
  );
}
