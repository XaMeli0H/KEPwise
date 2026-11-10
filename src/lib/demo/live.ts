// src/lib/demo/live.ts — «рабочий день» демо-фирмы: кто сегодня отсутствует и какой день
// плана остаётся открытым. Считается от дня засева: экран должен показывать дыру ВПЕРЕДИ
// («Die Lücke sehen Sie am Montag — nicht Freitag früh um sechs»), а не позавчерашнюю,
// которую уже поздно закрывать.
import { todayIn } from "@/lib/i18n/datetime";
import type { DemoLive } from "./seed";

/**
 * Отсутствуют люди БЕЗ лиц (F-05 и F-09 в отпуске, F-08 на больничном): те, у кого фото,
 * остаются в рейсе — на карте, в автопарке и в чате. Трое FLEX закрывают их туры, одна
 * клетка недели намеренно остаётся открытой.
 */
export function demoLive(now: Date, timezone: string): DemoLive {
  const today = todayIn(timezone, now);
  const wd = new Date(`${today}T12:00:00Z`).getUTCDay(); // 0 = вс … 6 = сб
  // Пн–вт → четверг; со среды — пятница; в выходные доска показывает следующую неделю → четверг.
  const openWeekday = wd === 0 || wd === 6 || wd <= 2 ? 4 : 5;
  return { vacationNow: ["F-05", "F-09"], sickNow: ["F-08"], openWeekday };
}
