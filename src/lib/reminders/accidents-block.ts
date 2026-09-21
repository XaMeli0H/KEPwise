// src/lib/reminders/accidents-block.ts — «сообщить страховой о ДТП» (спек § 3.3).
//
// Окно — семь дней с ДТП, и строка видна с первого дня (см. accident-deadlines):
// у штрафа срок бывает за месяцы вперёд, у ДТП — неделя, и предупреждать за три
// дня до конца значит молчать больше половины срока.
//
// Подпись отдаётся частями (ключ словаря + день), а строку из них собирает
// reminderDetail(r, locale) у зрителя: getReminders(orgId) его локали не знает —
// маршрутизация по ответственным происходит до рендера.
import { accidentDeadlines } from "@/lib/incidents/accident-deadlines";
import type { Reminder } from "./query";

export interface AccidentReminderInput {
  accidents: {
    id: string;
    /** Госномер машины: заголовок строки. Внутренний id в ленте не говорит ничего. */
    plate: string;
    /** День ДТП в поясе фирмы (YYYY-MM-DD) — считает вызывающий через dateIn. */
    occurredDay: string;
    insurer_reported_on: string | null;
    voided_at: string | null;
  }[];
  /** Календарный день в поясе организации (`todayIn`), а не UTC. */
  today: string;
}

export function accidentReminders(input: AccidentReminderInput): Reminder[] {
  const out: Reminder[] = [];

  for (const a of input.accidents) {
    for (const d of accidentDeadlines(
      { occurredDay: a.occurredDay, insurer_reported_on: a.insurer_reported_on, voided_at: a.voided_at },
      input.today,
    )) {
      out.push({
        key: `accident-${d.kind}-${a.id}`,
        category: "incident",
        // Госномер, а при его отсутствии (машина без номера/уже архивная без
        // выдачи) — «ДТП <дата>» на языке зрителя, чтобы строка не читалась как
        // «что-то горит» без указания, о какой машине речь.
        title: a.plate,
        titleKey: a.plate ? undefined : "reasonAccident",
        titleDate: a.plate ? undefined : a.occurredDay,
        detail: "",
        detailKey: "accInsurerDue",
        detailDate: d.date,
        href: `/incidents/accidents/${a.id}`,
        severity: d.severity,
        // Срок с последствиями крестиком не прячется: пропущенное сообщение
        // страховой оставляет ущерб без покрытия.
        actionRequired: true,
        daysUntil: d.daysLeft,
      });
    }
  }

  return out;
}
