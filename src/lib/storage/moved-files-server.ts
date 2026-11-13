// Файлы машины после переезда между локациями одной компании.
//
// `move_vehicle_to_location` переносит строки, а файлы остаются под префиксом старой
// локации. С миграции 287 файл читает тот, у кого модуль есть в локации ИЗ ПУТИ, а у
// человека право может быть только в новой: строку он видит (она уже в его локации),
// а ссылка на файл молча не подписывается, и подпись в пересобранном отчёте пропадает.
//
// Поэтому: сначала ключом человека; то, что не далось и лежит под ДРУГОЙ локацией
// своей компании, — сервисным ключом. Так же роуты отчётов читают снимки актов.
//
// Право на файл здесь выводится из права на строку, поэтому два условия обязательны:
//   • вызывать только после гарда страницы и только с путями из строк, прочитанных под
//     RLS в текущей локации;
//   • `allowed` сверяет ФОРМУ пути с сущностью этой страницы (`<локация>/<id машины>/…`).
//     Путь в строке — обычный текст, и держатель права записи может вписать туда чужую
//     папку той же компании (больничные, страховки); без сверки формы сервисный ключ
//     отдал бы её. Это не теория: у `vehicle_documents.file_path` нет ограничения в базе.

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isCompanyStoragePath } from "@/lib/storage/company-path";

interface CompanyScope {
  organization: { id: string } | null;
  depots: { id: string }[];
  company?: { id: string } | null;
}

/** Сегменты пути без первого (локации): `["<id машины>", "<файл>"]`. */
export type PathShape = (rest: string[]) => boolean;

/** Остальные локации своей компании — под их префиксом лежат файлы после переезда. */
export function siblingOrgIds(session: CompanyScope): string[] {
  const own = session.organization?.id;
  const all = [...session.depots.map((d) => d.id), ...(session.company?.id ? [session.company.id] : [])];
  return [...new Set(all)].filter((id) => id && id !== own);
}

/** Можно ли путь читать сервисным ключом: другая локация своей компании и форма сущности. */
export function movedPathAllowed(path: string, siblings: string[], allowed: PathShape): boolean {
  return isCompanyStoragePath(path, siblings) && allowed(path.split("/").slice(1));
}

/** Подписанные ссылки на пакет путей; ключ карты — путь. Чего нет в карте — не подписалось. */
export async function signCompanyFiles(
  session: CompanyScope,
  bucket: string,
  paths: string[],
  allowed: PathShape,
  expiresInSeconds = 3600,
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const unique = [...new Set(paths.filter(Boolean))];
  if (!unique.length) return map;
  const supabase = await createClient();
  const { data } = await supabase.storage.from(bucket).createSignedUrls(unique, expiresInSeconds);
  for (const item of data ?? []) if (item.path && item.signedUrl) map.set(item.path, item.signedUrl);

  const siblings = siblingOrgIds(session);
  const moved = unique.filter((p) => !map.has(p) && movedPathAllowed(p, siblings, allowed));
  if (!moved.length) return map;
  try {
    const { data: more } = await createAdminClient().storage.from(bucket).createSignedUrls(moved, expiresInSeconds);
    for (const item of more ?? []) if (item.path && item.signedUrl) map.set(item.path, item.signedUrl);
  } catch (e) {
    console.error("[storage] moved files via service key failed:", e instanceof Error ? e.message : e);
  }
  return map;
}

/** Один файл целиком (для вшивания в отчёт); null — нет файла или нет права. */
export async function downloadCompanyFile(
  session: CompanyScope,
  bucket: string,
  path: string,
  allowed: PathShape,
): Promise<Blob | null> {
  const supabase = await createClient();
  const { data: own } = await supabase.storage.from(bucket).download(path);
  if (own) return own;
  if (!movedPathAllowed(path, siblingOrgIds(session), allowed)) return null;
  try {
    const { data } = await createAdminClient().storage.from(bucket).download(path);
    return data ?? null;
  } catch (e) {
    console.error("[storage] moved file via service key failed:", e instanceof Error ? e.message : e);
    return null;
  }
}
