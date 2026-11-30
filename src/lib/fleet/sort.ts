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

/**
 * Список «Автопарк»: машины с просроченным сервисом — в самом верху (решение
 * владельца 24.11). В парке из 60 машин красная метка «Просрочен сервис» терялась
 * посреди списка по госномеру — тот же довод, что у именинников в «Сотрудниках»
 * (`roster-order.ts`). Внутри обеих групп порядок входного списка сохраняется,
 * то есть по госномеру. Внесли ТО — метка гаснет, и машина сама возвращается на
 * своё место: порядок считается при каждой загрузке, нигде не хранится.
 */
export function liftServiceOverdue<T>(list: T[], overdue: (item: T) => boolean): T[] {
  const top: T[] = [];
  const rest: T[] = [];
  for (const item of list) (overdue(item) ? top : rest).push(item);
  return [...top, ...rest];
}

const ALPHA_NUM = new Intl.Collator("de", { numeric: true, sensitivity: "base" });

/**
 * Выбор машины в форме (штраф, 30.11, владелец): сначала буквы от А до Я, при
 * одинаковых буквах — число от 1 до 10000. «KW BL 26» < «KW BL 124E» < «KW BL 501»,
 * а «B-KEP 7» раньше «KW BL 1». Списку «Автопарк» по-прежнему `comparePlates`.
 */
export function comparePlatesAlpha(a: string | null | undefined, b: string | null | undefined): number {
  return ALPHA_NUM.compare(a ?? "", b ?? "");
}

/** Строка поиска по госномеру: «bl124» и «bl 124» оба находят «KW BL 124E». */
export function plateSearchText(plate: string): string {
  const lower = plate.toLowerCase();
  return `${lower} ${lower.replace(/[\s-]+/g, "")}`;
}
