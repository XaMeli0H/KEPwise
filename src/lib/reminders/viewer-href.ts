// Куда ведёт строка «Уведомлений» ЭТОМУ зрителю.
//
// Строка собирается один раз на всех, а карточка сотрудника (`/employees/<id>`)
// открывается не всем: налоговые номера, IBAN и больничные видят только админ,
// «Персонал» и «Автопарк». Дни рождения приходят каждому, кто читает сотрудников, а
// «больничный без скана» — и праву «Отпуска». Ссылка без права молча уводила человека
// на домашний экран (17.11.2026), поэтому адрес решаем здесь, на стороне зрителя.
//
// Без права на карточку: больничный ведёт в календарь отпусков, где он
// уже показан (`/scheduling#sick-<id>`, якорь `calendar-sick-leaves.tsx`); остальное,
// что смотрит в `/employees…`, — строка без ссылки (но строка остаётся видимой).

const SICK_ANCHOR = /[?&]leave=([0-9a-f-]+)/i;

export function reminderHrefForViewer(
  r: { category: string; href: string },
  canOpenCard: boolean,
): string | null {
  if (canOpenCard) return r.href;
  if (!r.href.startsWith("/employees")) return r.href;
  if (r.category === "sick_note") {
    const id = SICK_ANCHOR.exec(r.href)?.[1];
    return id ? `/scheduling#sick-${id}` : null;
  }
  return null;
}
