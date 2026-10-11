// Плашка «Что нового»: показывается один раз и уходит навсегда — до следующей
// заметки. Серверный компонент: решение принимается до отрисовки, поэтому
// плашка не мелькает у тех, кто её уже закрыл.
//
// Ненавязчиво — значит не окно поверх экрана: обычная карточка сверху, работать
// она не мешает, крестик закрывает.
import { dismissWhatsNew } from "@/lib/actions/whats-new";
import { WHATS_NEW_ITEMS } from "@/lib/whats-new";
import { t, type Locale } from "@/lib/i18n/messages";

export function WhatsNewBanner({ locale }: { locale: Locale }) {
  return (
    <section className="mb-3 rounded-2xl border border-blue-400/40 bg-gradient-to-r from-blue-500/15 via-card to-card p-3">
      <div className="mb-1.5 flex items-start justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-medium">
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
      <ul className="space-y-1 pl-1 text-sm text-muted-foreground">
        {WHATS_NEW_ITEMS.map((key) => (
          <li key={key} className="flex gap-2">
            <span aria-hidden className="text-blue-600 dark:text-blue-400">
              •
            </span>
            <span>{t(locale, key)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
