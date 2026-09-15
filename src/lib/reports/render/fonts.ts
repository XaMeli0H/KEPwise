// Шрифт отчётов: Noto Sans + Noto Sans Symbols (OFL, текст лицензии — fonts/OFL.txt). Встроенные шрифты
// PDF не знают кириллицы и диакритики ro/tr/pl — поэтому свой TTF (спайк, задача 1).
import path from "node:path";
import { Font } from "@react-pdf/renderer";

export const REPORT_FONT = "Report";
/** Запасной шрифт для знаков, которых нет в Noto Sans: «→» в передачах хронологии. */
export const REPORT_SYMBOLS = "ReportSymbols";
/** Стек для fontFamily: react-pdf берёт глиф из первого шрифта, где он есть. */
export const REPORT_FONT_STACK = [REPORT_FONT, REPORT_SYMBOLS];

// Регистрация — один раз на процесс: тёплый инстанс функции рендерит много досье.
let registered = false;

export function registerReportFonts(): void {
  if (registered) return;
  // На Vercel process.cwd() — корень проекта; попадание файлов в бандл функции
  // проверяется на прод-сборке в задаче маршрута (outputFileTracingIncludes).
  const dir = path.join(process.cwd(), "src/lib/reports/render/fonts");
  Font.register({
    family: REPORT_FONT,
    fonts: [
      { src: path.join(dir, "NotoSans-Regular.ttf"), fontWeight: 400 },
      { src: path.join(dir, "NotoSans-Bold.ttf"), fontWeight: 700 },
    ],
  });
  Font.register({ family: REPORT_SYMBOLS, src: path.join(dir, "NotoSansSymbols-Regular.ttf") });
  // Не рвать слова дефисами: VIN, номера и названия пунктов регламента печатаются как введены.
  Font.registerHyphenationCallback((word) => [word]);
  registered = true;
}
