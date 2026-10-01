// Числовая сортировка номеров парка: «2» < «10» (номера выдаёт БД по порядку
// добавления, миграция 063). Нечисловые значения — в конец по алфавиту.
export function compareFleetNumbers(a: string | null | undefined, b: string | null | undefined): number {
  const sa = (a ?? "").trim();
  const sb = (b ?? "").trim();
  const na = Number(sa);
  const nb = Number(sb);
  const aNum = sa !== "" && Number.isFinite(na);
  const bNum = sb !== "" && Number.isFinite(nb);
  if (aNum && bNum) return na - nb;
  if (aNum) return -1;
  if (bNum) return 1;
  return sa.localeCompare(sb);
}

/**
 * Сортировка по ЦИФРАМ госномера (решение владельца 01.10, список «Автопарк»):
 * «KW BL 10» < «KW BL 11» < «KW BL 200», и «B-KEP 7» раньше «KW BL 10» — по числу,
 * а не по буквам района. Число — последняя группа цифр (у электро бывает «…100E»).
 * Равные числа — по полному номеру; номер без цифр — в конец.
 */
export function comparePlates(a: string | null | undefined, b: string | null | undefined): number {
  const num = (p: string | null | undefined) => {
    const m = (p ?? "").match(/(\d+)(?!.*\d)/);
    return m ? Number(m[1]) : null;
  };
  const na = num(a);
  const nb = num(b);
  if (na !== null && nb !== null && na !== nb) return na - nb;
  if (na === null && nb !== null) return 1;
  if (nb === null && na !== null) return -1;
  return (a ?? "").localeCompare(b ?? "");
}
