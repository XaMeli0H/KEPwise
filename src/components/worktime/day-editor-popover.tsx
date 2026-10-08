"use client";

// Редактор дня из клетки таблицы месяца (§ 8 спека: «клик по клетке — редактор дня»).
// Та же строка ввода, что на странице сотрудника (DayRowEditor), во всплывающем окне;
// запись — saveDays с причиной у выгруженного месяца, затем таблица перечитывается.
import Link from "next/link";
import { saveDays } from "@/lib/actions/worktime";
import { useI18n } from "@/lib/i18n/context";
import { useSettledRefresh } from "@/components/ui/use-settled-refresh";
import { employeeHref } from "@/lib/worktime/board";
import { previousEntry } from "@/lib/worktime/day-input";
import type { EmployeeRowView } from "@/lib/worktime/view";
import { DayRowEditor } from "./day-row-editor";
import { WtModal } from "./modal";
import { useWorktimeWrite } from "./use-worktime-write";

export function DayEditorPopover({
  row,
  date,
  month,
  label,
  off,
  holiday,
  needsReason,
  canEditAbsences = false,
  onClose,
}: {
  row: EmployeeRowView;
  date: string;
  month: string;
  /** «Пн 02.02.» */
  label: string;
  off: boolean;
  holiday?: string;
  /** Месяц выгружен — правка с причиной. */
  needsReason: boolean;
  /** Может править отпуска и больничные — подсказка у дня «aus KEPwise». */
  canEditAbsences?: boolean;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const { refresh } = useSettledRefresh();
  const { run, dialog } = useWorktimeWrite(needsReason);

  return (
    <WtModal title={`${row.name} · ${label}`} onClose={onClose} wide>
      {dialog}
      <DayRowEditor
        layout="single"
        date={date}
        entry={row.days[date]}
        label={label}
        off={off}
        holiday={holiday}
        kepwiseAbsence={row.kepwiseAbsences[date]}
        canEditAbsences={canEditAbsences}
        findings={row.findings.filter((f) => f.date === date)}
        prev={previousEntry(row.days, date)}
        onSave={async (day) => {
          const res = await run((reason) => saveDays(row.employeeId, month, [day], reason));
          if (res.ok) refresh();
          return res;
        }}
        onDone={onClose}
      />
      <Link
        href={employeeHref(row.employeeId, month, date)}
        prefetch={false}
        className="mt-3 inline-block text-xs font-medium underline underline-offset-2"
      >
        {t("wtOpenEmployeeMonth")}
      </Link>
    </WtModal>
  );
}
