"use client";

// «Закрыть месяц» и «Собрать итог» с необязательным примечанием аудитора (спек 2026-11-11):
// кнопка раскрывает форму на месте, как ReasonAction. Пустое примечание допустимо — месяц
// закрывается так же, как раньше. Обрезку и очистку текста делает сервер (`cleanReason`),
// поле лишь не пускает больше REASON_MAX.
//
// Ответ разбирает чистая `closeResultNotice`: отказ — словами, «итог не собрался» — строкой под
// кнопкой, письмо руководителю человеку не показывается. После ответа страница перечитывается:
// отказ чаще всего значит, что коллега успел раньше. Исключение — «примечание не сохранено»
// (месяц уже закрыт коллегой): форма остаётся с введённым текстом и объяснением, а страница
// обновится, когда человек закроет форму, — иначе кнопка «Закрыть» исчезла бы вместе с текстом.
import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { closeMonth, collectMonthSummary } from "@/lib/actions/fuel-month";
import { REASON_MAX } from "@/lib/fuel-audit/month-actions";
import { closeResultNotice } from "@/lib/fuel-audit/month-summary-note";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/input";

export function SummaryNoteAction({
  mode,
  month,
  disabled = false,
  label,
  submitLabel,
}: {
  mode: "close" | "collect";
  month: string;
  /** «Закрыть»: месяц ещё нельзя закрывать (closable === false). */
  disabled?: boolean;
  /** Подпись кнопки, раскрывающей форму. */
  label: string;
  /** Подпись кнопки подтверждения. */
  submitLabel: string;
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const uid = useId();
  const [pending, run] = useGuardedSubmit();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const [dropped, setDropped] = useState(false);

  const send = () =>
    run(async () => {
      setError(null);
      setMissing(false);
      setDropped(false);
      try {
        const r = await (mode === "close" ? closeMonth(month, note) : collectMonthSummary(month, note));
        const notice = closeResultNotice(r);
        if (notice?.kind === "error") setError(tError(notice.code));
        else if (notice?.kind === "noteDropped") {
          setDropped(true);
          return;
        } else {
          if (notice?.kind === "missing") setMissing(true);
          setOpen(false);
          setNote("");
        }
      } catch (e) {
        setError(tError(errorCode(e)));
      }
      router.refresh();
    });

  // Закрыть форму; если коллега уже закрыл месяц, обновляем страницу только теперь.
  const closeForm = () => {
    setOpen(false);
    if (dropped) {
      setDropped(false);
      setNote("");
      router.refresh();
    }
  };

  const messages = (
    <>
      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
      {dropped && (
        <p role="status" className="text-xs leading-snug text-foreground">
          {t(mode === "close" ? "fuelSumNoteDropped" : "fuelSumNoteDroppedCollect")}
        </p>
      )}
      {missing && <p className="text-xs leading-snug text-muted-foreground">{t("fuelSumMissing")}</p>}
    </>
  );

  if (!open) {
    return (
      <div className="space-y-1">
        <Button
          type="button"
          variant={mode === "close" ? "primary" : "secondary"}
          onClick={() => {
            setError(null);
            setMissing(false);
            setDropped(false);
            setOpen(true);
          }}
          disabled={disabled}
          className={mode === "close" ? "w-full sm:w-auto" : "px-4 text-sm"}
        >
          {label}
        </Button>
        {messages}
      </div>
    );
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !pending) {
          e.preventDefault();
          closeForm();
        }
      }}
      className="w-full space-y-2 rounded-xl border border-border p-3"
    >
      <div>
        <Label htmlFor={`${uid}-note`}>{t("fuelSumNoteLabel")}</Label>
        <textarea
          id={`${uid}-note`}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={REASON_MAX}
          rows={3}
          autoFocus
          aria-describedby={`${uid}-hint`}
          className="w-full rounded-xl border border-border bg-background px-3 py-2 text-base"
        />
        <div className="flex items-start justify-between gap-2 text-xs text-muted-foreground">
          <p id={`${uid}-hint`} className="leading-snug">
            {t("fuelSumNoteHint")}
          </p>
          <span className="shrink-0 tabular-nums">{t("fuelSumNoteCount").replace("{n}", String(note.length)).replace("{max}", String(REASON_MAX))}</span>
        </div>
      </div>
      {messages}
      <div className="flex gap-2">
        <Button type="button" variant="secondary" onClick={closeForm} disabled={pending} className="shrink-0 px-3 text-xs">
          {t("cancel")}
        </Button>
        <Button type="submit" variant="primary" loading={pending} disabled={pending} className="flex-1 px-3 text-xs">
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
