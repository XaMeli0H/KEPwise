// Граница служебного ключа для файлов сотрудника: сканы Krankenschein (186),
// документы и фото (ночной аудит 27.09).
//
// После переезда человека в другое депо (move_employee_to_location) его строки
// уезжают в новую организацию, а файл остаётся под префиксом СТАРОГО депо:
// `<старое депо>/<папка>/<сотрудник>/…`. Политика бакета пускает только по
// первому сегменту пути — кадровик нового депо, у которого в старом нет
// членства, ссылки бы не получил, а удаление документа падало бы отказом.
// Поэтому ссылки и удаление — служебным ключом, ТОЛЬКО после гарда вызывающего и
// ТОЛЬКО для путей формы `<локация этой компании>/<папка>/<этот сотрудник>/<одно имя>`
// (см. employee-paths.ts).
import "server-only";
import { cache } from "react";
import { createAdminClient } from "@/lib/supabase/admin";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import { isCompanyEmployeePath, type EmployeeFileFolder } from "@/lib/personnel/employee-paths";

type OrgLike = { id: string; parent_id?: string | null };

/** Локации компании организации (включая её саму). Сбой — только своя организация. */
// Запоминается на запрос (React cache): если локации компании меняются посреди запроса, ответ в нём устареет.
export function companyOrgIdsOf(org: OrgLike): Promise<string[]> {
  return companyOrgIdsCached(org.parent_id ?? org.id, org.id);
}

// Один запрос на запрос страницы (React cache): списки сотрудников и автопарка
// запускают его в своей волне, а подпись фото после волны берёт готовый ответ —
// без лишней ступени к базе (перф 16.10). Ключ — компания и своя организация:
// от второй зависит запасной ответ при сбое.
const companyOrgIdsCached = cache(async (companyId: string, orgId: string): Promise<string[]> => {
  try {
    const { data, error } = await createAdminClient().rpc("company_org_ids", { p_company: companyId });
    const ids = (data ?? []) as string[];
    if (error || !ids.length) return [orgId];
    return ids;
  } catch {
    return [orgId];
  }
});

/** Путь — скан ЭТОГО сотрудника под одной из локаций компании. */
export function isCompanySickNotePath(path: string, companyOrgIds: string[], employeeId: string): boolean {
  return isCompanyEmployeePath(path, companyOrgIds, employeeId, "sick-notes");
}

/**
 * Подписанные ссылки на файлы сотрудника в одной папке. Вызывающий обязан уже
 * проверить право на раздел и прочитать строки ПОЛЬЗОВАТЕЛЬСКИМ клиентом —
 * сюда приходят только их пути. Путь вне папки этого сотрудника в локациях
 * компании ссылки не получает.
 */
export async function employeeFileSignedUrls(
  org: OrgLike,
  employeeId: string,
  folder: EmployeeFileFolder,
  paths: string[],
): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  if (!paths.length) return out;
  const orgIds = await companyOrgIdsOf(org);
  const allowed = [...new Set(paths)].filter((p) => isCompanyEmployeePath(p, orgIds, employeeId, folder));
  if (!allowed.length) return out;
  try {
    const { data } = await createAdminClient()
      .storage.from(STORAGE_BUCKETS.documents)
      .createSignedUrls(allowed, 3600);
    for (const item of data ?? []) {
      if (item.path && item.signedUrl) out[item.path] = item.signedUrl;
    }
  } catch {
    // Без ключа — без ссылок: строка покажет файл, но не откроет.
  }
  return out;
}

/**
 * Подписанные ссылки на фото МНОГИХ сотрудников (списки штата, автопарк, карточка машины).
 * Фото после переезда человека лежит под папкой старой локации, и пользовательский клиент
 * (политика Storage по текущей локации) его не подписывал — в списках фото пропадало.
 * Подписывает служебный ключ, но только путь в папке `employees` ИМЕННО этого сотрудника
 * под локациями компании. Вызывающий обязан уже пройти гард страницы и прочитать строки
 * сотрудников ПОЛЬЗОВАТЕЛЬСКИМ клиентом — сюда приходят только их id и пути.
 */
export async function employeePhotoSignedUrls(
  org: OrgLike,
  rows: { id: string; photo_path: string | null | undefined }[],
  now: number = Date.now(),
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const withPhoto = rows.filter((r): r is { id: string; photo_path: string } => Boolean(r.photo_path));
  if (!withPhoto.length) return out;
  const orgIds = await companyOrgIdsOf(org);
  const allowed = [
    ...new Set(
      withPhoto.filter((r) => isCompanyEmployeePath(r.photo_path, orgIds, r.id, "employees")).map((r) => r.photo_path),
    ),
  ];
  if (!allowed.length) return out;
  // Сначала — из памяти процесса: ссылка, которой ещё жить дольше запаса,
  // отдаётся прежней (см. `PHOTO_URL_REUSE_MS`). Подписываем только недостающие.
  const missing: string[] = [];
  for (const path of allowed) {
    const cached = photoUrlCache.get(path);
    if (cached && cached.exp - now > PHOTO_URL_REUSE_MS) out.set(path, cached.url);
    else missing.push(path);
  }
  if (!missing.length) return out;
  try {
    const { data } = await createAdminClient()
      .storage.from(STORAGE_BUCKETS.documents)
      .createSignedUrls(missing, PHOTO_URL_TTL_S);
    for (const item of data ?? []) {
      if (item.path && item.signedUrl) {
        out.set(item.path, item.signedUrl);
        rememberPhotoUrl(item.path, item.signedUrl, now);
      }
    }
  } catch {
    // Без ключа — без фото: список покажет инициалы.
  }
  return out;
}

/** Срок подписи фото, секунд (как было: 60 минут). */
export const PHOTO_URL_TTL_S = 3600;
/** Ссылку отдаём из памяти, пока ей жить дольше этого запаса (15 минут). */
export const PHOTO_URL_REUSE_MS = 15 * 60_000;
/** Потолок записей в памяти: сверх него самые старые забываются. */
export const PHOTO_URL_CACHE_MAX = 5000;

// Подписанные ссылки на фото — в памяти процесса, по пути файла (T-3, 04.10).
// Колонка списка на ПК обновляется раз в 10 минут и при возврате на вкладку;
// новая подпись — новый URL, и браузер качал 60 фото заново при каждом
// обновлении (2–5 МБ впустую). Один и тот же URL между обновлениями браузер
// берёт из своего кэша. Память — ТОЛЬКО после проверки `isCompanyEmployeePath`
// (выше): путь, не прошедший гард, сюда не попадает, а ключ — путь файла, так
// что чужая фирма чужую ссылку не получит (её путь у неё гард не пропустит).
const photoUrlCache = new Map<string, { url: string; exp: number }>();

function rememberPhotoUrl(path: string, url: string, now: number) {
  // Map хранит порядок вставки: при переполнении забываем самые старые.
  photoUrlCache.delete(path);
  photoUrlCache.set(path, { url, exp: now + PHOTO_URL_TTL_S * 1000 });
  if (photoUrlCache.size > PHOTO_URL_CACHE_MAX) {
    for (const key of photoUrlCache.keys()) {
      photoUrlCache.delete(key);
      if (photoUrlCache.size <= PHOTO_URL_CACHE_MAX) break;
    }
  }
}

/**
 * Когда истекает самая ранняя из ссылок на эти пути — по памяти процесса (ссылки
 * из `employeePhotoSignedUrls` только что туда легли, свежие или прежние). Пути
 * без записи — с худшим сроком, какой могла отдать память (`PHOTO_URL_REUSE_MS`).
 * null — путей нет. Нужно экрану, который держит ссылки дольше одного рендера.
 */
export function photoUrlsExpireAt(paths: Iterable<string>, now: number = Date.now()): number | null {
  let min: number | null = null;
  for (const path of paths) {
    const exp = photoUrlCache.get(path)?.exp ?? now + PHOTO_URL_REUSE_MS;
    if (min === null || exp < min) min = exp;
  }
  return min;
}

/** Только для тестов: забыть все запомненные ссылки. */
export function resetPhotoUrlCacheForTests() {
  photoUrlCache.clear();
}

/**
 * Подписанные ссылки на сканы сотрудника. Вызывающий обязан уже проверить право
 * на больничные (hr|scheduling, не провайдер) и прочитать строки сканов
 * ПОЛЬЗОВАТЕЛЬСКИМ клиентом — сюда приходят только их пути.
 */
export async function sickNoteSignedUrls(
  org: OrgLike,
  employeeId: string,
  paths: string[],
): Promise<Record<string, string>> {
  return employeeFileSignedUrls(org, employeeId, "sick-notes", paths);
}

/**
 * Снять файлы сотрудника служебным ключом — только пути его папки под
 * локациями компании; остальные пропускаются и возвращаются в `skipped`.
 * Вызывающий обязан уже пройти свой гард.
 */
export async function removeEmployeeFiles(
  companyOrgIds: string[],
  employeeId: string,
  folder: EmployeeFileFolder,
  paths: string[],
): Promise<{ removed: string[]; skipped: string[]; error: string | null }> {
  const own = [...new Set(paths)].filter((p) => isCompanyEmployeePath(p, companyOrgIds, employeeId, folder));
  const skipped = paths.filter((p) => !own.includes(p));
  if (!own.length) return { removed: [], skipped, error: null };
  const { error } = await createAdminClient().storage.from(STORAGE_BUCKETS.documents).remove(own);
  return { removed: error ? [] : own, skipped, error: error?.message ?? null };
}
