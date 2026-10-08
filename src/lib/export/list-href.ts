// src/lib/export/list-href.ts — адрес PDF-списка раздела с выбранной локацией.
//
// Во «Все локации» список на экране сужается чипом локации (`?loc=`); пункт «⋯ →
// Список (PDF)» обязан выгрузить то же, что видно (/qa 08.10, U5), — иначе при
// чипе «Süd» уходили люди всех депо. Маршрут (`/api/lists/[kind]`) значению не
// доверяет: beginReportExport лишь пересекает его со списком депо из сессии.
// Чистая функция: её зовут и серверные страницы, и клиентское меню колонки ПК.

/** `/api/lists/vehicles` + `?loc=<депо>`, когда чип локации выбран; без него — как было. */
export function listPdfHref(base: string, loc: string | null | undefined): string {
  return loc ? `${base}?loc=${encodeURIComponent(loc)}` : base;
}
