// Порядок списка «Сотрудники» (решение владельца 01.10) — чистая логика.
//
// Самый верх — именинники, за ними годовщины (решение владельца 01.10, второе):
// поздравить человека важнее всего остального, и после импорта, когда онбординг
// не закрыт почти ни у кого, именинник иначе терялся в общей массе. Дальше —
// незаполненный онбординг: сначала стажёры (стажёр уже ездит в паре, и у него
// горит раньше всего), потом остальные. Ниже — все остальные.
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
  if (f.birthday) return 0;
  if (f.anniversary) return 1;
  if (f.onboardingOpen) return f.intern ? 2 : 3;
  return 4;
}

/** Стабильная сортировка по группам: алфавит внутри группы сохраняется. */
export function orderRoster<T>(list: T[], flags: (item: T) => RosterFlags): T[] {
  return list
    .map((item, i) => ({ item, i, r: rosterRank(flags(item)) }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.item);
}
