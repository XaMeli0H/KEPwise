// src/lib/briefings/annex-server.ts — приложения «Anlage N» к Nachweis: сканы
// бумажных подписей в полный лист в конце PDF (решение владельца 05.10,
// спек docs/superpowers/specs/2026-10-05-briefing-paper-annex-design.md).
//
// Раньше фото листа ужималось в клетку подписи — серое пятно, а PDF-скан и
// общий лист не печатались вовсе («покажи отдельно»). Теперь в клетке ссылка
// «→ Anlage N», а сам лист — здесь, читаемым, с шапкой: чья подпись, когда
// загружен скан, SHA-256 исходного файла и Dok-ID выгрузки.
//
// Основной документ рисует react-pdf (`renderPdf`), приложения — pdf-lib после
// него: PDF-скан вклеивается страницами как есть (векторно, без пересъёмки), а
// react-pdf встраивать PDF не умеет. Отсюда и отдельный счёт страниц
// («Anlage N · Blatt k von m») — обычная практика немецких документов.
//
// Чистые части (`planAnnexes`, `wrapText`) без базы и хранилища — тестируются
// на месте; `prepareScanImage` и `appendAnnexes` работают с настоящими
// буферами sharp/pdf-lib.
import { isPaperSignaturePath } from "./paper-scan";
import fs from "node:fs/promises";
import path from "node:path";
import * as fontkit from "fontkit";
import sharp from "sharp";
import { assertRasterBytes } from "@/lib/storage/raster-bytes";
import { PDFDocument, degrees, rgb, type PDFFont, type PDFPage } from "pdf-lib";

/**
 * Бюджет байтов приложений в одной выгрузке — как у фото досье: готовый PDF
 * кладётся в бакет report-exports, а там лимит загрузки 50 МБ (150). Приложение,
 * которое вывело бы сумму за бюджет, получает страницу «liegt im System und wird
 * gesondert vorgelegt» — выгрузка не падает целиком из-за сорока PDF-сканов.
 */
export const MAX_ANNEX_BYTES = 35 * 1024 * 1024;

/** Фото для приложения: длинная сторона — столько, чтобы мелкий шрифт бланка читался. */
const SCAN_LONG_SIDE = 2000;

// ── План: какие файлы, под какими номерами ──────────────────────────────────

export interface AnnexRow {
  id: string;
  employee_name: string;
  employee_code: string | null;
  status: string;
  signature_path: string | null;
}

export interface AnnexPlanItem<R extends AnnexRow = AnnexRow> {
  no: number;
  /** Ключ склейки: SHA-256 файла, а если файл не скачался — путь. */
  key: string;
  /** Путь, по которому лежит файл (первый из одинаковых). */
  path: string;
  /** Живые строки с этого файла — в порядке ведомости. */
  people: R[];
  /** Отменённые строки, ссылавшиеся на тот же файл: «(widerrufen)» в шапке. */
  revoked: R[];
}

/**
 * Нумерация приложений: по порядку ведомости (`ordered` — уже отсортированные
 * живые строки), один номер на ФАЙЛ. Одинаковые файлы склеиваются по SHA-256:
 * до 200 (28.09) общий лист грузили на каждого человека отдельно, и сорок копий
 * одной страницы были бы сорока приложениями. Общий лист (один путь у многих)
 * склеивается тем же правилом.
 *
 * `keyOf(path)` — ключ склейки (хеш скачанного файла или сам путь).
 */
export function planAnnexes<R extends AnnexRow>(
  ordered: R[],
  voided: R[],
  keyOf: (path: string) => string,
): { items: AnnexPlanItem<R>[]; byParticipant: Map<string, number> } {
  const items: AnnexPlanItem<R>[] = [];
  const byKey = new Map<string, AnnexPlanItem<R>>();
  const byParticipant = new Map<string, number>();
  for (const row of ordered) {
    // Фото только подписи (13.10) стоит в клетке ведомости — приложения у него нет.
    if (row.status !== "paper" || !row.signature_path || isPaperSignaturePath(row.signature_path)) continue;
    const key = keyOf(row.signature_path);
    let item = byKey.get(key);
    if (!item) {
      item = { no: items.length + 1, key, path: row.signature_path, people: [], revoked: [] };
      items.push(item);
      byKey.set(key, item);
    }
    item.people.push(row);
    byParticipant.set(row.id, item.no);
  }
  // Отменённая подпись на том же листе: на скане она есть, и без пометки
  // проверяющий увидел бы подпись, которую документ ничем не объясняет.
  // Отменённая строка со СВОИМ файлом приложения не получает — файл ей больше
  // не доказательство.
  for (const row of voided) {
    if (!row.signature_path) continue;
    const item = byKey.get(keyOf(row.signature_path));
    if (item && !item.revoked.some((r) => r.id === row.id)) item.revoked.push(row);
  }
  return { items, byParticipant };
}

// ── Подготовка содержимого ──────────────────────────────────────────────────

export type AnnexContent =
  | { kind: "image"; data: Buffer; width: number; height: number }
  | { kind: "pdf"; data: Buffer }
  /** Файла нет в документе: текст объясняет почему. */
  | { kind: "text"; text: string };

/**
 * Фото листа для приложения — только для показа, файл в хранилище не меняется:
 * поворот по EXIF, прозрачность на белом (иначе PNG со скриншота становится
 * чёрным листом), длинная сторона до 2000 px, растяжение яркости — бумага
 * белая, просвечивающая соседняя страница гаснет. Цвет СОХРАНЯЕТСЯ: синие
 * чернила на копии отличают оригинал от ксерокопии.
 */
export async function prepareScanImage(input: Buffer): Promise<{ data: Buffer; width: number; height: number }> {
  assertRasterBytes(input); // файл от человека: только растровый формат (raster-bytes.ts)
  const { data, info } = await sharp(input)
    .rotate()
    .flatten({ background: "#ffffff" })
    .resize(SCAN_LONG_SIDE, SCAN_LONG_SIDE, { fit: "inside", withoutEnlargement: true })
    .normalise({ lower: 1, upper: 75 })
    .jpeg({ quality: 80, mozjpeg: true })
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

/**
 * Разбирается ли PDF так, чтобы его страницы можно было вклеить. Зашифрованный
 * (`EncryptedPDFError`) и битый — нет. `ignoreEncryption` НЕ ставим: с ним
 * pdf-lib молча вклеивает пустые страницы — документ выглядел бы полным.
 */
export async function isReadablePdf(bytes: Uint8Array): Promise<boolean> {
  try {
    const pages = (await PDFDocument.load(bytes, { updateMetadata: false })).getPages();
    // Пустая страница (без потока содержимого) — не повод отвергать файл:
    // при вклейке она станет пустой рамкой. Нужна хоть одна настоящая.
    return pages.some((p) => p.node.Contents() !== undefined);
  } catch {
    return false;
  }
}

// ── Вклейка ─────────────────────────────────────────────────────────────────

export interface AnnexPage {
  no: number;
  /** Заголовок «Anlage N · Papierunterschrift» — уже переведён. */
  title: string;
  /** Строки шапки: инструктаж, кто, когда загружен, хеш, Dok-ID — переведены. */
  lines: string[];
  /** Строка тревоги над шапкой (аннулированная ведомость) — красным. */
  alert?: string | null;
  /** Пояснение мелким серым: что сделано с файлом, где оригинал. */
  note: string;
  content: AnnexContent;
  /** «Anlage {n} · Blatt {k} von {m}» — шаблон с подставленным {n}. */
  footerRight: (k: number, m: number) => string;
  footerLeft: string;
}

const A4: [number, number] = [595.28, 841.89];
/** Поля и колонтитул — как у react-pdf отчёта (pdf.tsx: MARGIN_X 42, footer bottom 26). */
const MARGIN_X = 42;
const TOP = 32;
const FOOTER_Y = 26;
const C = {
  ink: rgb(0.059, 0.09, 0.165),
  muted: rgb(0.357, 0.392, 0.471),
  accent: rgb(0.145, 0.388, 0.922),
  alert: rgb(0.725, 0.11, 0.11),
  rule: rgb(0.91, 0.925, 0.953),
  frame: rgb(0.89, 0.91, 0.94),
};

/** Перенос по словам в заданную ширину; длиннее `maxLines` — обрезка с «…». */
export function wrapText(
  text: string,
  width: number,
  measure: (s: string) => number,
  maxLines = Infinity,
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (measure(next) <= width || !line) {
      line = next;
      continue;
    }
    lines.push(line);
    line = word;
  }
  if (line) lines.push(line);
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  let last = kept[maxLines - 1];
  while (last.length > 1 && measure(`${last} …`) > width) last = last.slice(0, -1).trimEnd();
  kept[maxLines - 1] = `${last} …`;
  return kept;
}

let fontBytes: Promise<Buffer> | null = null;
function reportFontBytes(): Promise<Buffer> {
  fontBytes ??= fs.readFile(path.join(process.cwd(), "src/lib/reports/render/fonts/NotoSans-Regular.ttf"));
  return fontBytes;
}

interface PageCtx {
  page: PDFPage;
  font: PDFFont;
  annex: AnnexPage;
}

/** Шапка страницы приложения; возвращает y, ниже которого свободно для скана. */
function drawHeader({ page, font, annex }: PageCtx): number {
  const { width, height } = page.getSize();
  const textW = width - 2 * MARGIN_X;
  let y = height - TOP - 10;
  const put = (text: string, size: number, color = C.muted, maxLines = Infinity) => {
    for (const line of wrapText(text, textW, (s) => font.widthOfTextAtSize(s, size), maxLines)) {
      page.drawText(line, { x: MARGIN_X, y, size, font, color });
      y -= size * 1.45;
    }
  };
  if (annex.alert) put(annex.alert, 8.5, C.alert);
  put(annex.title.toLocaleUpperCase(), 9.5, C.accent);
  y -= 3;
  // Имена листа на 40 человек — не больше трёх строк: полный состав и так
  // в ведомости, а скан должен остаться крупным.
  for (const line of annex.lines) put(line, 8, C.ink, 3);
  y -= 1;
  if (annex.note) put(annex.note, 7, C.muted);
  y += 4;
  page.drawLine({ start: { x: MARGIN_X, y }, end: { x: width - MARGIN_X, y }, thickness: 0.75, color: C.rule });
  return y - 10;
}

function drawFooter({ page, font, annex }: PageCtx, k: number, m: number) {
  const { width } = page.getSize();
  const y = FOOTER_Y + 12;
  page.drawLine({ start: { x: MARGIN_X, y: y + 5 }, end: { x: width - MARGIN_X, y: y + 5 }, thickness: 0.75, color: C.rule });
  const size = 7;
  const right = annex.footerRight(k, m);
  const rightW = font.widthOfTextAtSize(right, size);
  const leftLines = wrapText(annex.footerLeft, width - 2 * MARGIN_X - rightW - 16, (s) => font.widthOfTextAtSize(s, size), 1);
  page.drawText(leftLines[0] ?? "", { x: MARGIN_X, y: y - 4, size, font, color: C.muted });
  page.drawText(right, { x: width - MARGIN_X - rightW, y: y - 4, size, font, color: C.muted });
}

/** Свободный прямоугольник под сканом. */
function bodyBox(page: PDFPage, top: number) {
  const { width } = page.getSize();
  const bottom = FOOTER_Y + 30;
  return { x: MARGIN_X, y: bottom, w: width - 2 * MARGIN_X, h: Math.max(top - bottom, 50) };
}

/** Вписать w×h в коробку с сохранением пропорций, по центру сверху. */
function fit(w: number, h: number, box: { x: number; y: number; w: number; h: number }) {
  const s = Math.min(box.w / w, box.h / h);
  const dw = w * s;
  const dh = h * s;
  return { x: box.x + (box.w - dw) / 2, y: box.y + box.h - dh, w: dw, h: dh, s };
}

function drawFrame(page: PDFPage, r: { x: number; y: number; w: number; h: number }) {
  page.drawRectangle({ x: r.x, y: r.y, width: r.w, height: r.h, borderColor: C.frame, borderWidth: 0.75 });
}

/**
 * Приклеить приложения к готовому PDF документа. Порядок — по номерам.
 * Сбой одного приложения (PDF, который pdf-lib всё же не съел) не роняет
 * выгрузку: на его месте страница с шапкой и текстом `fallbackText`.
 */
export async function appendAnnexes(main: Buffer, annexes: AnnexPage[], fallbackText: string): Promise<Buffer> {
  if (annexes.length === 0) return main;
  const out = await PDFDocument.load(main, { updateMetadata: false });
  out.registerFontkit(fontkit as unknown as Parameters<PDFDocument["registerFontkit"]>[0]);
  // Шрифт целиком: подмножество в связке pdf-lib + fontkit 2 падает
  // («subset.encodeStream is not a function»). ~300 КБ на документ, только
  // когда приложения есть.
  const font = await out.embedFont(await reportFontBytes(), { subset: false });

  for (const annex of [...annexes].sort((a, b) => a.no - b.no)) {
    const content = annex.content;
    if (content.kind === "pdf") {
      // Битый файл pdf-lib иногда «загружает» без исключения, а падает уже на
      // каталоге страниц — поэтому и страницы читаем внутри try.
      let srcPages: PDFPage[] = [];
      try {
        srcPages = (await PDFDocument.load(content.data, { updateMetadata: false })).getPages();
      } catch {
        srcPages = [];
      }
      // Страницу без потока содержимого pdf-lib вклеить не может, и падает он
      // не здесь, а на `save()` — когда вклейка уже не отменяется. Такие
      // (пустые) страницы не вклеиваем, на их месте — пустая рамка; файл, где
      // нет ни одной настоящей, идёт на страницу-объяснение.
      const withContent = srcPages.filter((p) => p.node.Contents() !== undefined);
      const embeddedList = withContent.length > 0 ? await out.embedPages(withContent).catch(() => null) : null;
      if (embeddedList) {
        const embeddedOf = new Map(withContent.map((p, i) => [p, embeddedList[i]]));
        const m = srcPages.length;
        srcPages.forEach((src, i) => {
          const ep = embeddedOf.get(src);
          const { width: sw, height: sh } = ep ?? src.getSize();
          const angle = ((src.getRotation().angle % 360) + 360) % 360;
          const turned = angle === 90 || angle === 270;
          // Как страница выглядит в просмотрщике — с учётом /Rotate.
          const vw = turned ? sh : sw;
          const vh = turned ? sw : sh;
          const page = out.addPage(vw > vh ? [A4[1], A4[0]] : A4);
          const ctx = { page, font, annex };
          const r = fit(vw, vh, bodyBox(page, drawHeader(ctx)));
          if (ep) {
            // /Rotate в PDF — по часовой; drawPage вращает против часовой вокруг
            // своей точки привязки, поэтому точку сдвигаем в нужный угол рамки.
            const at =
              angle === 90
                ? { x: r.x, y: r.y + r.h, rotate: degrees(-90) }
                : angle === 180
                  ? { x: r.x + r.w, y: r.y + r.h, rotate: degrees(180) }
                  : angle === 270
                    ? { x: r.x + r.w, y: r.y, rotate: degrees(90) }
                    : { x: r.x, y: r.y, rotate: degrees(0) };
            page.drawPage(ep, { x: at.x, y: at.y, xScale: r.s, yScale: r.s, rotate: at.rotate });
          }
          drawFrame(page, r);
          drawFooter(ctx, i + 1, m);
        });
        continue;
      }
    }
    const page = out.addPage(content.kind === "image" && content.width > content.height ? [A4[1], A4[0]] : A4);
    const ctx = { page, font, annex };
    const box = bodyBox(page, drawHeader(ctx));
    if (content.kind === "image") {
      const img = await out.embedJpg(content.data);
      const r = fit(img.width, img.height, box);
      page.drawImage(img, { x: r.x, y: r.y, width: r.w, height: r.h });
      drawFrame(page, r);
    } else {
      const text = content.kind === "text" ? content.text : fallbackText;
      const size = 9;
      let y = box.y + box.h - 14;
      for (const line of wrapText(text, box.w - 24, (s) => font.widthOfTextAtSize(s, size))) {
        page.drawText(line, { x: box.x + 12, y, size, font, color: C.muted });
        y -= size * 1.5;
      }
      drawFrame(page, { x: box.x, y: y - 6, w: box.w, h: box.y + box.h - y + 6 });
    }
    drawFooter(ctx, 1, 1);
  }
  return Buffer.from(await out.save());
}
