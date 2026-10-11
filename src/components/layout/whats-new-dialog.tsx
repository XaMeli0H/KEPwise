// «Что нового»: окно поверх экрана, показывается один раз и уходит навсегда — до
// следующей заметки. Серверный компонент: решение принимается до отрисовки, поэтому
// окно не мелькает у тех, кто его уже закрыл.
//
// До 11.10 это была карточка над страницей («ненавязчиво»). Её не закрывали: заметка
// неделями висела сверху и сдвигала каждый экран. Решение владельца 11.10 — окно, которое
// нельзя не заметить: закрывается кнопкой «Понятно» или крестиком. Нажатие мимо окна его
// не закрывает — случайное касание убрало бы заметку навсегда непрочитанной.
import { dismissWhatsNew } from "@/lib/actions/whats-new";
import { WHATS_NEW_ITEMS } from "@/lib/whats-new";
import { t, type Locale } from "@/lib/i18n/messages";
import { ModalInert } from "./modal-inert";

export function WhatsNewDialog({ locale }: { locale: Locale }) {
  return (
    <div
      className="whats-new-dialog fixed inset-0 z-[80] flex h-[100dvh] items-center justify-center bg-black/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="whats-new-title"
    >
      <ModalInert />
      {/* Фон окна непрозрачный: в стеклянных стилях `bg-card` просвечивает, и текст страницы читался бы сквозь заметку. */}
      <section className="flex max-h-[85dvh] w-full max-w-lg flex-col rounded-3xl border border-blue-400/40 bg-[var(--card)] shadow-2xl">
        <div className="flex items-start justify-between gap-2 px-5 pt-4">
          <p id="whats-new-title" className="flex items-center gap-2 pt-2 text-base font-semibold">
            <span aria-hidden>✨</span>
            {t(locale, "whatsNewTitle")}
          </p>
          <form action={dismissWhatsNew}>
            <button
              type="submit"
              aria-label={t(locale, "cancel")}
              className="min-h-11 px-2 text-muted-foreground hover:text-foreground"
            >
              ✕
            </button>
          </form>
        </div>
        <ul className="min-h-0 flex-1 space-y-1.5 overflow-y-auto px-5 py-2 text-sm text-muted-foreground">
          {WHATS_NEW_ITEMS.map((key) => (
            <li key={key} className="flex gap-2">
              <span aria-hidden className="text-blue-600 dark:text-blue-400">
                •
              </span>
              <span>{t(locale, key)}</span>
            </li>
          ))}
        </ul>
        <form action={dismissWhatsNew} className="px-5 pb-5 pt-3">
          <button
            type="submit"
            autoFocus
            className="min-h-11 w-full rounded-2xl bg-accent px-4 text-sm font-medium text-accent-foreground"
          >
            {t(locale, "gotIt")}
          </button>
        </form>
      </section>
    </div>
  );
}
