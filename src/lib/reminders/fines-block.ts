// Напоминания о сроках штрафа — чистый расчёт, без базы.
//
// Ради этого блока и затевался модуль. Письмо приходит на фирму и называет
// номер машины: пока Anhörungsbogen не вернули в орган, штраф висит на фирме,
// а не на водителе. Срок пропущен — платит фирма, и обжаловать уже нечего.
// Поэтому строка ОДНА НА СРОК, поимённо по штрафам, а не сводкой «N штрафов»:
// сводка не говорит, какое письмо горит, а у каждого письма свой номер дела и
// свой адресат в органе.
//
// Что гасит срок — решает `fineDeadlines` (спек § 3.3), и решать это здесь
// второй раз нельзя: правило одно на ленту, список и карточку. Кратко: любой
// исход (передан водителю, оплачен, обжалован, помечен ошибочным) гасит строку.
// Без этого оплаченный парковочный штраф краснел бы вечно — и человек ставил бы
// ложную «передачу в орган», лишь бы замолчало. У парковочного штрафа
// (Halterhaftung) ответа органу не бывает вовсе: пустой `hearing_due_on` —
// норма, и светиться такой штраф не должен никогда.
//
// «Сегодня» приходит параметром — календарным днём В ПОЯСЕ ФИРМЫ (`todayIn`).
// UTC здесь врёт: с полуночи до двух ночи по Берлину UTC-дата — это вчера, и
// срок, истекающий сегодня, показался бы уже просроченным.
import { fineDeadlines } from "@/lib/incidents/fine-deadlines";
import type { Reminder } from "./query";

export interface FineReminderInput {
  fines: {
    id: string;
    /** Госномер машины: заголовок строки. Внутренний id в ленте не говорит ничего. */
    plate: string;
    hearing_due_on: string | null;
    payment_due_on: string | null;
    forwarded_on: string | null;
    paid_on: string | null;
    appealed_on: string | null;
    voided_at: string | null;
  }[];
  /** Календарный день в поясе организации (`todayIn`), а не UTC. */
  today: string;
}

/** Срок → подпись в детали строки. Немецкие термины — по глоссарию, без перевода. */
const DEADLINE_KEY = {
  hearing: "fineHearingDue",
  payment: "finePaymentDue",
} as const;

export function fineReminders(input: FineReminderInput): Reminder[] {
  const out: Reminder[] = [];

  for (const f of input.fines) {
    for (const d of fineDeadlines(f, input.today)) {
      out.push({
        // Ключ на связку «срок + штраф»: у одного письма оба срока могут гореть
        // разом, и общий ключ схлопнул бы их в одну строку.
        key: `fine-${d.kind}-${f.id}`,
        category: "incident",
        title: f.plate,
        // Подпись — частями: ключ словаря и день. Строку из них собирает
        // reminderDetail(r, locale) у зрителя — getReminders(orgId) его локали
        // не знает (маршрутизация по ответственным происходит до рендера). Без
        // подписи строка читалась бы как «что-то горит», а ответ органу и
        // оплата — разные по последствиям вещи.
        detail: "",
        detailKey: DEADLINE_KEY[d.kind],
        detailDate: d.date,
        href: `/incidents/fines/${f.id}`,
        severity: d.severity,
        // Срок с последствиями крестиком не прячется: пропущенный
        // Anhörungsbogen оставляет штраф на фирме навсегда.
        actionRequired: true,
        daysUntil: d.daysLeft,
      });
    }
  }

  return out;
}
