// «Восстановить» удалённую закупку (280, решение владельца 28.10): удалённые лежат внизу
// «Закупок» свёрнутым блоком. Под капотом — новая строка-копия (журнал только дописывается);
// она сама покрывает списания, оставшиеся без закупки после удаления.
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { restorePurchase } from "@/lib/actions/workshop";
import { Spinner } from "@/components/ui/spinner";

export function RestorePurchaseButton({ movementId }: { movementId: string }) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [pending, start] = useGuardedSubmit();
  const [error, setError] = useState<string | null>(null);

  const run = () => {
    setError(null);
    start(async () => {
      try {
        const r = await restorePurchase(movementId);
        if (!r.ok) {
          setError(tError(r.error));
          return;
        }
        router.refresh();
      } catch (err) {
        setError(tError(errorCode(err)));
      }
    });
  };

  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        onClick={run}
        disabled={pending}
        aria-busy={pending || undefined}
        className="inline-flex min-h-9 items-center gap-2 rounded-full border border-border px-3 text-xs font-medium text-accent disabled:opacity-50"
      >
        {pending && <Spinner />}
        {t("wsRestore")}
      </button>
      {error && <p className="text-xs text-danger">{error}</p>}
    </div>
  );
}
