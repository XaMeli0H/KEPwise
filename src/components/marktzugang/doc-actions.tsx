"use client";

// Действия с записью реестра: снять подтверждение (запись выходит из сроков и
// снова ждёт проверки) и удалить — админ компании любую, остальные только свою
// («отозвать своё», прогулка B3; то же правило у политики 209).
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { deleteMaDocument, unconfirmMaDocument } from "@/lib/actions/marktzugang";

export function MaDocActions({
  id,
  canUnconfirm,
  canDelete,
  own,
}: {
  id: string;
  canUnconfirm: boolean;
  canDelete: boolean;
  own: boolean;
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const { confirm, dialog } = useConfirm();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function run(fn: () => Promise<void>, after?: string) {
    setError(null);
    start(async () => {
      try {
        await fn();
        if (after) router.push(after);
        router.refresh();
      } catch (e) {
        setError(tError(errorCode(e) ?? "error"));
      }
    });
  }

  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
      {canUnconfirm && (
        <button
          type="button"
          disabled={pending}
          className="text-muted-foreground hover:underline disabled:opacity-50"
          onClick={async () => {
            if (!(await confirm(t("maUnconfirmConfirm"), t("maUnconfirmAction")))) return;
            run(() => unconfirmMaDocument({ id }));
          }}
        >
          {t("maUnconfirmAction")}
        </button>
      )}
      {canDelete && (
        <button
          type="button"
          disabled={pending}
          className="text-muted-foreground hover:text-danger disabled:opacity-50"
          onClick={async () => {
            const label = own ? t("maWithdrawAction") : t("maDocDelete");
            if (!(await confirm(t("maDeleteConfirm"), label))) return;
            run(() => deleteMaDocument({ id }), "/marktzugang/documents");
          }}
        >
          ✕ {own ? t("maWithdrawAction") : t("maDocDelete")}
        </button>
      )}
      {error && <p className="w-full text-danger">{error}</p>}
      {dialog}
    </div>
  );
}
