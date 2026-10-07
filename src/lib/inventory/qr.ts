// QR-код наклейки «Инвентаря» (спек 11): матрица `uqr` одним SVG-путём.
//
// Внутри ссылка `<адрес сайта>/i/<uuid>` без секрета — права проверяет сам экран
// `/i/[id]`. Путь без тихой зоны: поля вокруг кода ставит наклейка (4 модуля).
// Чистый модуль: работает и на сервере (PDF), и в браузере.
import { encode } from "uqr";
import { siteUrl } from "@/lib/site";

/** Адрес экрана вещи — то, что читает камера телефона. */
export function itemUrl(id: string): string {
  return `${siteUrl.replace(/\/+$/, "")}/i/${id}`;
}

/** Код вещи — 8 знаков алфавита без 0/O/1/I; то же правило в SQL (миграция 235). */
export const QR_CODE_RE = /^[2-9A-HJ-NP-Z]{8}$/;

/** Код из ввода или пути: пробелы по краям срезаем, регистр не важен. null — не код. */
export function normalizeQrCode(v: string): string | null {
  const code = v.trim().toUpperCase();
  return QR_CODE_RE.test(code) ? code : null;
}

/**
 * Короткая ссылка для наклейки: `HTTPS://KEPWISE.DE/I/<код>` — вся заглавными, тогда `uqr`
 * кодирует её алфавитно-цифровым режимом и выходит версия 2 (25 модулей), а не 3 (29).
 */
export function itemShortUrl(code: string): string {
  return `${siteUrl.replace(/\/+$/, "")}/I/${code}`.toUpperCase();
}

/**
 * Матрица QR-кода в один путь SVG в координатах модулей (1 модуль = 1 единица):
 * на каждый ряд — серии подряд идущих тёмных модулей «M x y h<n> v1 h-<n> z».
 * Серии, а не по квадрату на модуль: в PDF наклеек их по 24–44 на лист.
 * Коррекция M (15 %): наклейку трут и царапают, а код остаётся короче версии 4.
 */
export function qrPath(text: string): { size: number; d: string } {
  const { data, size } = encode(text, { ecc: "M", border: 0 });
  let d = "";
  for (let y = 0; y < size; y++) {
    const row = data[y];
    let x = 0;
    while (x < size) {
      if (!row[x]) {
        x++;
        continue;
      }
      let end = x;
      while (end < size && row[end]) end++;
      d += `M${x} ${y}h${end - x}v1h-${end - x}z`;
      x = end;
    }
  }
  return { size, d };
}
