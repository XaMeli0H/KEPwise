"use client";

// Лист подтверждения: то, под чем человек ставит подпись пальцем (§ 7.4 спека).
//
// Над холстом обязателен ТЕКСТ, а не пустое поле: § 126b BGB ждёт
// воспроизводимого заявления с привязкой к личности, а § 12 ArbSchG —
// понятности. Подпись под пустым прямоугольником не доказывает ничего.
//
// Переключатель языка здесь же и не для красоты: обход идёт в локали
// менеджера, а подписывает румын, турок или поляк. Выбранный язык уходит в
// `confirm_locale` и печатается в ведомости — проверяющий видит, на каком
// языке человеку объясняли.
import { useState } from "react";
import { createPortal } from "react-dom";
import { SignaturePad } from "@/components/fleet/signature-pad";
import type { Locale } from "@/lib/i18n/messages";

export interface ConfirmSheetTexts {
  /** Название ведомости на этом языке (стандартное — переведено, своё — как есть). */
  title: string;
  /** Дата инструктажа в формате этого языка. */
  date: string;
  /** Фраза подтверждения на этом языке. */
  sentence: string;
  /** «Инструктаж провёл» на этом языке. */
  byLabel: string;
  /** «Язык листа» на этом языке. */
  langLabel: string;
  done: string;
  clear: string;
  /** «На весь экран» — кнопка холста на языке подписывающего. */
  fullscreen: string;
  cancel: string;
}

export function ConfirmSheet({
  employeeName,
  briefingTitle,
  briefingDate,
  instructorName,
  locales,
  texts,
  onSign,
  onClose,
}: {
  employeeName: string;
  briefingTitle: string;
  briefingDate: string;
  instructorName: string;
  /** Языки в порядке показа; первый — язык менеджера. */
  locales: Locale[];
  /** Тексты листа на каждом языке. */
  texts: Record<Locale, ConfirmSheetTexts>;
  onSign: (dataUrl: string, locale: Locale) => void;
  onClose: () => void;
}) {
  const [locale, setLocale] = useState<Locale>(locales[0] ?? "de");
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const tx = texts[locale];

  // Портал в body: в «стеклянной» теме карточка списка получает
  // content-visibility и становится точкой отсчёта для fixed — лист подписи
  // иначе сжимается внутрь строки (тот же случай, что у общего подтверждения).
  return createPortal(
    <div className="fixed inset-0 h-[100dvh] z-[80] flex items-end justify-center bg-black/50 p-3 sm:items-center">
      <div className="w-full max-w-md space-y-3 rounded-2xl border border-border bg-card p-4 shadow-lg pb-[max(1rem,env(safe-area-inset-bottom))]">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-base font-semibold">{employeeName}</p>
            <p className="text-xs text-muted-foreground">
              {tx.title || briefingTitle} · <span className="tabular-nums">{tx.date || briefingDate}</span>
            </p>
            <p className="text-xs text-muted-foreground">
              {tx.byLabel}: {instructorName}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={tx.cancel}
            className="shrink-0 rounded-full p-2 text-muted-foreground hover:bg-muted"
          >
            <span aria-hidden>✕</span>
          </button>
        </div>

        {locales.length > 1 && (
          <div className="flex flex-wrap items-center gap-1">
            <span className="mr-1 text-xs text-muted-foreground">{tx.langLabel}:</span>
            {locales.map((l) => (
              <button
                key={l}
                type="button"
                aria-pressed={l === locale}
                onClick={() => setLocale(l)}
                className={`min-h-8 rounded-full border px-2.5 text-xs uppercase ${
                  l === locale
                    ? "border-transparent bg-accent font-semibold text-accent-foreground"
                    : "border-border text-muted-foreground"
                }`}
              >
                {l}
              </button>
            ))}
          </div>
        )}

        <p className="text-sm text-foreground">{tx.sentence}</p>

        {/* Подписи кнопок холста — на языке подписывающего: в портрете человек
            подписывает в полноэкранном режиме, и его кнопки тоже должны быть
            понятны (§ 12 ArbSchG). Своей кнопки «Очистить» рядом не держим —
            она есть у самого холста, две подряд только путают. */}
        <SignaturePad
          value={dataUrl}
          onChange={setDataUrl}
          labels={{ clear: tx.clear, save: tx.done, fullscreen: tx.fullscreen }}
        />

        <div className="flex justify-end gap-2">
          <button
            type="button"
            disabled={!dataUrl}
            onClick={() => dataUrl && onSign(dataUrl, locale)}
            className="min-h-10 rounded-lg bg-accent px-4 text-sm font-medium text-accent-foreground disabled:opacity-50"
          >
            {tx.done}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
