// Вложения досье (спек § 7): эскизы, фото, подписи. Вызывается ПОСЛЕ гарда, сервисным
// ключом — RLS хранилища обойдён, поэтому граница здесь: путь качается, только если
// начинается с id одной из локаций компании (isCompanyStoragePath).
// Не скачалось или не картинка — ключ уходит в failed, исключения нет: документ
// собирается дальше (рендер рисует плашку «фото недоступно»).
import { renderSketchSvg } from "@/lib/report/sketch-svg";
import type { ImageMap } from "@/lib/reports/document";
import { downscalePhoto, isCompanyStoragePath, mapLimit, MAX_PHOTO_BYTES, pickPhotos, signaturePng, svgToPng, takePhotosWithinBudget } from "@/lib/reports/image-prep";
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
    return { mime: "image/png", data: await svgToPng(renderSketchSvg(view, sketchMarks(marks, r.markIds), r.plate ?? null), SKETCH_WIDTH) };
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
 * Фото ограничены дважды: первые MAX_PHOTOS по порядку запросов, и из них — пока
 * уменьшенные JPEG укладываются в MAX_PHOTO_BYTES (FR1). shownPhotos — занятые слоты
 * (скачанные и отказавшие до границы бюджета); фото за границей в досье нет и в failed
 * их нет — пометка «показано N из M» покрывает их. Какие из слотов не скачались —
 * failedPhotos (и они же в failed).
 * `photoBytes` — только для тестов: подменяет бюджет.
 */
export async function loadDossierImages(
  db: AdminDb,
  companyOrgIds: string[],
  requests: ImageRequest[],
  marks: DamageMarkRow[],
  opts: { photoBytes?: number } = {},
): Promise<{ images: ImageMap; shownPhotos: number; totalPhotos: number; failed: string[]; failedPhotos: string[] }> {
  const { allowed, total } = pickPhotos(requests);
  // Эскизы и подписи идут все; фото сверх лимита не качаем вовсе. Сначала не-фото,
  // потом фото пачками: одновременно не больше DOWNLOAD_CONCURRENCY загрузок.
  const others = requests.filter((r) => r.kind !== "photo");
  const photos = requests.filter((r) => r.kind === "photo" && allowed.has(r.key));
  const loadedOthers = await mapLimit(others, DOWNLOAD_CONCURRENCY, (r) => loadOne(db, companyOrgIds, r, marks));
  const { taken, overBudget } = await takePhotosWithinBudget(
    photos,
    DOWNLOAD_CONCURRENCY,
    opts.photoBytes ?? MAX_PHOTO_BYTES,
    (r) => loadOne(db, companyOrgIds, r, marks),
  );

  const outcome = new Map<string, LoadedImage | null>();
  others.forEach((r, i) => {
    const res = loadedOthers[i];
    outcome.set(r.key, res.ok ? res.value : null);
  });
  for (const p of taken) outcome.set(p.item.key, p.image);

  const images: ImageMap = {};
  const failed: string[] = [];
  const failedPhotos: string[] = [];
  // Порядок failed — как у запросов; фото вне лимита и вне бюджета сюда не попадают.
  for (const r of requests) {
    if (!outcome.has(r.key)) continue;
    const img = outcome.get(r.key);
    if (img) images[r.key] = img;
    else {
      failed.push(r.key);
      if (r.kind === "photo") failedPhotos.push(r.key);
    }
  }
  // Диагностика «фото нет в досье»: без путей — только ключи и счётчики.
  if (failed.length) console.error("[dossier] attachments not loaded:", failed.length, failed.slice(0, 10).join(", "));
  if (overBudget) console.error("[dossier] photo byte budget reached:", taken.length, "of", total);
  return { images, shownPhotos: taken.length, totalPhotos: total, failed, failedPhotos };
}
