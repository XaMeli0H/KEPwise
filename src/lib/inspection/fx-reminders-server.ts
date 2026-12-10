// src/lib/inspection/fx-reminders-server.ts — ежедневный push о сроке проверки
// огнетушителя (211, заказ владельца 29.09). Только крон, служебный ключ.
//
// Срок машины — тем же правилом, что экраны (`currentFxDueByVehicle`), пороги —
// `fxPushPlan` (30/7/3/1 дня и один «истёк»). Адресат — тот же, кому колокольчик
// показывает строку: ответственные за автопарк локации (до двух, 271), кто может
// читать автопарк, иначе владелец локации (`responsibleCanRead`, как в visibleReminders).
// Иначе push пришёл бы человеку, у которого в ленте этой строки нет.
// Повторы держит `reminder_push_sends`: «занять → отправить → записать исход».
//
// Техосмотр (HU/TÜV, 10.12) идёт тем же путём и с теми же порогами: срок —
// действующий документ `tuv_hu` машины (`huDueMap`), ключи `hu:…`, тап — карточка машины.
import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { billingAccessLevel } from "@/lib/billing/access";
import { sendPushToUsers } from "@/lib/push/send-server";
import { formatDate, todayIn } from "@/lib/i18n/datetime";
import { resolveLocale, tFormat, type Locale } from "@/lib/i18n/messages";
import { readAll } from "@/lib/supabase/paged";
import { responsibleCanRead, type RoutingMember } from "@/lib/reminders/query";
import { resolveResponsibles } from "@/lib/responsibilities/resolve";
import { locationsOpenHref } from "@/lib/auth/scope";
import type { Subscription } from "@/types/database";
import { huDueMap } from "./extinguisher-query";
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

export const CLAIM_STALE_MS = 60 * 60 * 1000;

export type FxRunStats = {
  locations: number;
  planned: number;
  sent: number;
  undelivered: number;
  suppressed: number;
  failedLocations: number;
};

/** Вид срока: огнетушитель или техосмотр. */
export type DueKind = "fx" | "hu";

/** Ключ журнала push: у огнетушителя — прежний `fx:…`, у техосмотра — `hu:…`. */
export function duePushKey(kind: DueKind, vehicleId: string, due: string, step: FxPushStep): string {
  return kind === "fx" ? fxPushKey(vehicleId, due, step) : `hu:${vehicleId}:${due}:${step}`;
}

type DueVehicle = { id: string; plate: string; due: string };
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

  // Машины, у которых срок огнетушителя хоть раз записан, — дальше читаем обходы только их.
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
  // Документы техосмотра со сроком — все: продление вытесняет старый (`huDueMap`).
  const huDocs = await readAll<{ vehicle_id: string | null; doc_type: string; expires_on: string | null }>((from, to) =>
    admin
      .from("vehicle_documents")
      .select("id, vehicle_id, doc_type, expires_on")
      .eq("doc_type", "tuv_hu")
      .not("expires_on", "is", null)
      .order("id")
      .range(from, to) as never,
  );
  if (huDocs.error) throw new Error(huDocs.error.message);
  const huDues = huDueMap(huDocs.data);

  const vehicleIds = [...new Set([...withDue.data.map((r) => r.vehicle_id), ...huDues.keys()])];
  if (vehicleIds.length === 0) return stats;
  const fxIds = new Set(withDue.data.map((r) => r.vehicle_id));

  const rounds: FxRound[] = [];
  const vehicles: { id: string; organization_id: string; plate_number: string; is_archived: boolean }[] = [];
  for (let i = 0; i < vehicleIds.length; i += 200) {
    const chunk = vehicleIds.slice(i, i + 200);
    const fxChunk = chunk.filter((id) => fxIds.has(id));
    const [r, v] = await Promise.all([
      fxChunk.length
        ? readAll<FxRound>((from, to) =>
            admin
              .from("vehicle_inspections")
              .select("vehicle_id, equipment, fire_extinguisher_due")
              .in("vehicle_id", fxChunk)
              .is("voided_at", null)
              .order("inspected_on", { ascending: false })
              .order("created_at", { ascending: false })
              .order("id")
              .range(from, to) as never,
          )
        : Promise.resolve({ data: [] as FxRound[], error: null }),
      admin.from("vehicles").select("id, organization_id, plate_number, is_archived").in("id", chunk),
    ]);
    if (r.error) throw new Error(r.error.message);
    if (v.error) throw new Error(v.error.message);
    // Порядок «новые сверху» важен ВНУТРИ машины; куски по машинам его сохраняют.
    rounds.push(...r.data);
    vehicles.push(...((v.data ?? []) as typeof vehicles));
  }
  const fxDues = currentFxDueByVehicle(rounds);

  // По локациям: у машины своя организация (после переезда — новая).
  const byOrg = new Map<string, Record<DueKind, DueVehicle[]>>();
  for (const v of vehicles) {
    if (v.is_archived) continue;
    for (const [kind, dues] of [["fx", fxDues], ["hu", huDues]] as const) {
      const due = dues.get(v.id);
      if (!due) continue;
      const entry = byOrg.get(v.organization_id) ?? { fx: [], hu: [] };
      entry[kind].push({ id: v.id, plate: v.plate_number, due });
      byOrg.set(v.organization_id, entry);
    }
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
    const entry = byOrg.get(org.id) ?? { fx: [], hu: [] };
    let failed = false;
    for (const kind of ["fx", "hu"] as const) {
      if (entry[kind].length === 0) continue;
      try {
        await runLocation(org, entry[kind], now, stats, kind);
      } catch (e) {
        failed = true;
        console.error("[fx-reminders] location failed:", org.id, kind, e instanceof Error ? e.message : e);
      }
    }
    if (failed) stats.failedLocations++;
  }
  return stats;
}

async function runLocation(
  org: { id: string; name: string; timezone: string | null; parent_id: string | null },
  list: DueVehicle[],
  now: Date,
  stats: FxRunStats,
  kind: DueKind,
) {
  const admin = createAdminClient();
  // Подписка — у головной компании. «Только чтение» push получает: огнетушитель —
  // безопасность людей, а не запись в программу.
  if (!(await pushAllowed(org, now))) return;
  const today = todayIn(org.timezone ?? "Europe/Berlin", now);

  const toSkip: string[] = [];
  const planned: Item[] = [];
  for (const v of list) {
    const daysLeft = fxDaysLeft(v.due, today);
    const plan = fxPushPlan(daysLeft);
    for (const s of plan.skip) toSkip.push(duePushKey(kind, v.id, v.due, s));
    if (plan.send != null) {
      planned.push({ key: duePushKey(kind, v.id, v.due, plan.send), vehicleId: v.id, plate: v.plate, due: v.due, step: plan.send, daysLeft });
    }
  }
  if (planned.length === 0 && toSkip.length === 0) return;

  const sendsRes = await readAll<{ key: string; status: string }>((from, to) =>
    admin
      .from("reminder_push_sends")
      .select("key, status")
      .eq("organization_id", org.id)
      .like("key", `${kind}:%`)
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
    if (await claimPushKey(org.id, p.key, today, staleBefore)) toSend.push(p);
  }
  if (toSend.length === 0) return;

  const userIds = await fleetRecipientUserIds(org.id);

  let delivered = new Set<string>();
  if (userIds.length) {
    const localeOf = await localesOf(userIds);
    try {
      // Одна отправка на всех адресатов; язык — у каждого свой.
      delivered = await sendPushToUsers(
        userIds,
        (userId) => pushPayload(localeOf.get(userId) ?? resolveLocale(null), org, toSend, kind),
        { topic: `${kind}${org.id.replace(/[^A-Za-z0-9_-]/g, "")}`.slice(0, 32) },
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

/**
 * Занять ключ журнала: новая строка, либо «не доставлено» / зависшее «занято».
 * true — этот прогон шлёт; false — уже отправлено или занято другим.
 */
export async function claimPushKey(orgId: string, key: string, today: string, staleBefore: string): Promise<boolean> {
  const admin = createAdminClient();
  const ins = await admin
    .from("reminder_push_sends")
    .insert({ organization_id: orgId, key, status: "claimed", sent_on: today })
    .select("id");
  if (!ins.error && ins.data?.length) return true;
  const upd = await admin
    .from("reminder_push_sends")
    .update({ status: "claimed", sent_on: today })
    .eq("organization_id", orgId)
    .eq("key", key)
    .or(`status.eq.undelivered,and(status.eq.claimed,updated_at.lt.${staleBefore})`)
    .select("id");
  return Boolean(upd.data?.length);
}

type FxRespRow = { category: "fleet"; member_id: string; slot: 1 | 2 };

/**
 * Адресаты — как у колокольчика (visibleReminders): ответственные за парк (до
 * двух, 271), кто активен и может читать автопарк, иначе владелец локации.
 * Общая для крона сроков и push о нехватке вещей после обхода.
 */
export async function fleetRecipientUserIds(orgId: string): Promise<string[]> {
  const admin = createAdminClient();
  const [{ data: memberRows }, { data: resp, error: respErr }] = await Promise.all([
    admin
      .from("organization_members")
      .select("id, user_id, is_owner, is_active, module_access")
      .eq("organization_id", orgId)
      .limit(1000),
    admin.from("org_responsibilities").select("category, member_id, slot").eq("organization_id", orgId).eq("category", "fleet"),
  ]);
  if (respErr) throw new Error(respErr.message);
  const members = ((memberRows ?? []) as (RoutingMember & { user_id: string })[]).map((m) => ({
    ...m,
    is_owner: Boolean(m.is_owner),
    is_active: Boolean(m.is_active),
  }));
  const targets = fxRecipients(members, (resp ?? []) as FxRespRow[]);
  return [...new Set(targets.map((m) => m.user_id))];
}

/** Язык каждого адресата (из профиля). */
export async function localesOf(userIds: readonly string[]): Promise<Map<string, Locale>> {
  const { data: profs } = await createAdminClient().from("profiles").select("id, locale").in("id", [...userIds]);
  return new Map(((profs ?? []) as { id: string; locale: string | null }[]).map((p) => [p.id, resolveLocale(p.locale)]));
}

/** Подписка локации (у головной) не заблокирована — push можно слать. */
export async function pushAllowed(org: { id: string; parent_id: string | null }, now: Date): Promise<boolean> {
  const { data: sub } = await createAdminClient()
    .from("subscriptions")
    .select("*")
    .eq("organization_id", org.parent_id ?? org.id)
    .maybeSingle();
  return (billingAccessLevel((sub as Subscription | null) ?? null, now) as string) !== "blocked";
}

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
export function pushPayload(
  locale: Locale,
  org: { id: string; name: string },
  items: readonly Item[],
  kind: DueKind = "fx",
) {
  const one = items.length === 1 ? items[0] : null;
  if (kind === "hu") {
    // Техосмотр — точная дата из документа, тап — карточка машины (там документ).
    const date = one ? formatDate(one.due, null, locale) : "";
    return {
      title: `KEPwise · ${org.name}`,
      body: one
        ? one.step === "expired"
          ? tFormat(locale, "huPushExpiredOne", { plate: one.plate, date })
          : tFormat(locale, "huPushOne", { plate: one.plate, date, days: String(Math.max(one.daysLeft, 0)) })
        : tFormat(locale, "huPushMany", { count: String(items.length) }),
      tag: `hu:${org.id}`,
      url: one ? locationsOpenHref(org.id, `/fleet/${one.vehicleId}`) : "/reminders",
      companyId: org.id,
    };
  }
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
