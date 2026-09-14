"use client";

// Кнопка ✕ у строки отпуска — с подтверждением.
//
// Было: `<form action={серверное действие}>` прямо в списке, то есть один тап
// без вопроса удалял запись насовсем (архива у отпусков нет, восстановить можно
// только введя заново). На телефоне ✕ соседних строк стоят в сантиметре друг от
// друга. У больничных рядом подтверждение уже было — здесь его просто забыли.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { deleteLeave } from "@/lib/actions/scheduling";
import { errorCode } from "@/lib/i18n/action-errors";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { useI18n } from "@/lib/i18n/context";

export function LeaveDeleteButton({ id }: { id: string }) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const { confirm, dialog } = useConfirm();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  return (
    <>
      <button
        type="button"
        disabled={pending}
        aria-label={t("delete")}
        onClick={async () => {
          if (!(await confirm(t("leaveDeleteConfirm")))) return;
          setError(null);
          startTransition(async () => {
            try {
              await deleteLeave({ id });
              router.refresh();
            } catch (e) {
              setError(tError(errorCode(e)));
            }
          });
        }}
        className="text-xs text-muted-foreground hover:text-red-600 disabled:opacity-50"
      >
        ✕
      </button>
      {error && <p className="text-xs text-danger">{error}</p>}
      {dialog}
    </>
  );
}
