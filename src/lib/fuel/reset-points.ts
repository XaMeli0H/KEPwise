// Точки пробега месячных строк топлива при «Обнулить топливо» (решение владельца 28.09).
//
// Месячная строка пишет показание в общий журнал `vehicle_odometer_entries` (метка
// `fuel-entry:<id>`, до 27.09 — точка конца месяца без метки, см. month-point.ts). Обнуление
// удаляет строки, и их точки без этого шага остались бы считать километры дальше: расход,
// аудит и досье читают пробег только по журналу. Удалять точки нельзя — журнал append-only,
// поэтому аннулируем с причиной «обнуление топлива». Точки обходов, актов и телематики не
// трогаем: у них нет ни метки строки, ни её момента конца месяца.
//
// Пробег машины (QA 28.09, S5): триггер 157 при аннулировании ставит `current_odometer` =
// максимум живых точек и может его ОПУСТИТЬ — если пробег пришёл мимо журнала (форма
// автопарка, импорт) или месячная строка была самым свежим показанием. Обнуление топлива —
// не исправление опечатки: показание человек снимал на самом деле, а от пробега зависят
// регламент ТО и напоминания. Поэтому запоминаем пробег затронутых машин до аннулирования и
// возвращаем его, если он упал, — как миграция 196.
import type { SupabaseClient } from "@supabase/supabase-js";
import { readAll } from "@/lib/supabase/paged";
import { fuelEntryPointTag, legacyMonthEndMoment } from "./month-point";

export const FUEL_RESET_POINT_REASON = "обнуление топлива";

type OdoLite = { id: string; current_odometer: number | null };

/**
 * Какие машины вернуть к прежнему пробегу: был известен и после аннулирования стал меньше
 * (или пропал). Рост не трогаем — его принесла чужая свежая точка.
 */
export function odometerRestores(before: OdoLite[], after: OdoLite[]): { id: string; odometer: number }[] {
  const now = new Map(after.map((v) => [v.id, v.current_odometer]));
  return before
    .filter((b) => b.current_odometer != null)
    .filter((b) => {
      const cur = now.get(b.id);
      return cur == null || cur < (b.current_odometer as number);
    })
    .map((b) => ({ id: b.id, odometer: b.current_odometer as number }));
}

type EntryLite = { id: string; vehicle_id: string; odometer: number | null; period_month: string };
type PointLite = { id: string; vehicle_id: string; odometer: number; recorded_at: string; comment: string | null };

/** По чему узнать точки строк: метки и тройки «машина, пробег, конец месяца» старого кода. */
export function resetPointMatchers(entries: EntryLite[], tz: string) {
  const tags = entries.map((e) => fuelEntryPointTag(e.id));
  const legacy = entries
    .filter((e) => e.odometer != null && e.odometer > 0)
    .map((e) => ({
      vehicle_id: e.vehicle_id,
      odometer: Math.round(e.odometer as number),
      recorded_at: legacyMonthEndMoment(e.period_month, tz),
    }));
  return { tags, legacy };
}

/** Точки-кандидаты старого кода → только те, что совпали со строкой (машина, пробег, момент). */
export function matchLegacyPoints(
  points: PointLite[],
  legacy: { vehicle_id: string; odometer: number; recorded_at: string }[],
): string[] {
  const key = (v: string, o: number, at: string) => `${v}|${o}|${Date.parse(at)}`;
  const wanted = new Set(legacy.map((l) => key(l.vehicle_id, l.odometer, l.recorded_at)));
  return points
    .filter((p) => (p.comment ?? "") === "" && wanted.has(key(p.vehicle_id, p.odometer, p.recorded_at)))
    .map((p) => p.id);
}

const CHUNK = 200;
const chunks = <T,>(xs: T[]) => Array.from({ length: Math.ceil(xs.length / CHUNK) }, (_, i) => xs.slice(i * CHUNK, (i + 1) * CHUNK));

/**
 * Аннулировать точки месячных строк организации — ДО удаления самих строк (после удаления
 * меток уже не с чем сверять). Служебным ключом, как и всё обнуление: страж правки журнала
 * (157) пропускает service_role, а платформенный админ фирме не член.
 */
export async function voidMonthPointsForReset(
  db: SupabaseClient,
  orgId: string,
  tz: string,
  userId: string,
): Promise<{ ok: true; voided: number; odometersRestored: number } | { ok: false; error: string }> {
  const entries = await readAll<EntryLite>((from, to) =>
    db.from("fuel_entries").select("id, vehicle_id, odometer, period_month")
      .eq("organization_id", orgId).order("id").range(from, to),
  );
  if (entries.error) return { ok: false, error: `fuel_entries: ${entries.error.message}` };
  if (!entries.data.length) return { ok: true, voided: 0, odometersRestored: 0 };
  const { tags, legacy } = resetPointMatchers(entries.data, tz);

  const ids = new Set<string>();
  const vehicles = new Set<string>();
  for (const part of chunks(tags)) {
    const tagged = await readAll<{ id: string; vehicle_id: string }>((from, to) =>
      db.from("vehicle_odometer_entries").select("id, vehicle_id")
        .eq("organization_id", orgId).eq("source", "manual").is("voided_at", null)
        .in("comment", part).order("id").range(from, to),
    );
    if (tagged.error) return { ok: false, error: `tagged points: ${tagged.error.message}` };
    for (const r of tagged.data) {
      ids.add(r.id);
      vehicles.add(r.vehicle_id);
    }
  }
  const moments = [...new Set(legacy.map((l) => l.recorded_at))];
  for (const part of chunks(moments)) {
    const candidates = await readAll<PointLite>((from, to) =>
      db.from("vehicle_odometer_entries").select("id, vehicle_id, odometer, recorded_at, comment")
        .eq("organization_id", orgId).eq("source", "manual").is("voided_at", null).eq("comment", "")
        .in("recorded_at", part).order("id").range(from, to),
    );
    if (candidates.error) return { ok: false, error: `legacy points: ${candidates.error.message}` };
    const matched = new Set(matchLegacyPoints(candidates.data, legacy));
    for (const p of candidates.data) {
      if (!matched.has(p.id)) continue;
      ids.add(p.id);
      vehicles.add(p.vehicle_id);
    }
  }
  if (!ids.size) return { ok: true, voided: 0, odometersRestored: 0 };

  // Пробег затронутых машин ДО аннулирования. Отказ чтения — отказ обнуления: без него
  // триггер 157 мог бы молча опустить пробег, и вернуть его было бы не с чем.
  const readOdometers = async (): Promise<{ ok: true; rows: OdoLite[] } | { ok: false; error: string }> => {
    const rows: OdoLite[] = [];
    for (const part of chunks([...vehicles])) {
      const { data, error } = await db.from("vehicles").select("id, current_odometer")
        .eq("organization_id", orgId).in("id", part);
      if (error) return { ok: false, error: error.message };
      rows.push(...((data ?? []) as OdoLite[]));
    }
    return { ok: true, rows };
  };
  const before = await readOdometers();
  if (!before.ok) return { ok: false, error: `vehicles before: ${before.error}` };

  let voided = 0;
  const now = new Date().toISOString();
  for (const part of chunks([...ids])) {
    const { data, error } = await db.from("vehicle_odometer_entries")
      .update({ voided_at: now, voided_by: userId, void_reason: FUEL_RESET_POINT_REASON })
      .eq("organization_id", orgId).in("id", part).is("voided_at", null)
      .select("id");
    if (error) return { ok: false, error: `void points: ${error.message}` };
    voided += data?.length ?? 0;
  }

  // Вернуть пробег, если аннулирование его опустило. Условие `lt` — не затереть показание,
  // которое успело вырасти между чтением и записью.
  const after = await readOdometers();
  if (!after.ok) return { ok: false, error: `vehicles after: ${after.error}` };
  let odometersRestored = 0;
  for (const r of odometerRestores(before.rows, after.rows)) {
    const cur = after.rows.find((v) => v.id === r.id)?.current_odometer ?? null;
    const q = db.from("vehicles").update({ current_odometer: r.odometer })
      .eq("organization_id", orgId).eq("id", r.id);
    const { data, error } = await (cur == null ? q.is("current_odometer", null) : q.lt("current_odometer", r.odometer))
      .select("id");
    if (error) return { ok: false, error: `restore odometer: ${error.message}` };
    odometersRestored += data?.length ?? 0;
  }
  return { ok: true, voided, odometersRestored };
}
