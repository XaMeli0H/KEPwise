// src/lib/pdf/text.ts — текстовый слой PDF.
//
// Единственное место, где мы имеем дело с PDF. Наружу отдаём строки,
// сгруппированные по вертикальной координате, и ячейки, упорядоченные по
// горизонтальной: дальше работает чистая логика без всякого знания о PDF.
//
// Версия pdfjs закреплена ТОЧНО: сегментация текстовых элементов от неё
// зависит, а на ней стоит разбор колонок.
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

export type TextCell = { x: number; s: string };
export type TextRow = { y: number; cells: TextCell[] };
export type TextPage = { page: number; rows: TextRow[] };

/** Скан, фотография, битый файл — читать нечего. Отказ, а не догадка. */
export class NoTextLayerError extends Error {
  constructor() {
    super("no_text_layer");
    this.name = "NoTextLayerError";
  }
}

/**
 * Файл вообще не открылся: повреждён, под паролем или подвёл сам читатель PDF
 * в этом окружении. Отдельный отказ от «в файле нет текста» — 23.09 прод отказал
 * человеку «это скан» на настоящем счёте, который локально разбирается целиком,
 * и слово «скан» увело разбирательство в сторону на полдня. Что именно случилось,
 * теперь видно и человеку, и в логе.
 */
export class PdfUnreadableError extends Error {
  constructor(readonly cause: unknown) {
    super("pdf_unreadable");
    this.name = "PdfUnreadableError";
  }
}

/** Координаты у чисел плавают на десятые — округляем, иначе строка распадётся. */
const roundY = (v: number) => Math.round(v * 2) / 2;
const roundX = (v: number) => Math.round(v * 10) / 10;


export async function readPdfTextPages(buffer: Buffer): Promise<TextPage[]> {
  let doc;
  try {
    doc = await getDocument({
      data: new Uint8Array(buffer),
      // Никакого eval и никаких сетевых запросов за шрифтами: файл приходит
      // извне, и разбор не должен исполнять то, что в нём лежит.
      isEvalSupported: false,
      useSystemFonts: false,
    }).promise;
  } catch (e) {
    // Причину НЕ глотаем: без неё прод говорит «это скан» на любой сбой читателя,
    // и в логе не остаётся ничего, чем можно чинить.
    console.error("[pdf-text] pdf open failed:", e instanceof Error ? `${e.name}: ${e.message}` : String(e));
    throw new PdfUnreadableError(e);
  }

  const pages: TextPage[] = [];
  let cellsSeen = 0;
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const byY = new Map<number, TextCell[]>();
    for (const item of content.items as { str?: string; transform?: number[] }[]) {
      const s = item.str?.trim();
      if (!s || !item.transform) continue;
      const y = roundY(item.transform[5]);
      const list = byY.get(y) ?? [];
      list.push({ x: roundX(item.transform[4]), s });
      byY.set(y, list);
      cellsSeen++;
    }
    const rows = [...byY.entries()]
      .sort((a, b) => b[0] - a[0])
      .map(([y, cells]) => ({ y, cells: cells.sort((a, b) => a.x - b.x) }));
    pages.push({ page: p, rows });
  }
  if (cellsSeen === 0) {
    console.error(`[pdf-text] no text layer: страниц ${doc.numPages}, текстовых элементов 0`);
    throw new NoTextLayerError();
  }
  return pages;
}

/** Строки страницы текстом: ячейки строки через один пробел, по порядку x. */
export function pageLines(page: TextPage): string[] {
  return page.rows.map((r) => r.cells.map((c) => c.s).join(" "));
}
