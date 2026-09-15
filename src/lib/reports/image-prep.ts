// Подготовка картинок досье (спек § 7): уменьшение фото, эскиз SVG → PNG, проверка
// пути в хранилище, лимит фото и ограниченная параллельность загрузок.
// Чистые функции — без базы и хранилища, проверяются на настоящих буферах sharp.
import sharp from "sharp";
import type { ImageRequest } from "@/lib/reports/vehicle/context";
import { svgTextToPaths } from "@/lib/reports/render/text-paths";

/**
 * Больше фото в одно досье не вшиваем: «показано N из M». Эскизы и подписи не считаются.
 * Не поднимать между делом: все фото держатся в памяти до рендера PDF, в серверной
 * функции Vercel. Второй предел — байтовый (MAX_PHOTO_BYTES).
 */
export const MAX_PHOTOS = 200;

/**
 * Бюджет уменьшенных JPEG в одном досье. Готовый PDF кладётся в Storage, а лимит
 * загрузки там 50 MB (бакет report-exports, 150): 200 «тяжёлых» фото давали ~80 MB
 * и падали уже после журнала и рендера. 35 MB фото + эскизы, подписи и текст
 * оставляют запас. Фото сверх бюджета не вшиваются и считаются «не показанными».
 */
export const MAX_PHOTO_BYTES = 35 * 1024 * 1024;

/** Фото в досье: длинная сторона ≤ 1200 px, JPEG 70 % (спек § 7). rotate() — по EXIF. */
export async function downscalePhoto(input: Buffer): Promise<Buffer> {
  return sharp(input).rotate().resize(1200, 1200, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 70 }).toBuffer();
}

/**
 * SVG, который уходит в sharp: надписи (номера меток) — контурами глифов. В серверной
 * функции нет системных шрифтов, и librsvg нарисовал бы кружок без цифры (IS1).
 */
export function svgForRaster(svg: string): string {
  return svgTextToPaths(svg);
}

/** Эскиз фургона: готовый SVG из renderSketchSvg → PNG для PDF. */
export async function svgToPng(svg: string, width: number): Promise<Buffer> {
  return sharp(Buffer.from(svgForRaster(svg)), { density: 200 }).resize({ width }).png().toBuffer();
}

/**
 * Подпись → PNG. Файл подписи и так PNG, но PDF получает mime из загрузчика: прогон
 * через sharp гарантирует формат и отсекает то, что картинкой не является.
 */
export async function signaturePng(input: Buffer): Promise<Buffer> {
  return sharp(input).png().toBuffer();
}

/**
 * Граница загрузчика: сервисный ключ качает только путь вида `<id локации компании>/…`.
 * Файлы после переезда остаются под префиксом старой локации — поэтому список, а не
 * одна организация. Отказ: ведущий слэш, обратный слэш, пустой сегмент, `.`/`..`,
 * `?`/`#`/`%` (путь идёт в URL запроса к Storage) и управляющие символы.
 */
export function isCompanyStoragePath(path: string, companyOrgIds: string[]): boolean {
  if (typeof path !== "string" || path.length === 0 || path.length > 500) return false;
  if (path.startsWith("/") || /[\\?#%]/.test(path)) return false;
  for (const ch of path) {
    const code = ch.charCodeAt(0);
    if (code < 0x20 || code === 0x7f) return false;
  }
  const segments = path.split("/");
  if (segments.length < 2 || segments.some((s) => s === "" || s === "." || s === "..")) return false;
  return companyOrgIds.some((id) => id.length > 0 && segments[0] === id);
}

/** Первые MAX_PHOTOS фото по порядку запросов (фото повреждений и передач вместе). */
export function pickPhotos(requests: ImageRequest[]): { allowed: Set<string>; total: number } {
  const photos = requests.filter((r) => r.kind === "photo");
  return { allowed: new Set(photos.slice(0, MAX_PHOTOS).map((p) => p.key)), total: photos.length };
}

/**
 * map с не более чем `limit` задачами одновременно; результаты — в порядке входа.
 * Отказ fn не рвёт остальные задачи: на его месте — `{ ok: false, error }`.
 */
export async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<({ ok: true; value: R } | { ok: false; error: unknown })[]> {
  const results = new Array<{ ok: true; value: R } | { ok: false; error: unknown }>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      try {
        results[i] = { ok: true, value: await fn(items[i], i) };
      } catch (error) {
        results[i] = { ok: false, error };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return results;
}

/** Исход одного фото внутри бюджета: картинка или отказ загрузки (null). */
export type BudgetedPhoto<T, R> = { item: T; image: R | null };

/**
 * Фото по порядку запросов, пока уменьшенные JPEG укладываются в `budget` байт.
 * Качаем пачками по `concurrency` с сохранением порядка: решение о бюджете принимается
 * строго по порядку запросов, поэтому одно и то же досье всегда даёт один и тот же
 * набор фото, как бы ни легли сетевые задержки. Фото, которое перешагнуло бы бюджет,
 * не берётся, и дальше не берётся ни одно (иначе мелкие поздние фото «перепрыгивали»
 * бы крупные ранние); следующие пачки не качаются вовсе.
 * `taken` — обработанный префикс (картинка или отказ); всё после него — вне бюджета.
 * Отказ загрузки место в бюджете не занимает, но слот «показано» занимает, как раньше.
 */
export async function takePhotosWithinBudget<T, R extends { data: Buffer }>(
  items: T[],
  concurrency: number,
  budget: number,
  load: (item: T) => Promise<R | null>,
): Promise<{ taken: BudgetedPhoto<T, R>[]; bytes: number; overBudget: boolean }> {
  const taken: BudgetedPhoto<T, R>[] = [];
  let bytes = 0;
  const size = Math.max(1, concurrency);
  for (let start = 0; start < items.length; start += size) {
    const batch = items.slice(start, start + size);
    const results = await mapLimit(batch, size, load);
    for (let i = 0; i < batch.length; i++) {
      const res = results[i];
      const image = res.ok ? res.value : null;
      if (image) {
        if (bytes + image.data.length > budget) return { taken, bytes, overBudget: true };
        bytes += image.data.length;
      }
      taken.push({ item: batch[i], image });
    }
  }
  return { taken, bytes, overBudget: false };
}
