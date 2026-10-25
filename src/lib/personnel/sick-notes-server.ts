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
import { employeePhotoHref } from "./photo-href";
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
 * Постоянные адреса фото сотрудников (25.10) — на смену подписанным ссылкам в
 * страницах: `/employees/<id>/photo?v=…` не меняется между рендерами и
 * экземплярами, и браузер держит фото в кэше сутки (маршрут
 * `employees/[id]/photo/route.ts`). До 25.10 страницы подписывали фото сами и
 * держали подписи в памяти процесса (T-3, 04.10) — на Vercel у каждого
 * экземпляра она своя, и фото всё равно качались заново. Сверка папки та же, что
 * у сканов (`employeeFileSignedUrls`): путь не этого сотрудника под локациями
 * компании адреса не получает — страница покажет инициалы, а не битую картинку.
 * Ключ ответа — путь файла.
 */
export async function employeePhotoHrefs(
  org: OrgLike,
  rows: { id: string; photo_path: string | null | undefined }[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const withPhoto = rows.filter((r): r is { id: string; photo_path: string } => Boolean(r.photo_path));
  if (!withPhoto.length) return out;
  const orgIds = await companyOrgIdsOf(org);
  for (const r of withPhoto) {
    if (isCompanyEmployeePath(r.photo_path, orgIds, r.id, "employees")) out.set(r.photo_path, employeePhotoHref(r.id, r.photo_path));
  }
  return out;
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
