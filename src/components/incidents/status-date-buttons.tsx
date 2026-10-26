"use client";

// Даты исхода штрафа: передан в орган, оплачен, обжалован.
//
// Каждая дата ставится и снимается отдельно и НЕ образует цепочки: обжаловали,
// проиграли, заплатили — законный путь, и запрещать «оплачен вместе с
// обжалован» значило бы заставить человека врать записи (спек § 4.1).
//
// Отказ объясняем словами: дата в будущем и дата раньше момента нарушения — две
// самые частые опечатки (год в постановлении читается с бумаги), и общее
// «Ошибка» тут не помогает вовсе.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { setFineStatusDate } from "@/lib/actions/fines";
import { FINE_STATUS_FIELDS } from "@/lib/incidents/fine-status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { localToday } from "@/lib/i18n/local-date";
import { formatDate } from "@/lib/i18n/datetime";
import type { FineStatusDateField } from "@/types/database";

export function StatusDateButtons({
  fineId,
  values,
  canEdit,
  amountMissing,
  estimated = [],
}: {
  fineId: string;
  values: Record<FineStatusDateField, string | null>;
  canEdit: boolean;
  /** Суммы нет: «оплачен» без неё не ставится (action откажет `amount_required_to_pay`). */
  amountMissing: boolean;
  /** Даты исходов, поставленные датой импорта, а не письма. */
  estimated?: FineStatusDateField[];
}) {
  const { t, tError, locale } = useI18n();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const save = (field: FineStatusDateField, value: string | null) => {
    setError(null);
    startTransition(async () => {
      try {
        await setFineStatusDate(fineId, field, value);
        router.refresh();
      } catch (e) {
        setError(errorCode(e) ?? "error");
      }
    });
  };

  return (
    <div className="space-y-2">
      {FINE_STATUS_FIELDS.map(({ field, labelKey }) => {
        const value = values[field] ?? "";
        const payBlocked = field === "paid_on" && amountMissing;
        return (
          <div key={field} className="flex flex-wrap items-center gap-2">
            <span className="min-w-40 flex-1 text-sm">
              {t(labelKey)}
              {value && estimated.includes(field) && (
                <span className="text-xs text-muted-foreground"> · {t("fineDateEstimated")}</span>
              )}
            </span>
            {canEdit ? (
              <>
                <Input
                  type="date"
                  aria-label={t(labelKey)}
                  value={value}
                  disabled={pending || (payBlocked && !value)}
                  className="w-40"
                  onChange={(e) => save(field, e.target.value || null)}
                />
                {value ? (
                  <Button type="button" variant="secondary" disabled={pending} onClick={() => save(field, null)}>
                    {t("fineClearDate")}
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={pending || payBlocked}
                    onClick={() => save(field, localToday())}
                  >
                    {t("today")}
                  </Button>
                )}
              </>
            ) : (
              // На просмотре дата человеческим форматом: сырой ISO рядом с
              // «22.09.2026» из шапки читался бы как другая дата.
              <span className="text-sm text-muted-foreground">
                {value ? formatDate(value, null, locale) : "—"}
              </span>
            )}
            {canEdit && payBlocked && !value && (
              <p className="basis-full text-xs text-warning">{t("fineAmountRequiredToPay")}</p>
            )}
          </div>
        );
      })}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {tError(error)}
        </p>
      )}
    </div>
  );
}
