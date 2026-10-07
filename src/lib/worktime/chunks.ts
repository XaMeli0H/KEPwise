// Таблица месяца рисуется кусками (month-board.tsx): строки делятся на куски по
// CHUNK_ROWS, полностью строится только кусок рядом с экраном, остальные — одна
// пустая строка-заглушка нужной высоты. Замер 07.10 на фирме в 323 человека: с
// каждой строкой (31 клетка-ссылка, липкие колонки) растёт цена композитинга —
// прокрутка 90 мс на кадр; при двух-трёх живых кусках время кадра не зависит от
// размера фирмы. Здесь — только чистая арифметика, без DOM.

/** Строк в куске. */
export const CHUNK_ROWS = 20;
/** Сколько кусков строится сразу (сервер и первый рендер клиента одинаковы). */
export const INITIAL_CHUNKS = 2;
/** Оценка высоты строки до первого замера, px: имя + табельный + отступы (замер — 42,7). */
export const ROW_ESTIMATE_PX = 43;

/** Режет строки на куски по `size` (последний — остаток). */
export function chunkRows<T>(rows: readonly T[], size: number): T[][] {
  if (size < 1) throw new Error("chunk size must be >= 1");
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
  return out;
}

/**
 * Высота заглушки: последний замер куска, пока его нет — оценка по числу строк.
 * Нулевой замер (таблица скрыта `display:none`, телефон) — не замер.
 */
export function placeholderHeight(measured: number | undefined, rowCount: number, rowEstimate: number): number {
  if (measured !== undefined && Number.isFinite(measured) && measured > 0) return measured;
  return rowCount * rowEstimate;
}

/** Ключ куска для кэша высот: первый сотрудник + длина (фильтр меняет состав). */
export function chunkKey(firstId: string | undefined, length: number): string {
  return `${firstId ?? ""}:${length}`;
}
