// src/lib/personnel/employment-periods.ts — история занятости одного человека.
//
// Задача из жизни: две недели практики, потом решение — берём или нет. Раньше
// в карточке была одна дата «работает с», и по ней было не отличить первый день
// практики от первого дня контракта. Отпуск при этом считается ТОЛЬКО от
// контракта: стажировка в стаж не идёт.
//
// Периоды дают и остальное само собой: «стажёр» — это открытый период практики,
// переход на контракт — закрыли один и открыли другой, повторная стажировка
// ложится без исключений.
//
// Без I/O: те же правила нужны карточке, списку сотрудников и напоминаниям.

export interface EmploymentPeriod {
  id: string;
  kind: "internship" | "contract";
  starts_on: string;
  /** null — период идёт сейчас. */
  ends_on: string | null;
}

/**
 * Начало первого рабочего контракта — база расчёта отпуска.
 *
 * `null` означает «контракта в истории нет»: у человека либо ещё идёт
 * стажировка, либо периодов не заводили вовсе. Вызывающий в этом случае считает
 * по-старому, от `employed_since`, — так карточки заведённых до этой затеи
 * людей продолжают работать без переноса данных.
 *
 * Берём именно ПЕРВЫЙ контракт, даже если между контрактами был перерыв:
 * перерыв не обнуляет стаж, человек тот же.
 */
export function contractSince(periods: EmploymentPeriod[]): string | null {
  const starts = periods.filter((p) => p.kind === "contract").map((p) => p.starts_on);
  if (!starts.length) return null;
  // Даты хранятся как YYYY-MM-DD, поэтому лексикографическое сравнение здесь
  // совпадает с календарным — разбирать их в Date незачем.
  return starts.reduce((min, d) => (d < min ? d : min));
}

/**
 * Что с человеком сейчас: последний ОТКРЫТЫЙ период.
 *
 * Закрыты все — возвращаем `null`, и это не пустяк: «стажировка кончилась,
 * решения нет» отдельное состояние, ради которого затевалась вся история.
 * Напоминание обязано его различать, иначе человек тихо остаётся ничьим.
 */
export function currentPeriod(periods: EmploymentPeriod[]): EmploymentPeriod | null {
  const open = periods.filter((p) => !p.ends_on);
  if (!open.length) return null;
  return open.reduce((latest, p) => (p.starts_on > latest.starts_on ? p : latest));
}

/** Метка «стажёр» в списке: у человека прямо сейчас идёт практика. */
export function isIntern(periods: EmploymentPeriod[]): boolean {
  return currentPeriod(periods)?.kind === "internship";
}

/**
 * Каким днём закрыть стажировку, когда человека переводят на контракт.
 *
 * По смыслу это день перед началом контракта: два открытых периода подряд
 * означали бы, что человек в один день и стажёр, и контрактник.
 *
 * Но не раньше начала самой стажировки. Перевод в тот же день, когда её завели,
 * — обычное дело: человека оформили утром, к обеду решили брать. «День раньше»
 * дал бы период, который кончился до того, как начался, и база такую строку не
 * примет — человек увидит отказ там, где сделал всё правильно.
 */
export function internshipEndFor(
  contractStartsOn: string,
  internshipStartsOn: string,
): string {
  const start = Date.parse(contractStartsOn);
  if (Number.isNaN(start)) return internshipStartsOn;
  const dayBefore = new Date(start - 86_400_000).toISOString().slice(0, 10);
  // Лексикографическое сравнение дат YYYY-MM-DD совпадает с календарным.
  return dayBefore < internshipStartsOn ? internshipStartsOn : dayBefore;
}

/**
 * Можно ли вообще переводить: контракт не начинается раньше стажировки.
 *
 * Такое приходит, когда стажировку завели будущим числом, а перевод делают
 * сегодня. Подвинуть даты за человека нельзя — получится контракт, начавшийся
 * до стажировки, из которой его переводят, и кадровая история перестанет
 * читаться. Правильный ответ — объяснить и дать поправить дату.
 */
export function contractBeforeInternship(
  contractStartsOn: string,
  internshipStartsOn: string,
): boolean {
  return contractStartsOn < internshipStartsOn;
}
