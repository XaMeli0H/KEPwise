// src/lib/inspection/fx-reminders-server.ts — ежедневный push о сроке проверки
// огнетушителя (211, заказ владельца 29.09). Только крон, служебный ключ.
//
// Срок машины — тем же правилом, что экраны (`currentFxDueByVehicle`), пороги —
// `fxPushPlan` (30/7/3/1 дня и один «истёк»). Адресат — тот же, кому колокольчик
// показывает строку: ответственные за автопарк локации (до двух, 271), кто может
// читать автопарк, иначе владелец локации (`responsibleCanRead`, как в visibleReminders).
// Иначе push пришёл бы человеку, у которого в ленте этой строки нет.
// Повторы держит `reminder_push_sends`: «занять → отправить → записать исход».
import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { billingAccessLevel } from "@/lib/billing/access";
import { sendPushToUsers } from "@/lib/push/send-server";
import { todayIn } from "@/lib/i18n/datetime";
import { resolveLocale, tFormat, type Locale } from "@/lib/i18n/messages";
import { readAll } from "@/lib/supabase/paged";
import { responsibleCanRead, type RoutingMember } from "@/lib/reminders/query";
import { resolveResponsibles } from "@/lib/responsibilities/resolve";
import { locationsOpenHref } from "@/lib/auth/scope";
import type { Subscription } from "@/types/database";
import {
  currentFxDueByVehicle,
  formatDueMonth,
  fxDaysLeft,
  fxPushKey,
  fxPushPlan,
  type FxPushStep,
  type FxRound,
} from "./extinguisher";

/** Метка прогона в «Здоровье». */
export const FX_REMINDERS_CRON_JOB = "fleet-fx-reminders";

const CLAIM_STALE_MS = 60 * 60 * 1000;

export type FxRunStats = {
  locations: number;
  planned: number;
  sent: number;
  undelivered: number;
  suppressed: number;
  failedLocations: number;
};

type Item = { key: string; vehicleId: string; plate: string; due: string; step: FxPushStep; daysLeft: number };

/** Час рассылки — 07 по Берлину, КАЖДЫЙ день: порог «1 день» в субботу не должен пропасть. */
export function isFxSendHour(now: Date): boolean {
  const hour = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", hour: "2-digit", hour12: false })
    .formatToParts(now)
    .find((p) => p.type === "hour")?.value;
  return hour === "07";
}

export async function runFxReminders(now: Date = new Date()): Promise<FxRunStats> {
  const admin = createAdminClient();
  const stats: FxRunStats = { locations: 0, planned: 0, sent: 0, undelivered: 0, suppressed: 0, failedLocations: 0 };

  // Машины, у которых срок хоть раз записан, — дальше читаем обходы только их.
  const withDue = await readAll<{ vehicle_id: string }>((from, to) =>
    admin
      .from("vehicle_inspections")
      .select("vehicle_id")
      .not("fire_extinguisher_due", "is", null)
      .is("voided_at", null)
      .order("id")
      .range(from, to) as never,
  );
  if (withDue.error) throw new Error(withDue.error.message);
  const vehicleIds = [...new Set(withDue.data.map((r) => r.vehicle_id))];
  if (vehicleIds.length === 0) return stats;

  const rounds: FxRound[] = [];
  const vehicles: { id: string; organization_id: string; plate_number: string; is_archived: boolean }[] = [];
  for (let i = 0; i < vehicleIds.length; i += 200) {
    const chunk = vehicleIds.slice(i, i + 200);
    const [r, v] = await Promise.all([
      readAll<FxRound>((from, to) =>
        admin
          .from("vehicle_inspections")
          .select("vehicle_id, equipment, fire_extinguisher_due")
          .in("vehicle_id", chunk)
          .is("voided_at", null)
          .order("inspected_on", { ascending: false })
          .order("created_at", { ascending: false })
          .order("id")
          .range(from, to) as never,
      ),
      admin.from("vehicles").select("id, organization_id, plate_number, is_archived").in("id", chunk),
    ]);
    if (r.error) throw new Error(r.error.message);
    if (v.error) throw new Error(v.error.message);
    // Порядок «новые сверху» важен ВНУТРИ машины; куски по машинам его сохраняют.
    rounds.push(...r.data);
    vehicles.push(...((v.data ?? []) as typeof vehicles));
  }
  const dues = currentFxDueByVehicle(rounds);

  // По локациям: у машины своя организация (после переезда — новая).
  const byOrg = new Map<string, { id: string; plate: string; due: string }[]>();
  for (const v of vehicles) {
    const due = dues.get(v.id);
    if (!due || v.is_archived) continue;
    const list = byOrg.get(v.organization_id) ?? [];
    list.push({ id: v.id, plate: v.plate_number, due });
    byOrg.set(v.organization_id, list);
  }
  if (byOrg.size === 0) return stats;
  const { data: orgs, error: orgErr } = await admin
    .from("organizations")
    .select("id, name, timezone, parent_id, is_demo")
    .in("id", [...byOrg.keys()]);
  if (orgErr) throw new Error(orgErr.message);

  // Публичное демо (212): push там выключен — посетитель один на всех.
  const live = ((orgs ?? []) as { id: string; name: string; timezone: string | null; parent_id: string | null; is_demo?: boolean }[])
    .filter((o) => !o.is_demo);
  for (const org of live) {
    stats.locations++;
    try {
      await runLocation(org, byOrg.get(org.id) ?? [], now, stats);
    } catch (e) {
      stats.failedLocations++;
      console.error("[fx-reminders] location failed:", org.id, e instanceof Error ? e.message : e);
    }
  }
  return stats;
}

async function runLocation(
  org: { id: string; name: string; timezone: string | null; parent_id: string | null },
  list: { id: string; plate: string; due: string }[],
  now: Date,
  stats: FxRunStats,
) {
  const admin = createAdminClient();
  // Подписка — у головной компании. «Только чтение» push получает: огнетушитель —
  // безопасность людей, а не запись в программу.
  const { data: sub } = await admin
    .from("subscriptions")
    .select("*")
    .eq("organization_id", org.parent_id ?? org.id)
    .maybeSingle();
  if ((billingAccessLevel((sub as Subscription | null) ?? null, now) as string) === "blocked") return;
  const today = todayIn(org.timezone ?? "Europe/Berlin", now);

  const toSkip: string[] = [];
  const planned: Item[] = [];
  for (const v of list) {
    const daysLeft = fxDaysLeft(v.due, today);
    const plan = fxPushPlan(daysLeft);
    for (const s of plan.skip) toSkip.push(fxPushKey(v.id, v.due, s));
    if (plan.send != null) {
      planned.push({ key: fxPushKey(v.id, v.due, plan.send), vehicleId: v.id, plate: v.plate, due: v.due, step: plan.send, daysLeft });
    }
  }
  if (planned.length === 0 && toSkip.length === 0) return;

  const sendsRes = await readAll<{ key: string; status: string }>((from, to) =>
    admin
      .from("reminder_push_sends")
      .select("key, status")
      .eq("organization_id", org.id)
      .like("key", "fx:%")
      .order("key")
      .range(from, to) as never,
  );
  if (sendsRes.error) throw new Error(sendsRes.error.message);
  const known = new Set(sendsRes.data.map((s) => s.key));
  const done = fxDoneKeys(sendsRes.data);

  // Пройденные без push пороги — «пропущено», чтобы завтра их не догонять.
  const skipNew = [...new Set(toSkip)].filter((k) => !known.has(k));
  if (skipNew.length) {
    const { data: ins } = await admin
      .from("reminder_push_sends")
      .upsert(
        skipNew.map((key) => ({ organization_id: org.id, key, status: "suppressed", sent_on: today })),
        { onConflict: "organization_id,key", ignoreDuplicates: true },
      )
      .select("id");
    stats.suppressed += ins?.length ?? 0;
  }

  const fresh = planned.filter((p) => !done.has(p.key));
  stats.planned += fresh.length;
  if (fresh.length === 0) return;

  // Занять: новая строка, либо «не доставлено» / зависшее «занято».
  const toSend: Item[] = [];
  const staleBefore = new Date(now.getTime() - CLAIM_STALE_MS).toISOString();
  for (const p of fresh) {
    const ins = await admin
      .from("reminder_push_sends")
      .insert({ organization_id: org.id, key: p.key, status: "claimed", sent_on: today })
      .select("id");
    if (!ins.error && ins.data?.length) {
      toSend.push(p);
      continue;
    }
    const upd = await admin
      .from("reminder_push_sends")
      .update({ status: "claimed", sent_on: today })
      .eq("organization_id", org.id)
      .eq("key", p.key)
      .or(`status.eq.undelivered,and(status.eq.claimed,updated_at.lt.${staleBefore})`)
      .select("id");
    if (upd.data?.length) toSend.push(p);
  }
  if (toSend.length === 0) return;

  // Адресаты — как у колокольчика (visibleReminders): ответственные за парк (до
  // двух, 271), кто активен и может читать автопарк, иначе владелец локации.
  const [{ data: memberRows }, { data: resp, error: respErr }] = await Promise.all([
    admin
      .from("organization_members")
      .select("id, user_id, is_owner, is_active, module_access")
      .eq("organization_id", org.id)
      .limit(1000),
    admin.from("org_responsibilities").select("category, member_id, slot").eq("organization_id", org.id).eq("category", "fleet"),
  ]);
  if (respErr) throw new Error(respErr.message);
  const members = ((memberRows ?? []) as (RoutingMember & { user_id: string })[]).map((m) => ({
    ...m,
    is_owner: Boolean(m.is_owner),
    is_active: Boolean(m.is_active),
  }));
  const targets = fxRecipients(members, (resp ?? []) as FxRespRow[]);
  const userIds = [...new Set(targets.map((m) => m.user_id))];

  let delivered = new Set<string>();
  if (userIds.length) {
    const { data: profs } = await admin.from("profiles").select("id, locale").in("id", userIds);
    const localeOf = new Map(((profs ?? []) as { id: string; locale: string | null }[]).map((p) => [p.id, resolveLocale(p.locale)]));
    try {
      // Одна отправка на всех адресатов; язык — у каждого свой.
      delivered = await sendPushToUsers(
        userIds,
        (userId) => pushPayload(localeOf.get(userId) ?? resolveLocale(null), org, toSend),
        { topic: `fx${org.id.replace(/[^A-Za-z0-9_-]/g, "")}`.slice(0, 32) },
      );
    } catch (e) {
      console.error("[fx-reminders] push failed:", org.id, e instanceof Error ? e.message : e);
    }
  }

  const outcome = fxSendOutcome(userIds, delivered);
  for (const p of toSend) {
    if (outcome.status === "sent") stats.sent++;
    else stats.undelivered++;
    await admin
      .from("reminder_push_sends")
      .update(outcome)
      .eq("organization_id", org.id)
      .eq("key", p.key);
  }
}

type FxRespRow = { category: "fleet"; member_id: string; slot: 1 | 2 };

/**
 * Адресаты push (экспорт — для теста): ответственные за автопарк по слотам, кто
 * активен и может читать автопарк; не осталось никого — владелец(-цы) локации.
 */
export function fxRecipients<M extends RoutingMember>(members: M[], rows: FxRespRow[]): M[] {
  const ids = resolveResponsibles(
    "fleet",
    rows,
    members,
    (m) => responsibleCanRead(m, "fleet"),
    members.filter((m) => m.is_owner).map((m) => m.id),
  );
  return ids.map((id) => members.find((m) => m.id === id)).filter((m): m is M => m != null);
}

/**
 * Исход ключа в журнале (Р.5): «доставлено», если дошло хотя бы одному адресату;
 * в `recipients` — те, кому дошло. Ключ один на машину и порог, поэтому повтора
 * тому, кому дошло, нет: «sent» следующий прогон пропускает (`fxDoneKeys`).
 */
export function fxSendOutcome(
  userIds: readonly string[],
  delivered: ReadonlySet<string>,
): { status: "sent" | "undelivered"; recipients: string[] } {
  const got = userIds.filter((u) => delivered.has(u));
  return got.length > 0 ? { status: "sent", recipients: got } : { status: "undelivered", recipients: [] };
}

/** Ключи, которые больше не шлём: доставлено или пропущено. */
export function fxDoneKeys(sends: readonly { key: string; status: string }[]): Set<string> {
  return new Set(sends.filter((s) => s.status === "sent" || s.status === "suppressed").map((s) => s.key));
}

/**
 * Текст push (экспорт — для теста текста). Одна машина — с номером; несколько — счётчик.
 *
 * Адрес одной машины — через `/locations/open` с депо прогона (/qa 08.10, U1.2):
 * голый `/inspection/<машина>` открывался в АКТИВНОЙ локации человека (sw.js
 * `companyId` не читает), и у того, кто сейчас в другой локации или в «Все
 * локации», тап давал «не найдено». sw.js открывает адрес полным переходом
 * (openWindow/navigate) — не клиентским, без предзагрузки.
 */
export function pushPayload(locale: Locale, org: { id: string; name: string }, items: readonly Item[]) {
  const one = items.length === 1 ? items[0] : null;
  const body = one
    ? one.step === "expired"
      ? tFormat(locale, "fxPushExpiredOne", { plate: one.plate, month: formatDueMonth(one.due) })
      : tFormat(locale, "fxPushOne", { plate: one.plate, month: formatDueMonth(one.due), days: String(Math.max(one.daysLeft, 0)) })
    : tFormat(locale, "fxPushMany", { count: String(items.length) });
  return {
    title: `KEPwise · ${org.name}`,
    body,
    tag: `fx:${org.id}`,
    url: one ? locationsOpenHref(org.id, `/inspection/${one.vehicleId}`) : "/reminders",
    companyId: org.id,
  };
}
