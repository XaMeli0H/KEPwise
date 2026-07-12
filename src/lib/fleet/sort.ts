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
