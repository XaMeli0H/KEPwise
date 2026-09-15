// Подготовка картинок досье (спек § 7): уменьшение фото, эскиз SVG → PNG, проверка
// пути в хранилище, лимит фото и ограниченная параллельность загрузок.
// Чистые функции — без базы и хранилища, проверяются на настоящих буферах sharp.
import sharp from "sharp";
import type { ImageRequest } from "@/lib/reports/vehicle/context";
import { svgTextToPaths } from "@/lib/reports/render/text-paths";

/**
 * Больше фото в одно досье не вшиваем: «показано N из M». Эскизы и подписи не считаются.
 * Не поднимать между делом: все фото держатся в памяти до рендера PDF — на лимите это
 * ~60 MB уменьшенных JPEG плюс исходники в загрузке, в серверной функции Vercel.
 */
export const MAX_PHOTOS = 200;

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
