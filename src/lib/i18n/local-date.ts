// src/lib/i18n/local-date.ts — «сегодня» по часам устройства, для клиентских форм.
//
// В браузере `new Date()` идёт по местному времени, но `.toISOString()` переводит
// его в UTC — и с полуночи до двух ночи по Берлину даёт ВЧЕРА. Шесть форм
// ставили вчерашнюю дату на документ, который человек тут же подписывал: акт
// передачи топливной карты, UVV-проверка, Abfahrtkontrolle, жалоба, движения
// склада (прогон 11.09, группа E).
//
// Серверу нужен пояс организации (`todayIn`), клиенту — часы устройства: человек
// стоит там, где стоит его телефон.
export function localToday(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
