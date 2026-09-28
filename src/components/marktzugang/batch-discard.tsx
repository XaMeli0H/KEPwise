"use client";

// Убрать загруженный файл, из которого не разметили ни одного документа.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { discardMaBatch } from "@/lib/actions/marktzugang";

export function MaBatchDiscard({ id }: { id: string }) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const { confirm, dialog } = useConfirm();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <>
      <button
        type="button"
        disabled={pending}
        className="text-muted-foreground hover:text-danger disabled:opacity-50"
        onClick={async () => {
          if (!(await confirm(t("maDiscardFileConfirm"), t("maDiscardFile")))) return;
          start(async () => {
            try {
              await discardMaBatch({ id });
              router.refresh();
            } catch (e) {
              setError(tError(errorCode(e) ?? "error"));
            }
          });
        }}
      >
        {t("maDiscardFile")}
      </button>
      {error && <span className="text-danger">{error}</span>}
      {dialog}
    </>
  );
}
