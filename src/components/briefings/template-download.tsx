"use client";

// Кнопка «Скачать» у редакции образца.
//
// Клиентская намеренно: подписанная ссылка живёт 10 минут, и если подписать её
// на сервере при отрисовке страницы, она протухнет у человека, который держал
// библиотеку открытой на соседней вкладке, — кнопка молча вела бы в никуда.
// Поэтому ссылку выпускает действие в момент нажатия.
//
// Уход по ссылке — `window.location.assign`, как у Nachweis: файл приходит
// вложением (в подписи стоит `download`), страница остаётся на месте.
import { useState, useTransition } from "react";
import { briefingTemplateDownloadUrl } from "@/lib/actions/briefing-templates";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";

export function TemplateDownload({
  templateId,
  label,
  className,
}: {
  templateId: string;
  label: string;
  className?: string;
}) {
  const { tError } = useI18n();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  return (
    <>
      <button
        type="button"
        disabled={pending}
        onClick={() => {
          setError(null);
          startTransition(async () => {
            try {
              window.location.assign(await briefingTemplateDownloadUrl(templateId));
            } catch (e) {
              setError(tError(errorCode(e)));
            }
          });
        }}
        className={
          className ??
          "min-h-9 rounded-full border border-border px-3 text-xs font-medium hover:bg-muted disabled:opacity-50"
        }
      >
        {label}
      </button>
      {error && <span className="block text-xs text-danger">{error}</span>}
    </>
  );
}
