"use client";

// Момент ДТП в шапке карточки — с правкой, пока по ДТП ничего не ушло наружу
// (M3, 27.09). Раньше момент ставился один раз на обочине и не правился: ошибка
// в часе или годе оставалась навсегда. После первой подписи или собранного
// бланка дата — часть документа, и кнопки нет; сервер откажет тем же правилом.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { localToday } from "@/lib/i18n/local-date";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { setAccidentOccurredAt } from "@/lib/actions/accidents";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

function localNowMinute(now: Date = new Date()): string {
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  return `${localToday(now)}T${hh}:${mm}`;
}

export function AccidentMoment({
  accidentId,
  label,
  value,
  canEdit,
  lockedHint,
}: {
  accidentId: string;
  /** Уже отформатированный момент в поясе фирмы. */
  label: string;
  /** Тот же момент в виде поля `datetime-local` (пояс фирмы). */
  value: string;
  canEdit: boolean;
  /** Почему правки нет (подписи/бланк); null — не объяснять. */
  lockedHint: string | null;
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState<string | null>(null);
  const [pending, run] = useGuardedSubmit();

  if (!open) {
    return (
      <div className="text-xs text-muted-foreground">
        <span>{label}</span>
        {canEdit && (
          <button
            type="button"
            onClick={() => {
              setDraft(value);
              setError(null);
              setOpen(true);
            }}
            className="ml-2 min-h-8 font-medium text-accent underline"
          >
            {t("accMomentEdit")}
          </button>
        )}
        {!canEdit && lockedHint && <p className="mt-0.5 text-[11px]">{lockedHint}</p>}
      </div>
    );
  }

  return (
    <form
      className="mt-1 space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        run(async () => {
          try {
            await setAccidentOccurredAt(accidentId, draft);
            setOpen(false);
            router.refresh();
          } catch (err) {
            setError(tError(errorCode(err)));
          }
        });
      }}
    >
      <Input
        type="datetime-local"
        value={draft}
        max={localNowMinute()}
        onChange={(e) => setDraft(e.target.value)}
        aria-label={t("accMomentEdit")}
        required
      />
      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="button" variant="secondary" onClick={() => setOpen(false)} disabled={pending}>
          {t("cancel")}
        </Button>
        <Button type="submit" loading={pending} disabled={pending || !draft} className="flex-1">
          {t("save")}
        </Button>
      </div>
    </form>
  );
}
