// src/lib/fuel-audit/station-merge.ts — название станции из файла → станция, на которую писать.
//
// Одна АЗС бывает заведена несколькими названиями: выписка Excel и счёт PDF пишут её
// по-разному («Hoyer Automatenstation - Am Golfplatz, 14979 Großbeeren» / «Großbeeren»).
// С 231 дубль не удаляется: `merged_into` указывает на оставшуюся станцию, а название дубля
// живёт псевдонимом. Поэтому карта «name_raw → id» обязана вести на `merged_into ?? id` —
// иначе заправка легла бы на дубль, и станционная цена её бы не нашла (страховочный триггер
// 231 переписал бы её молча, но мы не полагаемся на страховку там, где правило простое).
//
// После заведения НОВЫХ станций загрузка зовёт `fuel_merge_stations` (то же правило, что у
// миграции, решение владельца 5): новая «Wildau» из счёта сливается с уже известной
// станцией Wildau из выписки, и карта перечитывается уже после слияния.
import type { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";

type Db = Awaited<ReturnType<typeof createClient>>;

export type StationAliasRow = { id: string; name_raw: string; merged_into: string | null };

/** Строки станций → «название из файла → id станции, на которую писать» (без цепочек, 231). */
export function stationTargetMap(rows: readonly StationAliasRow[]): Map<string, string> {
  return new Map(rows.map((s) => [s.name_raw, s.merged_into ?? s.id]));
}

/**
 * Слить дубли компании (если только что завели новые станции) и прочитать карту названий.
 * `head` — голова компании (`fuelOrgId`). Провал слияния не отменяет загрузку: станции
 * остаются раздельными до следующей загрузки, а заправки всё равно получают свою станцию.
 * Провал чтения карты — ошибка: без неё строки не на что положить.
 */
export async function mergeAndMapStations(
  supabase: Db,
  head: string,
  provider: string,
  opts: { merge: boolean; where: string },
): Promise<{ map: Map<string, string>; error: null } | { map: null; error: { message: string } }> {
  if (opts.merge) {
    const { error } = await supabase.rpc("fuel_merge_stations", { p_company: head });
    if (error) console.error(`[${opts.where}] station merge:`, error.message);
  }
  const read = await readAll<StationAliasRow>((from, to) => supabase.from("fuel_stations")
    .select("id, name_raw, merged_into").eq("organization_id", head).eq("provider", provider).order("id").range(from, to));
  if (read.error) return { map: null, error: read.error };
  return { map: stationTargetMap(read.data), error: null };
}
