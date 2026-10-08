// src/lib/reminders/inventory-block.ts — напоминания «Инвентаря» (спек § 10; инвентарь
// фирмы — спек 08.10, § 7).
//
// Две строки, обе жёлтые, обе ОДНА на фирму (инвентарь общий на фирму, 240):
//   — «Пересчёт открыт дольше 7 дней»: пока он открыт, приход и расход
//     вещей снимка заморожены (Inventursperre), и забытый пересчёт тихо
//     держит склад. Видит её только руководитель пересчёта
//     (`inventory_count_leader`): закрыть или аннулировать может лишь он.
//     Ответственный за «Инвентарь» её не перехватывает (`viewerAddressed`);
//   — «Меньше минимума»: ОДНА строка с перечнем внутри, по местам
//     («Potsdam · Склад: бумага A4»), а не по строке на каждую бумагу и
//     перчатки. Каждый видит только свои места (RLS). Если часть вещей держит
//     открытый пересчёт, строка так и говорит: приход сейчас заблокирован.
//
// Ключи без локации (`inventory-open-<пересчёт>`, `inventory-min`): в «Все
// локации» движок зовут по депо, и склейка (scoped-reminders) оставляет строку
// фирмы один раз.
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
  /**
   * Открытый пересчёт фирмы (counting/review) — один на фирму; `leader` — зритель его
   * руководитель (`inventory_count_leader`). Строку получает только руководитель.
   */
  openCounts: { id: string; title: string; started_at: string; leader: boolean }[];
  /** Вещи ниже минимума по местам (полная подпись места) и признак «часть держит пересчёт». */
  belowMin: {
    groups: { placeLabel: string; items: string[] }[];
    locked: boolean;
  } | null;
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

/** Пересчёт открыт дольше OPEN_COUNT_DAYS дней (день старта — в поясе фирмы). */
export function countIsStale(startedAt: string, today: string, timezone?: string | null): boolean {
  return wholeDaysBetween(dateIn(startedAt, timezone), today) > OPEN_COUNT_DAYS;
}

/** «Potsdam · Склад: бумага A4, перчатки; Гараж: масло» — не больше BELOW_MIN_NAMES названий. */
function belowMinText(groups: { placeLabel: string; items: string[] }[]): { text: string; rest: number } {
  let budget = BELOW_MIN_NAMES;
  let rest = 0;
  const parts: string[] = [];
  for (const g of groups) {
    const shown = g.items.slice(0, Math.max(budget, 0));
    rest += g.items.length - shown.length;
    budget -= shown.length;
    if (!shown.length) continue;
    const names = shown.join(", ");
    parts.push(g.placeLabel ? `${g.placeLabel}: ${names}` : names);
  }
  return { text: parts.join("; "), rest };
}

export function inventoryReminders(input: InventoryReminderInput): Reminder[] {
  const out: Reminder[] = [];

  // Один открытый пересчёт на фирму (решение 5): строк больше одной не бывает.
  const stale = input.openCounts.find((c) => c.leader && countIsStale(c.started_at, input.today, input.timezone));
  if (stale) {
    const c = stale;
    const days = wholeDaysBetween(dateIn(c.started_at, input.timezone), input.today);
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
      // Движок уже отобрал зрителя-руководителя — маршрут по ответственному не нужен.
      viewerAddressed: true,
    });
  }

  const groups = (input.belowMin?.groups ?? []).filter((g) => g.items.length > 0);
  if (input.belowMin && groups.length > 0) {
    const { text, rest } = belowMinText(groups);
    out.push({
      key: "inventory-min",
      category: "inventory",
      title: "",
      titleKey: "remInvBelowMinTitleShort",
      detail: "",
      detailKey: !input.canWrite
        ? "remInvBelowMinPaid"
        : input.belowMin.locked
          ? "remInvBelowMinLocked"
          : "remInvBelowMinDetail",
      detailParams: {
        items: rest > 0 ? { key: "remInvBelowMinMore", params: { names: text, count: rest } } : text,
      },
      href: "/inventory?low=1",
      severity: "yellow",
      actionRequired: input.canWrite,
    });
  }

  return out;
}
