// src/lib/team/online.ts — онлайн своей команды для владельца и админа компании (219, 220).
//
// Считает база (team_online): время от входа до ухода, паузы дольше 10 минут
// без действий не входят, день — по поясу компании. Гейт внутри функции: не
// владелец и не админ головной организации получает ноль строк. Только время и
// «в сети» — какие разделы человек открывал, команда не видит.
import { createClient } from "@/lib/supabase/server";
import { formatOnlineSeconds } from "@/lib/activity/aggregate";

export interface TeamOnlineRow {
  user_id: string;
  full_name: string;
  email: string;
  online_now: boolean;
  last_seen: string | null;
  last_sign_in_at: string | null;
  today_seen: boolean;
  today_seconds: number;
  week_days: number;
  week_seconds: number;
  month_days: number;
  month_seconds: number;
}

/**
 * Команда компании с онлайном за сегодня, 7 и 30 дней. `todayIso` — сегодня в
 * поясе `tz` компании. Ошибка базы — `{ error: true }`, а не пустой список:
 * пустой список на экране значит «нет права», и сбой не должен выглядеть так же.
 */
export async function loadTeamOnline(
  companyId: string,
  todayIso: string,
  tz: string,
): Promise<{ rows: TeamOnlineRow[] } | { error: true }> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("team_online", { p_company: companyId, p_today: todayIso, p_tz: tz });
  if (error) {
    console.error("[team/online] team_online:", error.message);
    return { error: true };
  }
  const n = (v: unknown) => Number(v ?? 0);
  return {
    rows: ((data ?? []) as TeamOnlineRow[]).map((r) => ({
      ...r,
      today_seconds: n(r.today_seconds),
      week_days: n(r.week_days),
      week_seconds: n(r.week_seconds),
      month_days: n(r.month_days),
      month_seconds: n(r.month_seconds),
    })),
  };
}

/**
 * Ячейка времени: человек заходил (есть дни с отметками) — время, даже если это
 * одна отметка и 0 секунд («< 1 min»); не заходил — «—». Раньше 0 секунд
 * рисовался прочерком, и «Сейчас в сети» стояло рядом с «Сегодня —».
 */
export function onlineCell(daysSeen: number | boolean, seconds: number): string {
  return daysSeen ? formatOnlineSeconds(seconds) : "—";
}

export type TeamOnlineStatus = "now" | "seen" | "never-signed-in" | "absent";

/**
 * Подпись под именем: в сети · был тогда-то · ещё не входил (приглашение не
 * принято или ни разу не вошёл) · за 30 дней не было. Приглашённый вчера — не
 * «не было 30 дней»: начальник прочёл бы это как «не пользуется программой».
 */
export function teamOnlineStatus(r: Pick<TeamOnlineRow, "online_now" | "last_seen" | "last_sign_in_at">): TeamOnlineStatus {
  if (r.online_now) return "now";
  if (r.last_seen) return "seen";
  if (!r.last_sign_in_at) return "never-signed-in";
  return "absent";
}
