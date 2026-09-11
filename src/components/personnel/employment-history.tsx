"use client";

// История занятости в карточке: стажировка → рабочий контракт, с приложенными
// договорами.
//
// Зачем именно лента, а не одна дата: «работает с» не отличает первый день
// практики от первого дня контракта, а отпуск считается ТОЛЬКО от контракта.
// Плюс сюда цепляются сами договоры — стажировочный на 14 дней и полноценный.

import { useState, useTransition } from "react";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { formatDate, todayIn } from "@/lib/i18n/datetime";
import { currentPeriod, type EmploymentPeriod } from "@/lib/personnel/employment-periods";
import {
  addEmploymentPeriod,
  convertToContract,
  deleteEmploymentPeriod,
  endEmploymentPeriod,
  setEmploymentPeriodDates,
  setPeriodDocument,
} from "@/lib/actions/employment";

export interface PeriodView extends EmploymentPeriod {
  note: string;
  documentId: string | null;
}

export interface DocumentOption {
  id: string;
  title: string;
}

/**
 * Сегодня — в часовом поясе ФИРМЫ, а не в UTC.
 *
 * `new Date().toISOString()` даёт UTC, и с полуночи до двух часов ночи по
 * Берлину это ВЧЕРАШНЕЕ число. Человек заводит период ночью и видит вчерашнюю
 * дату; хуже того, перевод на контракт в этот час получал дату раньше начала
 * стажировки и отвечал отказом на совершенно правильное действие.
 */
const today = (tz: string | null) => todayIn(tz);

export function EmploymentHistory({
  employeeId,
  periods,
  documents,
  canEdit,
  timezone,
}: {
  employeeId: string;
  periods: PeriodView[];
  /** Уже загруженные документы сотрудника — договор прикладывается из них. */
  documents: DocumentOption[];
  canEdit: boolean;
  /** Часовой пояс фирмы — из него берётся «сегодня» для дат по умолчанию. */
  timezone: string | null;
}) {
  const { t, tError } = useI18n();
  const { confirm, dialog } = useConfirm();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState<"internship" | "contract">("contract");
  const [startsOn, setStartsOn] = useState(() => today(timezone));

  const run = (fn: () => Promise<unknown>) => {
    setError(null);
    startTransition(async () => {
      try {
        await fn();
        setAdding(false);
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  };

  const open = currentPeriod(periods);
  // Стажировка закончилась, а решения нет — отдельное состояние, а не «работает».
  // Тихо тянуть его нельзя: человек ходит на работу без оформления.
  const undecided = !open && periods.length > 0;

  const sorted = [...periods].sort((a, b) => b.starts_on.localeCompare(a.starts_on));

  return (
    <section className="rounded-2xl bg-card p-4 shadow-sm">
      <div className="mb-3 flex items-center justify-between gap-2">
        <p className="text-sm font-semibold">{t("employmentHistory")}</p>
        {canEdit && !adding && (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="text-xs text-muted-foreground underline"
          >
            {t("employmentAddPeriod")}
          </button>
        )}
      </div>

      {error && <p className="mb-2 text-sm text-danger">{error}</p>}
      {undecided && <p className="mb-2 text-sm text-warning">{t("employmentUndecided")}</p>}

      {sorted.length === 0 && !adding && (
        <p className="text-sm text-muted-foreground">{t("employmentNoPeriods")}</p>
      )}

      <ul className="space-y-2">
        {sorted.map((p) => (
          <li key={p.id} className="rounded-xl bg-background p-3">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <span className="text-sm font-medium">
                {t(p.kind === "internship" ? "employmentInternship" : "employmentContract")}
              </span>
              {canEdit ? (
                // Даты правятся на месте. Удалять периоды нельзя — история
                // только на добавление, — поэтому без правки опечатка в дате
                // осталась бы навсегда, а «Закончить» на ещё не начавшемся
                // периоде упирался бы в отказ.
                <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <input
                    type="date"
                    defaultValue={p.starts_on}
                    disabled={pending}
                    onChange={(e) => {
                      if (e.target.value && e.target.value !== p.starts_on) {
                        run(() =>
                          setEmploymentPeriodDates({
                            id: p.id,
                            starts_on: e.target.value,
                            ends_on: p.ends_on,
                          }),
                        );
                      }
                    }}
                    className="rounded-lg border border-border bg-background px-1.5 py-0.5 text-xs"
                  />
                  <span aria-hidden>—</span>
                  <input
                    type="date"
                    defaultValue={p.ends_on ?? ""}
                    disabled={pending}
                    aria-label={t("employmentEnds")}
                    onChange={(e) => {
                      if ((e.target.value || null) !== p.ends_on) {
                        run(() =>
                          setEmploymentPeriodDates({
                            id: p.id,
                            starts_on: p.starts_on,
                            ends_on: e.target.value || null,
                          }),
                        );
                      }
                    }}
                    className="rounded-lg border border-border bg-background px-1.5 py-0.5 text-xs"
                  />
                </span>
              ) : (
                <span className="text-xs text-muted-foreground">
                  {formatDate(p.starts_on)} —{" "}
                  {p.ends_on ? formatDate(p.ends_on) : t("employmentOngoing")}
                </span>
              )}
            </div>

            {canEdit && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {!p.ends_on && (
                  <Button
                    variant="ghost"
                    disabled={pending}
                    onClick={() => run(() => endEmploymentPeriod({ id: p.id, ends_on: today(timezone) }))}
                    className="min-h-8 px-2 text-xs"
                  >
                    {t("employmentEnd")}
                  </Button>
                )}
                <Button
                  variant="ghost"
                  disabled={pending}
                  onClick={async () => {
                    if (!(await confirm(t("employmentDeleteConfirm")))) return;
                    run(() => deleteEmploymentPeriod({ id: p.id }));
                  }}
                  className="min-h-8 px-2 text-xs text-danger"
                >
                  {t("employmentDeletePeriod")}
                </Button>
                {!p.ends_on && p.kind === "internship" && (
                  <Button
                    disabled={pending}
                    onClick={() =>
                      run(() =>
                        convertToContract({
                          employee_id: employeeId,
                          internship_id: p.id,
                          contract_starts_on: today(timezone),
                        }),
                      )
                    }
                    className="min-h-8 px-2 text-xs"
                  >
                    {t("employmentToContract")}
                  </Button>
                )}
                {/* Договор берём из уже загруженных документов сотрудника: свой
                    механизм загрузки здесь был бы вторым, и файлы разошлись бы
                    по двум местам. */}
                {/* Пустой список выглядел поломкой: человек открывал «Договор…»
                    и не находил ни одной строки. Документов у сотрудника просто
                    нет — так и говорим, и сразу даём, куда их загрузить. */}
                {documents.length === 0 ? (
                  <a
                    href={`/employees/${employeeId}?add=doc`}
                    className="ml-auto text-xs text-muted-foreground underline"
                  >
                    {t("employmentNoDocuments")}
                  </a>
                ) : (
                  <Select
                    value={p.documentId ?? ""}
                    disabled={pending}
                    onChange={(e) =>
                      run(() => setPeriodDocument({ id: p.id, document_id: e.target.value || null }))
                    }
                    className="ml-auto max-w-[55%] text-xs"
                  >
                    <option value="">{t("employmentDocument")}…</option>
                    {documents.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.title}
                      </option>
                    ))}
                  </Select>
                )}
              </div>
            )}

            {p.note && <p className="mt-1 text-xs text-muted-foreground">{p.note}</p>}
          </li>
        ))}
      </ul>

      {adding && (
        <div className="mt-3 flex flex-wrap items-end gap-2 rounded-xl bg-background p-3">
          <label className="text-sm">
            <span className="mb-1 block text-xs text-muted-foreground">{t("employmentKind")}</span>
            <Select
              value={kind}
              disabled={pending}
              onChange={(e) => setKind(e.target.value as "internship" | "contract")}
            >
              <option value="internship">{t("employmentInternship")}</option>
              <option value="contract">{t("employmentContract")}</option>
            </Select>
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-xs text-muted-foreground">{t("employmentStarts")}</span>
            <Input
              type="date"
              value={startsOn}
              disabled={pending}
              onChange={(e) => setStartsOn(e.target.value)}
            />
          </label>
          <Button
            disabled={pending || !startsOn}
            onClick={() =>
              run(() =>
                addEmploymentPeriod({ employee_id: employeeId, kind, starts_on: startsOn }),
              )
            }
            className="min-h-11"
          >
            {t("employmentAddPeriod")}
          </Button>
          <button
            type="button"
            onClick={() => setAdding(false)}
            className="min-h-11 px-2 text-sm text-muted-foreground"
          >
            {t("cancel")}
          </button>
        </div>
      )}

      {dialog}
    </section>
  );
}
