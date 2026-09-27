// Дата обхода — без I/O, чтобы правило держал тест (M1, 27.09).
//
// Срок «нужен обход» считается от ПОСЛЕДНЕГО обхода. Опечатка в годе («2062»)
// делала обход последним на десятилетия, и машина молча пропадала из списка
// «нужен обход». Будущее отсекаем, «сегодня» — в поясе фирмы.
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function inspectionDateRefusal(value: string, today: string): "invalid_date" | "date_in_future" | null {
  if (typeof value !== "string" || !ISO_DATE.test(value)) return "invalid_date";
  const [y, m, dd] = value.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1, dd));
  // «2026-02-31» Date молча перенёс бы на 3 марта — такой даты нет.
  if (d.getUTCFullYear() !== y || d.getUTCMonth() !== m - 1 || d.getUTCDate() !== dd) return "invalid_date";
  if (value > today) return "date_in_future";
  return null;
}
