// GET /employees/<id>/photo?v=<версия> — фото сотрудника по постоянному адресу (25.10).
//
// Зачем: подписанная ссылка Storage при каждом рендере другая (в подписи время
// выдачи), и браузер качал фото людей заново при каждом открытии списка парка,
// сотрудников, карточки и карты — на телефоне это видно как «вплывающие» фото.
// Здесь адрес один и тот же, пока фото не сменили (версия `v` — имя файла,
// `lib/personnel/photo-href.ts`), и ответ кэшируется в браузере на сутки, только
// для этого человека (`private`). Сменили фото — новый адрес, старое из кэша не
// вернётся; `v` в поиске не участвует, отдаётся текущее фото.
//
// Гард: вошедший с компанией — участник (фото коллег видят все роли: список парка
// показывает водителя автопарку, чат — всем; решение владельца 17.10) или
// платформенный аккаунт в контексте компании (наблюдатель и так видит страницы).
// Файл — служебным ключом, но только путь из папки ИМЕННО этого сотрудника под
// локациями компании (`isCompanyEmployeePath`): после переезда человека фото лежит
// под старым депо.
import { NextResponse } from "next/server";
import { getSessionContext } from "@/lib/auth/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { companyOrgIdsOf } from "@/lib/personnel/sick-notes-server";
import { isCompanyEmployeePath } from "@/lib/personnel/employee-paths";
import { photoVersion } from "@/lib/personnel/photo-href";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Чем фото может быть на выходе; всё остальное отдаётся как JPEG, не исполняется. */
const RASTER_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
/**
 * Неделя в кэше устройства; адрес с версией (`?v=`) не меняется, пока не сменили фото, а
 * сменили — адрес другой, и новое фото видно сразу. До 11.11 были сутки: приложение на
 * телефоне каждое утро заново качало все лица, и список «собирался» на глазах.
 */
export const PHOTO_CACHE_CONTROL = "private, max-age=604800, immutable";

function none(status: number) {
  return new NextResponse(null, { status, headers: { "Cache-Control": "no-store" } });
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) return none(404);
  const session = await getSessionContext();
  if (!session?.organization) return none(401);
  if (!session.membership && !session.isPlatformAdmin) return none(403);

  const orgIds = await companyOrgIdsOf(session.organization);
  const admin = createAdminClient();
  const { data: row } = await admin
    .from("employees")
    .select("photo_path")
    .eq("id", id)
    .in("organization_id", orgIds)
    .maybeSingle();
  const path = (row?.photo_path as string | null | undefined) ?? null;
  if (!path || !isCompanyEmployeePath(path, orgIds, id, "employees")) return none(404);

  const etag = `"${photoVersion(path)}"`;
  if (request.headers.get("if-none-match") === etag) {
    return new NextResponse(null, { status: 304, headers: { ETag: etag, "Cache-Control": PHOTO_CACHE_CONTROL } });
  }
  const { data: blob, error } = await admin.storage.from(STORAGE_BUCKETS.documents).download(path);
  if (error || !blob) return none(404);
  // Байты, не Blob: тело из Blob под jsdom сериализуется строкой, а в Node едет как есть;
  // фото — обрезанный квадрат до ~100 КБ (photo-crop-client), буфер в памяти не страшен.
  // Тип — только из белого списка растровых: ответ идёт с домена сайта, и SVG или HTML под
  // видом фото стал бы скриптом в нашем origin (загрузка пропускает лишь JPEG, но это второй
  // слой). nosniff и CSP без источников — чтобы браузер не угадывал тип и ничего не исполнял.
  return new NextResponse(await blob.arrayBuffer(), {
    headers: {
      "Content-Type": RASTER_TYPES.has(blob.type) ? blob.type : "image/jpeg",
      "Content-Disposition": 'inline; filename="photo.jpg"',
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Cache-Control": PHOTO_CACHE_CONTROL,
      ETag: etag,
    },
  });
}
