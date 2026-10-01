// Ежедневный замер парка компании (миграция 142). Висит прицепом на ночном
// проходе подписок: на Vercel Hobby два крон-слота и оба заняты.
//
// Замер один в сутки и в фиксированный час — этого достаточно, потому что мера
// месяца берётся МАКСИМУМОМ по дням (см. `vehicle-days.ts`). Случайное время не
// нужно, и cron его всё равно не умеет.
import { createAdminClient } from "@/lib/supabase/admin";
import { readAll } from "@/lib/supabase/paged";
import { todayIn } from "@/lib/i18n/datetime";
import { countedForDay, measuredDay, peakLiveVehicles, type VehicleInterval } from "@/lib/billing/vehicle-days";
import { billingAccessLevel, zonedDayStart } from "@/lib/billing/access";
import type { Subscription } from "@/types/database";

export interface VehicleDaysResult {
  /** Сколько компаний записано. */
  companies: number;
  errors: number;
  /** Прогон провалился целиком: ни одной компании не записано, а ошибки были.
   *  Ночной проход смотрит именно на этот ключ — иначе «Здоровье» светится
   *  зелёным, пока учёт молча стоит (случай 065 из AGENTS.md). */
  error?: "failed";
}

/** Сутки назад — окно «машина ушла из парка только что». */
const RECENT_MS = 24 * 60 * 60 * 1000;

export async function sweepVehicleDays(now: Date = new Date()): Promise<VehicleDaysResult> {
  const admin = createAdminClient();
  const result: VehicleDaysResult = { companies: 0, errors: 0 };
  const windowStart = new Date(now.getTime() - RECENT_MS);
  const cutoff = windowStart.toISOString();

  const { data: orgs, error: orgErr } = await admin
    .from("organizations")
    .select("id, parent_id, timezone, is_demo");
  if (orgErr) throw new Error(orgErr.message);

  type Row = VehicleInterval & { organization_id: string };

  // Живые машины по всем организациям сразу: растущая таблица — только через readAll.
  const { data: live, error: liveErr } = await readAll<Row>((from, to) =>
    admin
      .from("vehicles")
      .select("id, organization_id, created_at, archived_at, is_archived")
      .eq("is_archived", false)
      .order("id")
      .range(from, to),
  );
  if (liveErr) throw new Error(liveErr.message);

  // Ушедшие в архив за последние сутки: в парке в этот день они были, и без них
  // фиксированный час прогона обходился бы («архив в 02:50, возврат в 03:10»).
  // Машины, заведённые внутри того же окна, не в счёт: так ошибочный дубль и
  // откат импорта не дорожают клиенту на целый месяц.
  const { data: justArchived, error: archErr } = await readAll<Row>((from, to) =>
    admin
      .from("vehicles")
      .select("id, organization_id, created_at, archived_at, is_archived")
      .eq("is_archived", true)
      .gte("archived_at", cutoff)
      .lt("created_at", cutoff)
      .order("id")
      .range(from, to),
  );
  if (archErr) throw new Error(archErr.message);

  // Счёт один на фирму: локации своей подписки не имеют (127/128), поэтому
  // строка пишется на головную организацию и суммирует всё дерево.
  // Публичное демо (212) — не клиент: замер парка ему не пишем (счёта нет).
  const heads = (orgs ?? []).filter((o) => !o.parent_id && !o.is_demo);
  // Оплачиваемый день (213): в счёт идут только дни «Активна» с полным доступом.
  // Пробный период и «только чтение» — нет (решение владельца 01.10). Уровень —
  // правилом приложения (статус и даты), не одной колонкой `status`.
  const { data: subs, error: subErr } = await admin
    .from("subscriptions")
    .select("organization_id, status, trial_ends_at, current_period_end, read_only_since");
  if (subErr) throw new Error(subErr.message);
  const subOf = new Map((subs ?? []).map((x) => [x.organization_id as string, x as unknown as Subscription]));
  const headOf = new Map((orgs ?? []).map((o) => [o.id as string, (o.parent_id as string | null) ?? (o.id as string)]));
  const byCompany = new Map<string, VehicleInterval[]>();
  for (const r of [...live, ...justArchived]) {
    const head = headOf.get(r.organization_id) ?? r.organization_id;
    const list = byCompany.get(head) ?? [];
    list.push(r);
    byCompany.set(head, list);
  }

  for (const head of heads) {
    const id = head.id as string;
    // Пик — максимум ОДНОВРЕМЕННО живых машин за сутки, а не «живые + ушедшие в
    // архив»: замена «утром сдали, вечером завели» не должна давать N+1 (QA 14.09, E7).
    const { live: liveCount, peak } = peakLiveVehicles(byCompany.get(id) ?? [], windowStart, now);
    // В колонке 142 `recent_archived_count` теперь лежит «сверх живых в пике»:
    // check `counted = live_count + recent_archived_count` держится без миграции.
    const recent = peak - liveCount;
    // День — ВЧЕРАШНЯЯ дата в поясе компании (213): прогон в 05:00 меряет окно
    // «последние 24 часа», то есть почти целиком вчерашний день. С сегодняшней
    // датой машины, сданные 30-го днём, попадали в счёт следующего месяца.
    const today = todayIn(head.timezone as string | null, now);
    const day = measuredDay(today);
    const sub = subOf.get(id) ?? null;
    // Статус — на КОНЕЦ описываемого дня, а не на момент прогона: иначе последний
    // оплаченный день периода («до 30.09», прогон 01.10) всегда выпадал из счёта.
    const endOfDay = new Date(zonedDayStart(today, head.timezone as string | null).getTime() - 1);
    const billable = sub?.status === "active" && billingAccessLevel(sub, endOfDay) === "full";
    const { error } = await admin
      .from("organization_vehicle_days")
      .upsert(
        {
          organization_id: id,
          day,
          live_count: liveCount,
          recent_archived_count: recent,
          counted: countedForDay(liveCount, recent),
          billable,
          measured_at: now.toISOString(),
        },
        // Перезапись только в пределах того же дня: прогон мог оборваться на
        // полпути и записать заниженное число. Со сменой даты строка замирает.
        { onConflict: "organization_id,day" },
      );
    if (error) {
      result.errors++;
      console.error("[billing/vehicle-days] upsert failed:", id, error.message);
      continue;
    }
    result.companies++;
  }

  if (result.errors > 0 && result.companies === 0) result.error = "failed";
  return result;
}
