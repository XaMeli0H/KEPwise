// События и состояния в периоде (спек досье § 6.1). Событие попадает, если его дата
// внутри; состояние (полис, документ, закрепление) — если его интервал пересекается
// с периодом. Иначе досье «на день ДТП» писало бы страховой «полиса нет».
// Вход — календарный день компании (YYYY-MM-DD): timestamptz переводит ctx.day, не эти функции.
export type ReportPeriod = { from: string | null; to: string | null };

const d = (v: string) => v.slice(0, 10);

export function eventInPeriod(date: string | null, p: ReportPeriod): boolean {
  if (!date) return false;
  const x = d(date);
  return (p.from === null || x >= p.from) && (p.to === null || x <= p.to);
}

export function stateIntersects(start: string | null, end: string | null, p: ReportPeriod): boolean {
  const s = start ? d(start) : null;
  const e = end ? d(end) : null;
  const startsBeforeEnd = p.to === null || s === null || s <= p.to;
  const endsAfterStart = p.from === null || e === null || e >= p.from;
  return startsBeforeEnd && endsAfterStart;
}

export function asOfDate(p: ReportPeriod, today: string): string {
  return p.to ?? today;
}
