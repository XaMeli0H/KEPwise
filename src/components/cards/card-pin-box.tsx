// PIN карты: по умолчанию скрыт, показывается по нажатию — и этот факт сразу
// уходит в журнал просмотров (см. revealCardPin). Здесь же — задать/убрать PIN.
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import { saveCardPin, showCardPin } from "@/lib/actions/cards";
import { Spinner } from "@/components/ui/spinner";

export function CardPinBox({
  cardId,
  hasPin,
  canEdit,
}: {
  cardId: string;
  hasPin: boolean;
  canEdit: boolean;
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [pending, start] = useGuardedSubmit();
  const [pin, setPin] = useState<string | null>(null);
  const [newPin, setNewPin] = useState("");
  const [error, setError] = useState<string | null>(null);

  const field = "min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm";

  const reveal = () =>
    start(async () => {
      setError(null);
      const r = await showCardPin(cardId).catch((e: unknown) => ({ ok: false as const, error: errorCode(e), pin: null }));
      if (!r.ok || !r.pin) {
        setError(tError(r.error));
        return;
      }
      setPin(r.pin);
      router.refresh(); // журнал просмотров пополнился
    });

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    start(async () => {
      const r = await saveCardPin(cardId, newPin);
      if (!r.ok) {
        setError(tError(r.error));
        return;
      }
      setNewPin("");
      setPin(null);
      router.refresh();
    });
  };

  return (
    <div className="space-y-2">
      {hasPin ? (
        pin ? (
          <div className="flex items-center justify-between gap-3">
            <span className="font-mono text-2xl font-bold tracking-widest tabular-nums">{pin}</span>
            <button
              type="button"
              onClick={() => setPin(null)}
              className="text-sm font-medium text-accent"
            >
              {t("fcPinHide")}
            </button>
          </div>
        ) : canEdit ? (
          <button
            type="button"
            onClick={reveal}
            disabled={pending}
            className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-border px-3 text-sm font-medium disabled:opacity-50"
          >
            {pending && <Spinner />}
            {t("fcPinShow")}
          </button>
        ) : (
          // Показ PIN — это выдача карты (журнал просмотров): роль «просмотр» его не видит.
          <p className="text-sm text-muted-foreground">{t("fcPinNotSet")}</p>
        )
      ) : (
        <p className="text-sm text-muted-foreground">{t("fcPinNotSet")}</p>
      )}

      <p className="text-xs text-muted-foreground">{t("fcPinHint")}</p>

      {canEdit && (
        <form onSubmit={save} className="flex gap-2">
          <input
            value={newPin}
            onChange={(e) => setNewPin(e.target.value)}
            inputMode="numeric"
            placeholder="••••"
            className={field}
          />
          <button
            type="submit"
            disabled={pending}
            className="shrink-0 rounded-xl bg-accent px-4 text-sm font-medium text-accent-foreground disabled:opacity-50"
          >
            {t("fcPinSet")}
          </button>
        </form>
      )}
      {error && <p className="text-sm text-danger">{error}</p>}
    </div>
  );
}
