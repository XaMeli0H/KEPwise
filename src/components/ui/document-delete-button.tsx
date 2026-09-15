"use client";

// Кнопка «✕ Удалить» у документа — с подтверждением.
//
// Было: `<form action={серверное действие}>` прямо в раскрытой строке, то есть
// одно нажатие сносило документ ВМЕСТЕ С ФАЙЛОМ из хранилища. Корзины у
// документов нет: остаётся только запись в `audit_log` с путём удалённого
// файла, а сам файл вернуть нечем. Соседние необратимые действия подтверждение
// спрашивают — больничный, машина из архива, документ компании в Marktzugang,
// отпуск (v0.37.0). У документов сотрудника и машины его просто забыли.
//
// Одна кнопка на оба места: удаление устроено одинаково, а разный текст
// подтверждения на одинаковое действие только путает.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { errorCode } from "@/lib/i18n/action-errors";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { useI18n } from "@/lib/i18n/context";

export function DocumentDeleteButton({ onDelete }: { onDelete: () => Promise<unknown> }) {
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
        onClick={async () => {
          if (!(await confirm(t("docDeleteConfirm")))) return;
          setError(null);
          startTransition(async () => {
            try {
              await onDelete();
              router.refresh();
            } catch (e) {
              setError(tError(errorCode(e)));
            }
          });
        }}
        className="text-xs text-muted-foreground hover:text-red-600 disabled:opacity-50"
      >
        ✕ {t("delete")}
      </button>
      {error && <p className="text-xs text-danger">{error}</p>}
      {dialog}
    </>
  );
}
