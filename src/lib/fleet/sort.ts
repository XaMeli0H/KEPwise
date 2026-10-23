// Сортировки по номеру парка больше нет (23.10): машины везде идут по госномеру.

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
