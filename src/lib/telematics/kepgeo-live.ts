// Живой опрос экрана KEPgeo (спек 2026-10-16 speed, § 5.5): чистая часть.
//
// Раньше опрос отдавал только отпечаток свежести, и на каждое новое от крона
// экран звал `router.refresh()` — полный рендер страницы с подписью фото раз в
// 30 с. Теперь опрос сам несёт позиции и статус, а полный рендер нужен лишь
// когда сменился СОСТАВ (машины, водители, фото — то, что без страницы не
// собрать: подписанные ссылки, список «без трекера») или подписанным ссылкам
// фото осталось жить меньше запаса. Без I/O — решения проверяются тестами.

import type { KepgeoStatus } from "./positions-query";
import type { MapPoint, MapVehicle } from "./map";

/**
 * Область, в которой собраны данные: одна активная организация или общий вид
 * «Все локации» (`session.scope.all`). Экран, собранный в одной области, ответ
 * из другой не показывает — это была бы чужая выборка.
 */
export type KepgeoLiveScope = "org" | "all";

/** Ответ `GET /api/kepgeo/live`. Фото — путём, без подписанных ссылок. */
export interface KepgeoLiveResponse {
  stamp: string;
  syncedAt: string | null;
  orgId: string;
  scope: KepgeoLiveScope;
  points: MapPoint[];
  status: KepgeoStatus;
  compositionSig: string;
}

/** Запас до истечения ссылок фото, после которого страница перерисовывается. */
export const PHOTO_REFRESH_MARGIN_MS = 10 * 60_000;

/**
 * Отпечаток состава карты: какие точки к каким машинам сшиты и почему нет,
 * какие машины в парке, кто за рулём, чьё фото. Позиции, скорость, телеметрия
 * и давность сюда не входят — их привозит опрос. Порядок строк не важен.
 */
export function compositionSig(
  points: readonly Pick<MapPoint, "externalId" | "vehicleId" | "unmatched" | "plate">[],
  fleet: readonly MapVehicle[],
): string {
  const p = points.map((x) => [x.externalId, x.vehicleId ?? "", x.unmatched ?? "", x.plate].join("\u001f")).sort();
  const f = fleet
    .map((v) => [v.id, v.plate_number, v.fleet_number ?? "", v.driver_name ?? "", v.driver_photo_path ?? "", v.is_archived ? 1 : 0].join("\u001f"))
    .sort();
  return `${points.length}.${fleet.length}.${fnv1a(`${p.join("\u001e")}\u001d${f.join("\u001e")}`)}`;
}

/** FNV-1a 32 бита, hex: короткий отпечаток для сравнения, не для защиты. */
function fnv1a(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/**
 * Нужен ли полный рендер страницы: сменился состав или ссылкам фото последнего
 * рендера жить меньше `PHOTO_REFRESH_MARGIN_MS`. `now` — часы сервера из ответа
 * опроса: срок ссылок тоже считал сервер.
 */
export function needsFullRefresh(
  prev: { compositionSig: string; photosExpireAt: number | null },
  next: { compositionSig: string },
  now: number,
): boolean {
  if (prev.compositionSig !== next.compositionSig) return true;
  return prev.photosExpireAt !== null && prev.photosExpireAt - now < PHOTO_REFRESH_MARGIN_MS;
}

/**
 * Точки опроса с фото последнего рендера: ссылка — по пути файла. Пути, которого
 * страница не подписала (гард папки не пропустил, подпись не удалась), метка
 * не получает вовсе — как на странице: путь и ссылка заданы вместе или оба пусты.
 */
export function withRenderedPhotos(points: readonly MapPoint[], rendered: readonly MapPoint[]): MapPoint[] {
  const urlByPath = new Map<string, string>();
  for (const r of rendered) if (r.driverPhotoPath && r.driverPhotoUrl) urlByPath.set(r.driverPhotoPath, r.driverPhotoUrl);
  return points.map((p) => {
    const url = p.driverPhotoPath ? urlByPath.get(p.driverPhotoPath) : undefined;
    return { ...p, driverPhotoPath: url ? p.driverPhotoPath : null, driverPhotoUrl: url ?? null };
  });
}
