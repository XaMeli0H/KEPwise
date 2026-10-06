// src/lib/reminders/inventory-block.ts — напоминания «Инвентаря» (спек § 10).
//
// Две строки, обе жёлтые:
//   — «Пересчёт открыт дольше 7 дней»: пока он открыт, приход и расход
//     вещей снимка заморожены (Inventursperre), и забытый пересчёт тихо
//     держит склад;
//   — «Меньше минимума»: ОДНА строка на локацию с перечнем внутри, а не по
//     строке на каждую бумагу и перчатки. Если часть вещей держит открытый
//     пересчёт, строка так и говорит: приход сейчас заблокирован.
//
// Подписка «только чтение» (canWrite = false): действие недоступно, поэтому
// строка не зовёт к нему, а объясняет «после оплаты» и уходит из «Требует
// решения» в «Для информации».
//
// Подпись отдаётся частями (ключ словаря + подстановки), строку из них собирает
// reminderDetail(r, locale) у зрителя — движок его локали не знает.
import { dateIn } from "@/lib/i18n/datetime";
import type { Reminder } from "./query";

/** Пересчёт считается забытым, когда открыт ДОЛЬШЕ этого числа дней. */
export const OPEN_COUNT_DAYS = 7;
/** Сколько названий показать в строке «меньше минимума», дальше — «и ещё N». */
export const BELOW_MIN_NAMES = 6;

export interface InventoryReminderInput {
  /** Открытые пересчёты (counting/review). */
  openCounts: { id: string; title: string; started_at: string }[];
  /** Локации с вещами ниже минимума: названия вещей и признак «часть держит пересчёт». */
  belowMin: {
    /** Идёт в ключ строки; без него ключ строится из названия локации. */
    locationId?: string;
    locationLabel: string;
    items: string[];
    locked: boolean;
  }[];
  /** Календарный день в поясе организации (`todayIn`), а не UTC. */
  today: string;
  /** `canWrite(session)`: false — подписка только для чтения. */
  canWrite: boolean;
  /** Пояс фирмы: день старта пересчёта берётся в нём, а не по UTC. */
  timezone?: string | null;
}

function wholeDaysBetween(fromDay: string, toDay: string): number {
  const ms = (d: string) => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)));
  return Math.round((ms(toDay) - ms(fromDay)) / 86_400_000);
}

export function inventoryReminders(input: InventoryReminderInput): Reminder[] {
  const out: Reminder[] = [];

  for (const c of input.openCounts) {
    const days = wholeDaysBetween(dateIn(c.started_at, input.timezone), input.today);
    if (days <= OPEN_COUNT_DAYS) continue;
    out.push({
      key: `inventory-open-${c.id}`,
      category: "inventory",
      title: "",
      titleKey: "remInvCountOpenTitle",
      titleParams: { title: c.title, days },
      detail: "",
      detailKey: input.canWrite ? "remInvCountOpenDetail" : "remInvCountOpenPaid",
      href: `/inventory/counts/${c.id}`,
      severity: "yellow",
      actionRequired: input.canWrite,
    });
  }

  for (const loc of input.belowMin) {
    if (loc.items.length === 0) continue;
    const shown = loc.items.slice(0, BELOW_MIN_NAMES).join(", ");
    const rest = loc.items.length - BELOW_MIN_NAMES;
    out.push({
      key: `inventory-min-${loc.locationId ?? loc.locationLabel}`,
      category: "inventory",
      title: "",
      titleKey: loc.locationLabel ? "remInvBelowMinTitle" : "remInvBelowMinTitleShort",
      titleParams: { location: loc.locationLabel },
      detail: "",
      detailKey: !input.canWrite
        ? "remInvBelowMinPaid"
        : loc.locked
          ? "remInvBelowMinLocked"
          : "remInvBelowMinDetail",
      detailParams: {
        items: rest > 0 ? { key: "remInvBelowMinMore", params: { names: shown, count: rest } } : shown,
      },
      href: "/inventory?low=1",
      severity: "yellow",
      actionRequired: input.canWrite,
    });
  }

  return out;
}
