// src/lib/reminders/assemble.ts — сборка ленты зрителя из частей (routedReminders).
//
// Три источника, и у каждого своё правило отметки «скрыто»:
//  — уволенный с открытым входом: красная, требует действия, крестиком не прячется
//    (isDismissible) — отметки к ней не применяем;
//  — связка фирм: добавляется адресно собственнику, минуя маршрут по ответственным.
//    При подписке «только чтение» строка информационная, и крестик у неё есть —
//    значит отметка должна работать, иначе клик сохранит её и ничего не скроет;
//  — остальное, что прошло маршрут.
import { applyDismissals, type DismissalRow } from "./dismiss";
import type { Reminder } from "./query";

export function assembleReminders(parts: {
  dismissedAccess: Reminder[];
  links: Reminder[];
  routed: Reminder[];
  hidden: DismissalRow[];
  today: string;
}): Reminder[] {
  return [...parts.dismissedAccess, ...applyDismissals([...parts.links, ...parts.routed], parts.hidden, parts.today)];
}
