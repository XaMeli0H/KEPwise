// Шрифт отчётов: Noto Sans + Noto Sans Symbols (OFL, текст лицензии — fonts/OFL.txt). Встроенные шрифты
// PDF не знают кириллицы и диакритики ro/tr/pl — поэтому свой TTF (спайк, задача 1).
import path from "node:path";
import React from "react";
import { Document, Font, Page, Text, renderToBuffer } from "@react-pdf/renderer";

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

/**
 * Все буквы шести языков и знаки — в обоих начертаниях, с основных к составным.
 * Латиница первой: из неё собраны «Ä», «Ș», «Ł», а кириллическая «Т» в Noto —
 * составной глиф поверх латинской «T».
 */
const WARM_TEXT =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789 " +
  ".,;:!?()[]{}/\\-–—_'\"«»„“”‚‘’·•…%&@#*+=<>|~^$€№§°×✓✗ " +
  "ÄÖÜäöüß ĂÂÎȘȚăâîșțŞŢşţ ÇĞİıÖŞÜçğöşü ĄĆĘŁŃÓŚŹŻąćęłńóśźż ÉÈÊËÀÁÍÓÚÑéèêëàáíóúñ " +
  "АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯабвгдеёжзийклмнопрстуфхцчшщъыьэюя";

let warmed: Promise<void> | null = null;

/**
 * Регистрация + прогрев: вызывать перед КАЖДЫМ рендером отчёта (02.10).
 *
 * Шрифт у процесса общий, а fontkit кэширует глифы. Если латинская «T» впервые
 * попала в кэш как составная часть кириллической «Т» (при сборке подмножества
 * шрифта), она остаётся там без кода символа, и в СЛЕДУЮЩЕМ документе того же
 * процесса react-pdf её теряет: «Tourenplanung» печаталось «ourenplanung», если
 * перед ним собирался русский PDF. На Vercel тёплый инстанс собирает много
 * файлов подряд — значит, ломался бы каждый, кому не повезло с соседом.
 * Один пробный рендер всех букв заводит каждый глиф в кэш через его символ.
 */
export function prepareReportFonts(): Promise<void> {
  registerReportFonts();
  warmed ??= renderToBuffer(
    React.createElement(
      Document,
      null,
      React.createElement(
        Page,
        null,
        ...[400, 700].map((fontWeight) =>
          React.createElement(Text, { key: fontWeight, style: { fontFamily: REPORT_FONT_STACK, fontWeight } }, WARM_TEXT),
        ),
      ),
    ),
  ).then(
    () => undefined,
    (e) => {
      // Прогрев — страховка, а не условие: без него файл всё равно соберётся.
      warmed = null;
      console.error("[report fonts] warm-up failed:", e instanceof Error ? e.message : e);
    },
  );
  return warmed;
}
