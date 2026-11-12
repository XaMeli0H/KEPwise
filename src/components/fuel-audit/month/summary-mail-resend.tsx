"use client";

// «Письмо владельцам фирмы → Отправить ещё раз» под блоком «Итог месяца» (спек 2026-11-12): то же
// письмо с PDF, что уходит при закрытии, — без открытия и пересчёта месяца. Тихая строка с
// кнопкой; нажатие раскрывает на месте вопрос и пояснение («Отмена» / «Отправить»), как у прочих
// действий месяца. Адресов владельцев экран не показывает.
//
// Исход — одной строкой под рядом, из состояния компонента: страница НЕ перечитывается
// (`router.refresh()` не зовём — месяц не менялся, а строка иначе пропала бы). После «Письмо
// отправлено» кнопка неактивна до обновления страницы (защита от пяти одинаковых писем клиенту);
// после любого другого исхода её можно нажать снова. Отказ гарда (право отозвали, подписка,
// «Все локации») приходит исключением с кодом — показываем словами через `errorCode`.
import { useState } from "react";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { resendMonthSummaryMail } from "@/lib/actions/fuel-month";
import { resendNotice, type ResendNotice } from "@/lib/fuel-audit/month-summary-mail";
import { Button } from "@/components/ui/button";

export function SummaryMailResend({ month }: { month: string }) {
  const { t, tf, tError } = useI18n();
  const [pending, run] = useGuardedSubmit();
  const [asking, setAsking] = useState(false);
  const [sentAll, setSentAll] = useState(false);
  const [notice, setNotice] = useState<ResendNotice | null>(null);

  const send = () =>
    run(async () => {
      setNotice(null);
      try {
        const n = resendNotice(await resendMonthSummaryMail(month));
        setNotice(n);
        if (n.key === "fuelSumMailSentAll") setSentAll(true);
        setAsking(false);
      } catch (e) {
        setNotice({ kind: "error", key: errorCode(e) ?? "error", viaTError: true });
      }
    });

  const text = notice ? (notice.viaTError ? tError(notice.key) : notice.vars ? tf(notice.key, notice.vars) : t(notice.key)) : null;
  const line = text && (
    <p
      role={notice?.kind === "error" ? "alert" : "status"}
      className={`text-xs leading-snug ${notice?.kind === "error" ? "text-danger" : "text-muted-foreground"}`}
    >
      {text}
    </p>
  );

  if (!asking) {
    return (
      <div className="space-y-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm text-muted-foreground">{t("fuelSumMailRowLabel")}</span>
          <Button
            type="button"
            variant="secondary"
            className="px-3 text-xs"
            disabled={sentAll}
            onClick={() => {
              setNotice(null);
              setAsking(true);
            }}
          >
            {t("fuelSumMailResend")}
          </Button>
        </div>
        {line}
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
          setAsking(false);
        }
      }}
      className="w-full space-y-2 rounded-xl border border-border p-3"
    >
      <p className="text-sm font-medium">{t("fuelSumMailResendAsk")}</p>
      <p className="text-xs leading-snug text-muted-foreground">{t("fuelSumMailResendHint")}</p>
      {line}
      <div className="flex gap-2">
        <Button type="button" variant="secondary" onClick={() => setAsking(false)} disabled={pending} className="shrink-0 px-3 text-xs">
          {t("cancel")}
        </Button>
        <Button type="submit" variant="primary" loading={pending} disabled={pending} className="flex-1 px-3 text-xs">
          {t("send")}
        </Button>
      </div>
    </form>
  );
}
