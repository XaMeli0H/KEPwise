"use client";

// История занятости в карточке: стажировка → рабочий контракт, с приложенными
// договорами.
//
// Зачем именно лента, а не одна дата: «работает с» не отличает первый день
// практики от первого дня контракта, а отпуск считается ТОЛЬКО от контракта.
// Плюс сюда цепляются сами договоры — стажировочный на 14 дней и полноценный.

import { useState, useTransition } from "react";
import { useI18n } from "@/lib/i18n/context";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { formatDate } from "@/lib/i18n/datetime";
import { currentPeriod, type EmploymentPeriod } from "@/lib/personnel/employment-periods";
import {
  addEmploymentPeriod,
  convertToContract,
  endEmploymentPeriod,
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

const today = () => new Date().toISOString().slice(0, 10);

export function EmploymentHistory({
  employeeId,
  periods,
  documents,
  canEdit,
}: {
  employeeId: string;
  periods: PeriodView[];
  /** Уже загруженные документы сотрудника — договор прикладывается из них. */
  documents: DocumentOption[];
  canEdit: boolean;
}) {
  const { t, tError } = useI18n();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState<"internship" | "contract">("contract");
  const [startsOn, setStartsOn] = useState(today());

  const run = (fn: () => Promise<unknown>) => {
    setError(null);
    startTransition(async () => {
      try {
        await fn();
        setAdding(false);
      } catch (e) {
        setError(tError(e instanceof Error ? e.message : null));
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
              <span className="text-xs text-muted-foreground">
                {formatDate(p.starts_on)} —{" "}
                {p.ends_on ? formatDate(p.ends_on) : t("employmentOngoing")}
              </span>
            </div>

            {canEdit && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {!p.ends_on && (
                  <Button
                    variant="ghost"
                    disabled={pending}
                    onClick={() => run(() => endEmploymentPeriod({ id: p.id, ends_on: today() }))}
                    className="min-h-8 px-2 text-xs"
                  >
                    {t("employmentEnd")}
                  </Button>
                )}
                {!p.ends_on && p.kind === "internship" && (
                  <Button
                    disabled={pending}
                    onClick={() =>
                      run(() =>
                        convertToContract({
                          employee_id: employeeId,
                          internship_id: p.id,
                          contract_starts_on: today(),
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
    </section>
  );
}
