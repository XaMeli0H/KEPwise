// src/lib/reminders/worktime-block.ts — напоминание «Рабочего времени» (спек § 7.5).
//
// Одна жёлтая строка: за 30 дней до ночи, когда самый ранний месяц учёта
// удалится по сроку хранения (2 года), — «выгрузи, если нужны» (идёт проверка
// или спор). Строка про САМЫЙ РАННИЙ месяц: следующий предупредит в своё окно.
// Читает/кому видна — решает движок (query.ts): сюда приходит уже найденный месяц
// и адресаты сверх кадрового ответственного — все участники с правом `worktime`.
// Подписка «только чтение» выгрузку не закрывает: скачать месяц — это чтение.
//
// Подпись — частями (ключ словаря + подстановки), строку собирает
// reminderDetail/reminderTitle у зрителя: движок его локали не знает.
import type { Reminder } from "./query";
import { deleteOn, retentionStatus } from "@/lib/worktime/retention";
import { monthHref } from "@/lib/worktime/board";

export interface WorktimeReminderInput {
  /** Самый ранний месяц учёта фирмы, «YYYY-MM»; нет данных — null. */
  oldestMonth: string | null;
  /** Календарный день в поясе организации (`todayIn`), а не UTC. */
  today: string;
  /**
   * `canWrite(session)`: подписка «только чтение». Скачать месяц можно и так (это
   * чтение), но отметить его выгруженным — нет: строка говорит «скачай», а не «выгрузи».
   */
  canWrite: boolean;
  /** Учётные записи участников с правом `worktime` (view/edit) — получают строку вдобавок к ответственному. */
  alsoUserIds?: string[];
}

export function worktimeReminders(input: WorktimeReminderInput): Reminder[] {
  const month = input.oldestMonth;
  if (!month) return [];
  if (retentionStatus(month, input.today) !== "warn") return [];
  return [
    {
      key: `worktime-retention-${month}`,
      category: "worktime",
      title: "",
      titleKey: "remWorktimeRetentionTitle",
      // «02.2026» читается одинаково на всех шести языках — название месяца движок не локализует.
      titleParams: { month: `${month.slice(5, 7)}.${month.slice(0, 4)}` },
      // День удаления дописывается в конец заголовка в локали зрителя.
      titleDate: deleteOn(month),
      detail: "",
      detailKey: input.canWrite ? "remWorktimeRetentionDetail" : "remWorktimeRetentionPaid",
      href: monthHref(month),
      severity: "yellow",
      actionRequired: true,
      ...(input.alsoUserIds?.length ? { alsoUserIds: input.alsoUserIds } : {}),
    },
  ];
}
