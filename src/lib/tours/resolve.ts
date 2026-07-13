// Server-side: найти тур по номеру в организации или завести новый.
// Идемпотентно и безопасно к гонкам: insert с on conflict do nothing,
// затем select. Используется fleet-формой (dual-write), жалобами и
// Vision-потоком — везде, где тур приходит номером, а не id.
import type { createClient } from "@/lib/supabase/server";

type ServerSupabase = Awaited<ReturnType<typeof createClient>>;

export async function findTourByNumber(
  supabase: ServerSupabase,
  orgId: string,
  tourNumber: string,
): Promise<{ id: string; tour_number: string } | null> {
  const num = tourNumber.trim();
  if (!num) return null;
  const { data } = await supabase
    .from("tours")
    .select("id, tour_number")
    .eq("organization_id", orgId)
    .eq("tour_number", num)
    .maybeSingle();
  return data ?? null;
}

export async function findOrCreateTour(
  supabase: ServerSupabase,
  orgId: string,
  tourNumber: string,
  zone?: string | null,
): Promise<{ id: string; tour_number: string } | null> {
  const num = tourNumber.trim();
  if (!num) return null;
  const zoneValue = zone?.trim() || null;
  const existing = await findTourByNumber(supabase, orgId, num);
  if (existing) {
    // Индекс/зона задаётся при создании тура; переуказали — обновляем.
    if (zoneValue) {
      await supabase.from("tours").update({ zone: zoneValue }).eq("id", existing.id);
    }
    return existing;
  }
  const { data, error } = await supabase
    .from("tours")
    .insert({ organization_id: orgId, tour_number: num, zone: zoneValue })
    .select("id, tour_number")
    .single();
  if (!error && data) return data;
  // Гонка: параллельная вставка успела первой — перечитываем.
  return findTourByNumber(supabase, orgId, num);
}
