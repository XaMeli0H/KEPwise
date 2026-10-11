// «Это ошибка» у проверки UVV (255): журнал не правится, поэтому ошибочная проверка
// отменяется строкой-отменой — с причиной. Остаётся в журнале зачёркнутой, срок считается без неё.
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { voidEquipmentCheck } from "@/lib/actions/workshop";
import { Spinner } from "@/components/ui/spinner";

export function VoidCheckButton({ checkId }: { checkId: string }) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [pending, start] = useGuardedSubmit();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="min-h-9 shrink-0 rounded-full border border-border px-3 text-xs font-medium text-danger"
      >
        {t("wsMarkMistake")}
      </button>
    );
  }

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) {
      setError(t("wsErrCheckVoidReason"));
      return;
    }
    setError(null);
    start(async () => {
      try {
        const r = await voidEquipmentCheck({ checkId, reason: reason.trim() });
        if (!r.ok) {
          setError(tError(r.error));
          return;
        }
        setOpen(false);
        router.refresh();
      } catch (err) {
        setError(tError(errorCode(err)));
      }
    });
  };

  return (
    <form onSubmit={submit} noValidate className="mt-2 w-full space-y-2 rounded-xl border border-danger/40 bg-danger/5 p-3">
      <p className="text-xs text-muted-foreground">{t("wsCheckVoidExplain")}</p>
      <label className="block space-y-1 text-xs text-muted-foreground">
        {t("wsMistakeReason")}
        <input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          maxLength={200}
          autoFocus
          className="min-h-11 w-full rounded-xl border border-border bg-background px-3 text-sm text-foreground"
        />
      </label>
      {error && <p className="text-sm text-danger">{error}</p>}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setOpen(false)}
          disabled={pending}
          className="min-h-11 flex-1 rounded-xl border border-border bg-background px-3 text-sm disabled:opacity-50"
        >
          {t("cancel")}
        </button>
        <button
          type="submit"
          disabled={pending}
          aria-busy={pending || undefined}
          className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-danger px-3 text-sm font-semibold text-white disabled:opacity-50"
        >
          {pending && <Spinner />}
          {t("wsCheckVoidConfirm")}
        </button>
      </div>
    </form>
  );
}
