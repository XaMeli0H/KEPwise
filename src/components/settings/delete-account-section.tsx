"use client";

// Удаление своего аккаунта (273, Apple 5.1.1(v)): секция в Профиле и та же кнопка на
// экране «нет доступа» (/login для вошедшего без фирмы). Диалог — рамка как у согласия
// на ИИ (`ModalInert`, мимо окна не закрывается): пароль + «Удалить навсегда». Повтора
// нет (решение владельца 20.10): после успеха сервер сам выходит и ведёт на /login с
// пометкой «Аккаунт удалён». Ошибки — кодами через tError: неверный пароль, владелец
// фирмы, половинчатый отказ.
import { useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { AppIcon } from "@/components/ui/app-icon";
import { ModalInert } from "@/components/layout/modal-inert";
import { deleteOwnAccount } from "@/lib/actions/account";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import { clearBiometric } from "@/lib/native/biometric-client";

export function DeleteAccountSection() {
  const { t } = useI18n();
  return (
    <section id="delete-account" className="scroll-mt-20 rounded-2xl bg-card p-4 shadow-sm">
      <p className="mb-2 text-sm font-medium">
        <AppIcon name="trash" className="inline size-4 -translate-y-px" /> {t("deleteAccountTitle")}
      </p>
      <p className="mb-3 text-sm text-muted-foreground">{t("deleteAccountBody")}</p>
      <DeleteAccountButton />
    </section>
  );
}

export function DeleteAccountButton() {
  const { t, tError } = useI18n();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function close() {
    if (pending) return;
    setOpen(false);
    setPassword("");
    setError(null);
  }

  function submit(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!password) return;
    setError(null);
    start(async () => {
      try {
        const res = await deleteOwnAccount(password);
        // Успех — redirect на сервере, сюда ответ не приходит; пришёл — значит отказ.
        if (res && !res.ok) setError(res.error);
      } catch (err) {
        // redirect() в server action долетает исключением — его не глотаем.
        const digest = (err as { digest?: unknown } | null)?.digest;
        if (typeof digest === "string" && digest.startsWith("NEXT_REDIRECT")) {
          // Удаление подтверждено — запись Face ID больше не нужна. Не раньше:
          // неверный пароль не должен стирать вход по Face ID.
          await clearBiometric();
          throw err;
        }
        setError(errorCode(err) ?? "error");
      }
    });
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="rounded-xl border border-danger/50 px-3 py-2 text-sm font-medium text-danger"
      >
        {t("deleteAccountBtn")}
      </button>
      {/* Портал в body обязателен (как в confirm-dialog.tsx): секция в «стеклянной» теме
          несёт backdrop-filter и становится точкой отсчёта для position: fixed, а
          ModalInert ставит inert всей оболочке — окно внутри неё само стало бы inert
          (поле пароля не принимало ввод, 20.10). */}
      {open && createPortal(
        <div
          className="fixed inset-0 z-[80] flex h-[100dvh] items-center justify-center bg-black/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-account-title"
        >
          <ModalInert />
          <form
            onSubmit={submit}
            className="flex max-h-[85dvh] w-full max-w-md flex-col gap-3 rounded-3xl border border-danger/40 bg-[var(--card)] p-5 shadow-2xl"
          >
            <p id="delete-account-title" className="text-base font-semibold">
              {t("deleteAccountConfirmTitle")}
            </p>
            <p className="text-sm text-muted-foreground">{t("deleteAccountBody")}</p>
            <input
              type="password"
              className="min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm"
              placeholder={t("password")}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              autoFocus
              required
            />
            {error && (
              <p role="alert" className="text-sm text-danger">
                {tError(error)}
              </p>
            )}
            <div className="flex flex-col gap-2 pt-1 sm:flex-row-reverse">
              <button
                type="submit"
                disabled={pending || !password}
                className="min-h-11 flex-1 rounded-2xl bg-danger px-4 text-sm font-medium text-white disabled:opacity-50"
              >
                {pending ? "…" : t("deleteAccountConfirmBtn")}
              </button>
              <button
                type="button"
                disabled={pending}
                onClick={close}
                className="min-h-11 flex-1 rounded-2xl bg-muted px-4 text-sm font-medium disabled:opacity-50"
              >
                {t("cancel")}
              </button>
            </div>
          </form>
        </div>,
        document.body,
      )}
    </>
  );
}
