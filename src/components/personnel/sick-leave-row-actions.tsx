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
import { useSettledRefresh } from "@/components/ui/use-settled-refresh";
import { deleteSickLeave, endSickLeave, setSickLeaveDates } from "@/lib/actions/personnel";
import { DateField } from "@/components/ui/date-field";

/**
 * «Закрыть» больничный сегодняшним днём. До 27.09 была серверной формой прямо
 * в списке, и карточка после неё часто не обновлялась без перезагрузки (см.
 * use-settled-refresh.ts); теперь — как остальные действия строки. «Сегодня»
 * сервер берёт в поясе фирмы в момент нажатия, а не при отрисовке: вкладка
 * могла висеть открытой через полночь.
 */
export function SickLeaveEndButton({ leaveId, employeeId }: { leaveId: string; employeeId: string }) {
  const { t, tError } = useI18n();
  const { refresh } = useSettledRefresh();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="text-right">
      <button
        type="button"
        disabled={pending}
        onClick={() => {
          setError(null);
          startTransition(async () => {
            try {
              await endSickLeave({ id: leaveId, employee_id: employeeId });
              refresh();
            } catch (e) {
              setError(tError(errorCode(e)));
            }
          });
        }}
        className="text-xs text-blue-600 hover:underline disabled:opacity-50"
      >
        {t("endSickLeave")}
      </button>
      {error && <span className="block text-xs text-danger">{error}</span>}
    </span>
  );
}

/**
 * Даты больничного и удаление в строке. До 27.09 каждая смена даты уходила на
 * сервер прямо по onChange: на телефоне выбор дня в барабане шлёт change на
 * каждом шаге, а после отказа поле показывало неверную дату, которой в базе нет
 * (ночной аудит 27.09, M3). Теперь сохраняем, когда фокус ушёл с пары дат или
 * по кнопке «Сохранить»; при отказе поля возвращаются к сохранённым датам.
 * Карточка задаёт компоненту `key` по датам — после сохранения он
 * пересоздаётся с новыми значениями.
 */
export function SickLeaveRowActions({
  leave,
  employeeId,
}: {
  leave: { id: string; starts_on: string; ends_on: string | null };
  employeeId: string;
}) {
  const { t, tError } = useI18n();
  const { confirm, dialog } = useConfirm();
  const { refresh } = useSettledRefresh();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [start, setStart] = useState(leave.starts_on);
  const [end, setEnd] = useState(leave.ends_on ?? "");
  const dirty = start !== leave.starts_on || (end || null) !== leave.ends_on;

  const reset = () => {
    setStart(leave.starts_on);
    setEnd(leave.ends_on ?? "");
  };

  const run = (fn: () => Promise<unknown>, onError?: () => void) => {
    setError(null);
    startTransition(async () => {
      try {
        await fn();
        refresh();
      } catch (e) {
        onError?.();
        setError(tError(errorCode(e)));
      }
    });
  };

  const save = () => {
    if (!dirty || pending) return;
    // Пустое начало — не дата: возвращаем сохранённое, запрос не шлём.
    if (!start) return reset();
    run(
      () => setSickLeaveDates({ id: leave.id, employee_id: employeeId, starts_on: start, ends_on: end || null }),
      reset,
    );
  };

  const input = "rounded-lg border border-border bg-background px-1.5 py-0.5 text-xs";

  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      <span
        className="flex flex-wrap items-center gap-2"
        onBlur={(e) => {
          // Фокус ушёл с «с» на «по» — ещё правят, сохраняем, когда уйдёт с пары.
          if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
          save();
        }}
      >
        <DateField
          value={start}
          disabled={pending}
          aria-label={t("sickFrom")}
          onChange={(e) => setStart(e.target.value)}
          className={input}
        />
        <span aria-hidden>—</span>
        <DateField
          value={end}
          min={start || undefined}
          disabled={pending}
          aria-label={t("sickUntil")}
          onChange={(e) => setEnd(e.target.value)}
          className={input}
        />
        {dirty && (
          <button
            type="button"
            disabled={pending}
            onMouseDown={(e) => e.preventDefault()}
            onClick={save}
            className="text-blue-600 hover:underline disabled:opacity-50"
          >
            {t("save")}
          </button>
        )}
      </span>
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
