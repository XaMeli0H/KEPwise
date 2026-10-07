// QR-код наклейки «Инвентаря» (спек 11): матрица `uqr` одним SVG-путём.
//
// Внутри короткая ссылка `<АДРЕС САЙТА>/I/<КОД>` (235) без секрета — права проверяет
// сам экран `/i/[id]`; наклейки со старой ссылкой `/i/<uuid>` он открывает и дальше.
// Путь без тихой зоны: поля вокруг кода ставит наклейка (4 модуля).
// Чистый модуль: работает и на сервере (PDF), и в браузере.
import { encode } from "uqr";
import { siteUrl } from "@/lib/site";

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
 *
 * `version` — ровно эта версия, а коррекция — самая высокая, что в неё помещается (не ниже M,
 * `boostEcc`). Это касается всех лент P-touch (tape-layout.ts, `tapeQrSpec`): на лентах с
 * версией 2 уровень поднимается с M до Q (до 25 % кода), а на 12 мм / 180 dpi свободная высота
 * полосы уходит в версию 4 с уровнем H (до 30 %) — модуль крупнее там не сделать. Без
 * `version` — прежний код (уровень M): карточка вещи и лист A4.
 */
export function qrPath(text: string, opts?: { version?: number }): { size: number; d: string } {
  const v = opts?.version;
  const { data, size } =
    v === undefined
      ? encode(text, { ecc: "M", border: 0 })
      : encode(text, { ecc: "M", boostEcc: true, minVersion: v, maxVersion: v, border: 0 });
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
