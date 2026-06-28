import type { SupabaseClient } from "@supabase/supabase-js";

// Имена авторов записей по их user_id (profiles.full_name). Имена коллег читаемы по RLS
// (политика «members can read co-member profiles»). Возвращает Map<id, имя>.
export async function authorNames(
  supabase: SupabaseClient,
  ids: (string | null | undefined)[],
): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(Boolean) as string[])];
  if (!unique.length) return new Map();
  const { data } = await supabase.from("profiles").select("id, full_name").in("id", unique);
  return new Map((data ?? []).map((p) => [p.id as string, (p.full_name as string) ?? ""]));
}
