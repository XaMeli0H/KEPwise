"use client";

// Действие месяца с причиной — или без неё (спек 2026-10-11, § 3.3): «Счёта не будет»,
// «Принять расхождение», «Открыть снова» требуют слов, а обратные к ним («Отменить»,
// «Вернуть в аудит») — нет. Один компонент на все: кнопка → форма причины прямо на месте →
// действие → свежие данные страницы.
//
// Само действие приходит пропом — серверное действие с уже подставленными месяцем, половиной
// или машиной (`acceptHalf.bind(null, month, 1)`): так шаги остаются серверными компонентами,
// а клиентского кода на весь экран — одна форма.
//
// Отказы действий месяца приходят КОДОМ в ответе (`{ ok: false, error }`); исключением —
// только отказ гарда (нет права, сессия истекла). После любого отказа страница
// перечитывается: чаще всего он значит, что коллега успел раньше, и экран уже устарел.
import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { REASON_MAX } from "@/lib/fuel-audit/month-actions";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";

type Result = { ok: boolean; error?: string };

export function ReasonAction({
  label,
  action,
  withReason = true,
  hint,
  submitLabel,
  variant = "secondary",
  className = "px-3 text-xs",
}: {
  /** Подпись кнопки — уже на языке человека. */
  label: string;
  /** Серверное действие; причина — единственный аргумент, которого ему не хватает. */
  action: (reason: string) => Promise<Result>;
  /** Нужна ли причина. Без неё кнопка выполняет действие сразу. */
  withReason?: boolean;
  /** Строка над полем причины: что именно произойдёт. */
  hint?: string;
  /** Подпись кнопки отправки; по умолчанию — та же, что у самой кнопки. */
  submitLabel?: string;
  variant?: "primary" | "secondary" | "ghost" | "danger";
  className?: string;
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const uid = useId();
  const [pending, run] = useGuardedSubmit();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  const send = (value: string) =>
    run(async () => {
      setError(null);
      try {
        const r = await action(value);
        if (!r.ok) setError(tError(r.error));
        else {
          setOpen(false);
          setReason("");
        }
      } catch (e) {
        setError(tError(errorCode(e)));
      }
      router.refresh();
    });

  if (!withReason || !open) {
    return (
      <span className="inline-flex flex-col gap-1">
        <Button
          type="button"
          variant={variant}
          onClick={() => {
            setError(null);
            if (withReason) setOpen(true);
            else send("");
          }}
          loading={pending}
          disabled={pending}
          className={className}
        >
          {label}
        </Button>
        {error && (
          <span role="alert" className="text-xs text-danger">
            {error}
          </span>
        )}
      </span>
    );
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!reason.trim()) {
          setError(t("fuelReasonRequired"));
          return;
        }
        send(reason);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !pending) {
          e.preventDefault();
          setOpen(false);
        }
      }}
      className="w-full space-y-2 rounded-xl border border-border p-3"
    >
      {hint && <p className="text-xs leading-snug text-muted-foreground">{hint}</p>}
      <div>
        <Label htmlFor={`${uid}-reason`}>{t("reasonLabel")}</Label>
        <Input
          id={`${uid}-reason`}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          maxLength={REASON_MAX}
          autoFocus
          required
        />
      </div>
      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="button" variant="secondary" onClick={() => setOpen(false)} disabled={pending} className="shrink-0 px-3 text-xs">
          {t("cancel")}
        </Button>
        <Button type="submit" variant={variant === "danger" ? "danger" : "primary"} loading={pending} disabled={pending} className="flex-1 px-3 text-xs">
          {submitLabel ?? label}
        </Button>
      </div>
    </form>
  );
}
