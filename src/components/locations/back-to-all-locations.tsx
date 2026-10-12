// «← Все локации» на списке в одной локации (/qa 08.10, U4): человек вернулся
// «Назад» из карточки, открытой из общего вида, на `/fleet?loc=…&stage=…` — в
// одной локации чипов нет, и путь обратно был только через шапку. Кнопка
// (форма, не ссылка: включение общего вида — действие с кукой) зовёт
// switchToAllLocations с адресом списка; фильтры сервер оставит сам
// (allScopeLanding). Показ решает `backToAllShown`.
import { switchToAllLocations } from "@/lib/actions/depots";
import { t, type Locale } from "@/lib/i18n/messages";

export function BackToAllLocations({ locale, stayOn, label, className = "" }: { locale: Locale; stayOn: string; /** Название общего вида: головная локация или «Meine Standorte». */ label?: string; className?: string }) {
  return (
    <form action={switchToAllLocations.bind(null, stayOn)} className={className}>
      <button
        type="submit"
        className="inline-flex min-h-9 items-center gap-1 rounded-lg px-1 text-sm font-medium text-accent hover:underline"
      >
        <span aria-hidden="true">←</span>
        {label ?? t(locale, "allLocTitle")}
      </button>
    </form>
  );
}
