// Вложения досье (спек § 7): эскизы, фото, подписи. Вызывается ПОСЛЕ гарда, сервисным
// ключом — RLS хранилища обойдён, поэтому граница здесь: путь качается, только если
// начинается с id одной из локаций компании (isCompanyStoragePath).
// Не скачалось или не картинка — ключ уходит в failed, исключения нет: документ
// собирается дальше (рендер рисует плашку «фото недоступно»).
import { renderSketchSvg } from "@/lib/report/sketch-svg";
import type { ImageMap } from "@/lib/reports/document";
import { downscalePhoto, isCompanyStoragePath, mapLimit, pickPhotos, signaturePng, svgToPng } from "@/lib/reports/image-prep";
import type { AdminDb } from "./collect-server";
import type { ImageRequest } from "./context";
import type { DamageMarkRow } from "./data";
import { asVehicleView, sketchMarks } from "./sketch-marks";

/** Одновременных загрузок из Storage: до 200 фото не ступенями, но и не залпом. */
const DOWNLOAD_CONCURRENCY = 6;
/** Ширина PNG эскиза в пикселях — с запасом для A4 при печати. */
const SKETCH_WIDTH = 900;

type LoadedImage = ImageMap[string];

async function loadOne(db: AdminDb, companyOrgIds: string[], r: ImageRequest, marks: DamageMarkRow[]): Promise<LoadedImage | null> {
  if (r.kind === "sketch") {
    const view = asVehicleView(r.view);
    if (!view) return null;
    return { mime: "image/png", data: await svgToPng(renderSketchSvg(view, sketchMarks(marks, r.markIds)), SKETCH_WIDTH) };
  }
  if (!isCompanyStoragePath(r.path, companyOrgIds)) return null;
  const { data, error } = await db.storage.from(r.bucket).download(r.path);
  if (error || !data) return null;
  const buf = Buffer.from(await data.arrayBuffer());
  return r.kind === "signature"
    ? { mime: "image/png", data: await signaturePng(buf) }
    : { mime: "image/jpeg", data: await downscalePhoto(buf) };
}

/**
 * `marks` — НЕотфильтрованный data.marks: номера меток на эскизе считаются по всем
 * меткам осмотра и должны совпасть с колонкой «№» таблицы повреждений.
 * shownPhotos — занятые слоты лимита (min(всего, MAX_PHOTOS)); какие из них не
 * скачались, отдельно — failedPhotos (и они же в failed).
 */
export async function loadDossierImages(
  db: AdminDb,
  companyOrgIds: string[],
  requests: ImageRequest[],
  marks: DamageMarkRow[],
): Promise<{ images: ImageMap; shownPhotos: number; totalPhotos: number; failed: string[]; failedPhotos: string[] }> {
  const { allowed, total } = pickPhotos(requests);
  // Фото сверх лимита не качаем вовсе; эскизы и подписи идут все.
  const todo = requests.filter((r) => r.kind !== "photo" || allowed.has(r.key));
  const loaded = await mapLimit(todo, DOWNLOAD_CONCURRENCY, (r) => loadOne(db, companyOrgIds, r, marks));

  const images: ImageMap = {};
  const failed: string[] = [];
  todo.forEach((r, i) => {
    const res = loaded[i];
    const img = res.ok ? res.value : null;
    if (img) images[r.key] = img;
    else failed.push(r.key);
  });
  // Диагностика «фото нет в досье»: без путей — только ключи.
  if (failed.length) console.error("[dossier] attachments not loaded:", failed.length, failed.slice(0, 10).join(", "));
  const failedPhotos = failed.filter((key) => allowed.has(key));
  return { images, shownPhotos: allowed.size, totalPhotos: total, failed, failedPhotos };
}
