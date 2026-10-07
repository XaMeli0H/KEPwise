// Ссылка-действие в подсказке или пустом состоянии — «таблетка», а не синий подчёркнутый
// текст (владелец 07.10: подчёркнутые ссылки в топливе выглядели «по-колхозному»). Тот же
// вид, что у фильтров-таблеток в автопарке и у сотрудников (bg-accent/10), только без
// рамки: рамка там значит «выбрано», здесь выбора нет. Высота 32 px — палец попадает и в
// мелкой строке подсказки.
export function actionChipClasses(className = ""): string {
  return `inline-flex min-h-8 items-center gap-1 whitespace-nowrap rounded-full bg-accent/10 px-3 text-xs font-medium text-accent no-underline transition-colors hover:bg-accent/20 active:bg-accent/25 focus-visible:outline-2 focus-visible:outline-accent ${className}`;
}

/** Ряд таблеток под текстом подсказки: отдельной строкой, а не хвостом фразы. */
export const ACTION_ROW = "mt-2 flex flex-wrap gap-1.5";
