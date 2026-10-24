"use client";

// Диалог согласия на ИИ-функции (272): провайдер, где обрабатывается, что уходит по
// каждой из шести функций, «не обучается / результат — предложение», ссылка на
// Datenschutz, «отозвать в Профиле». Один на приложение — монтирует AiConsentProvider.
// Рамка — как у «Что нового» (whats-new-frame.tsx): поверх всего, страница под ним
// `inert`; нажатие мимо окна его не закрывает — случайное касание не должно считаться
// ни согласием, ни отказом. Текст на «ты» (глоссарий: «Ihnen/Ihre» запрещены).
//
// С 24.10 (решение владельца) окно открывается коротким: три фразы о сути и кнопки;
// полный текст — провайдер и регион, список шести функций, отзыв — под «Was genau
// übermittelt wird». Человек, которому важно, разворачивает; остальные не читают
// простыню перед первым вопросом ассистенту. Ссылка на Datenschutz видна всегда.
import { useState } from "react";
import Link from "next/link";
import { ModalInert } from "@/components/layout/modal-inert";
import { useI18n } from "@/lib/i18n/context";

const FUNCTIONS = [
  "aiConsentFnAssistant",
  "aiConsentFnComplaint",
  "aiConsentFnWarenschaden",
  "aiConsentFnDamage",
  "aiConsentFnImport",
  "aiConsentFnMarktzugang",
] as const;

export function AiConsentDialog({
  pending,
  error,
  onAgree,
  onDecline,
}: {
  pending: boolean;
  error: string | null;
  onAgree: () => void;
  onDecline: () => void;
}) {
  const { t, tError } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <div
      className="ai-consent-dialog fixed inset-0 z-[80] flex h-[100dvh] items-center justify-center bg-black/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ai-consent-title"
    >
      <ModalInert />
      {/* Фон непрозрачный: в стеклянных стилях `bg-card` просвечивает, и текст страницы читался бы сквозь окно. */}
      <section className="flex max-h-[85dvh] w-full max-w-lg flex-col rounded-3xl border border-blue-400/40 bg-[var(--card)] shadow-2xl">
        <div className="px-5 pt-5">
          <p id="ai-consent-title" className="text-base font-semibold">
            <span aria-hidden>✨</span> {t("aiConsentTitle")}
          </p>
        </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-3 text-sm text-muted-foreground">
          <p>{t("aiConsentShort")}</p>
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-controls="ai-consent-details"
            className="flex items-center gap-1.5 font-medium text-foreground underline-offset-2 hover:underline"
          >
            <span aria-hidden className="inline-block w-3 text-blue-600 dark:text-blue-400">
              {open ? "▾" : "▸"}
            </span>
            {open ? t("aiConsentDetailsHide") : t("aiConsentDetails")}
          </button>
          {open && (
            <div id="ai-consent-details" className="space-y-3">
              <p>{t("aiConsentIntro")}</p>
              <p className="font-medium text-foreground">{t("aiConsentWhat")}</p>
              <ul className="space-y-1.5">
                {FUNCTIONS.map((key) => (
                  <li key={key} className="flex gap-2">
                    <span aria-hidden className="text-blue-600 dark:text-blue-400">
                      •
                    </span>
                    <span>{t(key)}</span>
                  </li>
                ))}
              </ul>
              <p>{t("aiConsentNoTraining")}</p>
              <p>{t("aiConsentRevokeNote")}</p>
            </div>
          )}
          <p>
            <Link prefetch={false} href="/datenschutz#ki" target="_blank" rel="noopener" className="font-medium underline">
              {t("aiConsentPrivacyLink")}
            </Link>
          </p>
          {error && (
            <p role="alert" className="text-danger">
              {tError(error)}
            </p>
          )}
        </div>
        <div className="flex flex-col gap-2 px-5 pb-5 pt-2 sm:flex-row-reverse">
          <button
            type="button"
            autoFocus
            disabled={pending}
            onClick={onAgree}
            className="min-h-11 flex-1 rounded-2xl bg-accent px-4 text-sm font-medium text-accent-foreground disabled:opacity-50"
          >
            {pending ? "…" : t("aiConsentAgree")}
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={onDecline}
            className="min-h-11 flex-1 rounded-2xl bg-muted px-4 text-sm font-medium disabled:opacity-50"
          >
            {t("aiConsentNotNow")}
          </button>
        </div>
      </section>
    </div>
  );
}
