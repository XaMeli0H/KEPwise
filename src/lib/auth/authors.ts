import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Имена авторов записей по их user_id (profiles.full_name) с признаком сбоя чтения. Нужен
 * файлам: «—» вместо имени при упавшем чтении выглядит как «автора нет», а файл — полным.
 */
export async function authorNamesChecked(
  supabase: SupabaseClient,
  ids: (string | null | undefined)[],
): Promise<{ names: Map<string, string>; failed: boolean }> {
  const unique = [...new Set(ids.filter(Boolean) as string[])];
  if (!unique.length) return { names: new Map(), failed: false };
  const { data, error } = await supabase.from("profiles").select("id, full_name").in("id", unique);
  return {
    names: new Map((data ?? []).map((p) => [p.id as string, (p.full_name as string) ?? ""])),
    failed: Boolean(error),
  };
}

// Имена авторов записей по их user_id (profiles.full_name). Имена коллег читаемы по RLS
// (политика «members can read co-member profiles»). Возвращает Map<id, имя>.
export async function authorNames(
  supabase: SupabaseClient,
  ids: (string | null | undefined)[],
): Promise<Map<string, string>> {
  return (await authorNamesChecked(supabase, ids)).names;
}
