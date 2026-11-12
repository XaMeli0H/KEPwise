// Туры организации: активные для селектов (форма авто, жалобы, сотрудник) и
// полный список с ответственным и нормой — для экрана «Операции → Туры».
//
// Колонки перечислены явно, а не `select("*")`. Норма километров (159) и всё,
// что появится в таблице дальше, иначе уезжает в клиентский payload молча —
// ровно так из карточки сотрудника утекли банковские реквизиты.
import { createClient } from "@/lib/supabase/server";
import type { Tour } from "@/types/database";

/** Поля `Tour` целиком: возвращаемый тип обещает их все. */
const TOUR_COLUMNS =
  "id, organization_id, tour_number, zone, is_active, km_norm, assigned_employee_id, created_at, updated_at";

/**
 * Порядок туров — по номеру как по числу: «T2» раньше «T10». База сортирует номер как
 * текст (T1, T10, T11, T2…), и в списке из двадцати туров человек искал свой глазами
 * (прогон на iPad, 11.11).
 */
export function byTourNumber(a: { tour_number: string }, b: { tour_number: string }): number {
  return a.tour_number.localeCompare(b.tour_number, undefined, { numeric: true, sensitivity: "base" });
}

export async function getOrgTours(orgId: string): Promise<Tour[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("tours")
    .select(TOUR_COLUMNS)
    .eq("organization_id", orgId)
    .eq("is_active", true)
    .order("tour_number");
  return ((data as Tour[]) ?? []).sort(byTourNumber);
}

/** Строка экрана «Туры»: номер, зона, норма и кто на туре ответственный. */
export interface ManagedTour {
  id: string;
  tour_number: string;
  zone: string | null;
  /** Километры круга депо→район→депо за день; null — норма не задана. */
  km_norm: number | null;
  holder: string | null;
}

/**
 * Туры для управления: активные и архивные отдельно. Имя ответственного берём
 * из карточек — на экране нужен человек, а не uuid; сотрудников читаем той же
 * волной, а не ступенью после туров.
 */
export async function getManagedTours(
  orgId: string,
): Promise<{ active: ManagedTour[]; archived: ManagedTour[] }> {
  const supabase = await createClient();
  const [{ data: tours }, { data: employees }] = await Promise.all([
    supabase
      .from("tours")
      .select("id, tour_number, zone, is_active, km_norm, assigned_employee_id")
      .eq("organization_id", orgId)
      .order("tour_number"),
    supabase.from("employees").select("id, full_name").eq("organization_id", orgId),
  ]);

  const names = new Map(
    ((employees as { id: string; full_name: string }[] | null) ?? []).map((e) => [e.id, e.full_name]),
  );
  type Row = {
    id: string;
    tour_number: string;
    zone: string | null;
    is_active: boolean;
    km_norm: number | null;
    assigned_employee_id: string | null;
  };
  const rows = ((tours as Row[] | null) ?? []).sort(byTourNumber).map((tr) => ({
    row: tr,
    tour: {
      id: tr.id,
      tour_number: tr.tour_number,
      zone: tr.zone,
      km_norm: tr.km_norm,
      holder: tr.assigned_employee_id ? (names.get(tr.assigned_employee_id) ?? null) : null,
    },
  }));

  return {
    active: rows.filter((r) => r.row.is_active).map((r) => r.tour),
    archived: rows.filter((r) => !r.row.is_active).map((r) => r.tour),
  };
}

/** Прочитанная норма: `failed` — чтение сорвалось, и это не то же самое, что «не задана». */
export type FlexNormRead = { norm: number | null; failed: boolean };

/**
 * Норма километров в день для курьеров без тура (одна на локацию, `tour_settings`).
 * Строки нет — не задана. Сбой чтения пишем в лог и отдаём `failed: true`: экран «Туры»
 * не падает, но и не выдаёт сбой за «не задана» (иначе человек вписал бы норму поверх
 * уже сохранённой, не видя её); сама норма при сбое не затирается.
 */
export async function getFlexNorm(orgId: string): Promise<FlexNormRead> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("tour_settings")
    .select("flex_km_norm")
    .eq("organization_id", orgId)
    .maybeSingle();
  if (error) {
    console.error("[tours] flex norm read:", error.message);
    return { norm: null, failed: true };
  }
  return { norm: (data as { flex_km_norm: number | null } | null)?.flex_km_norm ?? null, failed: false };
}
