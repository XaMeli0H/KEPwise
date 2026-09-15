// src/lib/fuel-audit/zip-size.ts — сумма распакованных размеров файлов в zip (xlsx — это zip).
// Защита от «zip-бомбы» ДО разбора ExcelJS: 15 КБ архива могут распаковаться в гигабайты памяти.
// Читаем только центральный каталог, без зависимостей (jszip у нас лишь транзитивный).
// Размеры берутся из каталога: архив, который врёт о размерах, ExcelJS (jszip) тоже распакует
// по-своему — это остаточный риск, лимит тела запроса 2 МБ его ограничивает.

/** Потолок распакованного содержимого выписки. Месячный Hoyer — сотни КБ. */
export const MAX_UNCOMPRESSED_BYTES = 30 * 1024 * 1024;

/**
 * Потолок самого файла: месячная выписка Hoyer ~15 КБ, а тело server action ограничено
 * 2 МБ (serverActions.bodySizeLimit в next.config). Живёт здесь, а не в «use server»-модуле,
 * чтобы экран загрузки проверил размер ДО отправки: иначе крупный файл падал бы безымянной
 * ошибкой сети вместо «файл больше 1,5 МБ». Меняешь число — меняй и текст fuelStatementTooBig.
 */
export const MAX_STATEMENT_BYTES = 1.5 * 1024 * 1024;

const EOCD_SIG = 0x06054b50;
const CDIR_SIG = 0x02014b50;
const EOCD_MIN = 22;
const MAX_COMMENT = 0xffff;

/**
 * Сумма распакованных размеров всех записей. `null` — не zip или каталог повреждён.
 * `Infinity` — zip64 (размеры за 4 ГБ или >65535 записей): выписке это не нужно, считаем сверхлимитом.
 */
export function zipUncompressedSize(buf: Uint8Array): number | null {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const len = buf.byteLength;
  if (len < EOCD_MIN) return null;

  let eocd = -1;
  const stop = Math.max(0, len - EOCD_MIN - MAX_COMMENT);
  for (let i = len - EOCD_MIN; i >= stop; i--) {
    if (view.getUint32(i, true) === EOCD_SIG) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;

  const entries = view.getUint16(eocd + 10, true);
  const cdSize = view.getUint32(eocd + 12, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  if (entries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) return Infinity;
  if (cdOffset + cdSize > eocd) return null;

  let total = 0;
  let pos = cdOffset;
  for (let n = 0; n < entries; n++) {
    if (pos + 46 > eocd || view.getUint32(pos, true) !== CDIR_SIG) return null;
    const size = view.getUint32(pos + 24, true);
    if (size === 0xffffffff) return Infinity;
    total += size;
    pos += 46 + view.getUint16(pos + 28, true) + view.getUint16(pos + 30, true) + view.getUint16(pos + 32, true);
  }
  return total;
}
