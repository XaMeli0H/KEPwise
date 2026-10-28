// «Удалить» закупку (279; до того — кнопка «Это ошибка», 252): журнал не правится, поэтому
// приход гасится сторно с причиной и остаётся в истории зачёркнутым. Если из закупки уже
// списывали в ремонт, разборы отвязываются и цена в ремонте становится «неизвестна» до верной
// закупки — об этом предупреждение ДО подтверждения. Форма открыта сразу: страница рисует
// её по `?delete=<id>`; «Отмена» — шаг назад к адресу без параметра.
"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { reverseReceipt } from "@/lib/actions/workshop";
import { Spinner } from "@/components/ui/spinner";

export function DeletePurchaseForm({
  movementId,
  quantityLabel,
  taken,
  closeHref,
}: {
  movementId: string;
  quantityLabel: string;
  /** Что уже списано из этой закупки: количество и ремонты; null — ничего. */
  taken: { quantity: string; repairs: { href: string; label: string }[] } | null;
  closeHref: string;
}) {
  const { t, tf, tError } = useI18n();
  const router = useRouter();
  const [pending, start] = useGuardedSubmit();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) {
      setError(t("wsErrReasonRequired"));
      return;
    }
    setError(null);
    start(async () => {
      try {
        const r = await reverseReceipt({ movementId, reason: reason.trim() });
        if (!r.ok) {
          setError(tError(r.error));
          return;
        }
        router.replace(closeHref);
        router.refresh();
      } catch (err) {
        setError(tError(errorCode(err)));
      }
    });
  };

  return (
    <form onSubmit={submit} noValidate className="mt-2 w-full space-y-2 rounded-xl border border-danger/40 bg-danger/5 p-3">
      <p className="text-xs text-muted-foreground">{tf("wsPurchaseDeleteExplain", { qty: quantityLabel })}</p>
      {taken && (
        <div role="alert" className="space-y-1 rounded-lg border border-warning/50 bg-warning/10 p-2 text-xs">
          <p>
            {tf("wsPurchaseDeleteTaken", {
              qty: taken.quantity,
              repairs: taken.repairs.length ? taken.repairs.map((r) => r.label).join(", ") : "—",
            })}
          </p>
          {taken.repairs.length > 0 && (
            <p>
              {taken.repairs.map((r, i) => (
                <span key={r.href}>
                  {i > 0 ? " · " : ""}
                  <Link href={r.href} prefetch={false} className="font-medium text-accent">
                    {r.label} ›
                  </Link>
                </span>
              ))}
            </p>
          )}
        </div>
      )}
      <label className="block space-y-1 text-xs text-muted-foreground">
        {t("wsMistakeReason")}
        <input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          maxLength={500}
          autoFocus
          className="min-h-11 w-full rounded-xl border border-border bg-background px-3 text-sm text-foreground"
        />
      </label>
      {error && <p className="text-sm text-danger">{error}</p>}
      <div className="flex gap-2">
        <Link
          href={closeHref}
          prefetch={false}
          scroll={false}
          className="inline-flex min-h-11 flex-1 items-center justify-center rounded-xl border border-border bg-background px-3 text-sm"
        >
          {t("cancel")}
        </Link>
        <button
          type="submit"
          disabled={pending}
          aria-busy={pending || undefined}
          className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-danger px-3 text-sm font-semibold text-white disabled:opacity-50"
        >
          {pending && <Spinner />}
          {t("delete")}
        </button>
      </div>
    </form>
  );
}
