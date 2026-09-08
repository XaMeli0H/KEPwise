// Плашка «сегодня день рождения» — видна на любом экране весь день и НЕ
// закрывается: поздравление, которое можно смахнуть первым же движением, до
// половины смены не доживёт. Показываем только имена: ни года, ни возраста.
//
// Серверный компонент: состояния нет, поэтому и клиентского кода на каждой
// странице быть не должно.
import { t, type Locale } from "@/lib/i18n/messages";

export function BirthdayBanner({ names, locale }: { names: string[]; locale: Locale }) {
  if (!names.length) return null;

  return (
    <div className="mb-3 flex items-center gap-2 rounded-2xl border border-amber-400/40 bg-gradient-to-r from-amber-500/15 via-card to-fuchsia-500/10 px-3 py-2 text-sm">
      <span aria-hidden>🎂</span>
      <p className="min-w-0 flex-1 line-clamp-2">
        <span className="font-medium">{t(locale, "birthdayToday")}</span>
        <span className="text-muted-foreground"> — {names.join(", ")}</span>
      </p>
    </div>
  );
}
