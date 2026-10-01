// Порядок списка «Сотрудники» (решение владельца 01.10) — чистая логика.
//
// Наверху закреплены люди с незаполненным онбордингом: их надо довести до конца,
// и в общем алфавите они терялись. Среди них первыми — стажёры: стажёр уже
// ездит в паре, и незакрытый онбординг у него горит раньше всего. Дальше, как и
// раньше, именинники и годовщины (поздравить, пока не забыли), потом остальные.
// Внутри группы — порядок входного списка (он уже по алфавиту из базы).

export interface RosterFlags {
  /** Онбординг не заполнен: есть положенные пункты, и не все отмечены. */
  onboardingOpen: boolean;
  intern: boolean;
  birthday: boolean;
  anniversary: boolean;
}

/** Ранг группы: меньше — выше в списке. */
export function rosterRank(f: RosterFlags): number {
  if (f.onboardingOpen) return f.intern ? 0 : 1;
  if (f.birthday) return 2;
  if (f.anniversary) return 3;
  return 4;
}

/** Стабильная сортировка по группам: алфавит внутри группы сохраняется. */
export function orderRoster<T>(list: T[], flags: (item: T) => RosterFlags): T[] {
  return list
    .map((item, i) => ({ item, i, r: rosterRank(flags(item)) }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.item);
}
