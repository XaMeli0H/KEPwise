// src/lib/fuel-audit/providers/hoyer-invoice-text.ts — текстовый слой счёта.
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

/** Координаты у чисел плавают на десятые — округляем, иначе строка распадётся. */
const roundY = (v: number) => Math.round(v * 2) / 2;
const roundX = (v: number) => Math.round(v * 10) / 10;

export async function readInvoiceTextPages(buffer: Buffer): Promise<TextPage[]> {
  let doc;
  try {
    doc = await getDocument({
      data: new Uint8Array(buffer),
      // Никакого eval и никаких сетевых запросов за шрифтами: файл приходит
      // извне, и разбор не должен исполнять то, что в нём лежит.
      isEvalSupported: false,
      useSystemFonts: false,
    }).promise;
  } catch {
    throw new NoTextLayerError();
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
  if (cellsSeen === 0) throw new NoTextLayerError();
  return pages;
}
