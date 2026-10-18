// src/lib/marktzugang/reminders-server.ts — ежедневная рассылка напоминаний
// Marktzugang (этап 6, спек § 13 и решения § 13.7). Только крон, служебный ключ.
//
// По компании: состояние тем же ядром, что страница (`getMaStateSystem`) →
// план (`planReminders`) → «занять → отправить → записать исход» в
// `ma_reminder_sends` → одно письмо и один push на человека в день. Адресаты —
// как у колокольчика: ответственные за Marktzugang головной (до двух, 271), иначе
// владельцы и админы; эскалация (3 дня, «истёк») добавляет владельцев и админов.
import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { billingAccessLevel } from "@/lib/billing/access";
import { emailsByUserIds } from "@/lib/auth/user-emails";
import { sendEmail } from "@/lib/email/send";
import { sendPushToUsers } from "@/lib/push/send-server";
import { todayIn } from "@/lib/i18n/datetime";
import { resolveLocale, t, tFormat, type Locale } from "@/lib/i18n/messages";
import { siteUrl } from "@/lib/site";
import { readAll } from "@/lib/supabase/paged";
import { resolveResponsibles } from "@/lib/responsibilities/resolve";
import type { Subscription } from "@/types/database";
import { listShortNames } from "./trackers";
import { getMaStateSystem, instanceLabel, type MaState } from "./query";
import { listBaselines, planReminders, type PlannedReminder } from "./reminder-plan";

/** Метка прогона в «Здоровье». */
export const MA_REMINDERS_CRON_JOB = "marktzugang-reminders";

const CLAIM_STALE_MS = 60 * 60 * 1000;
/** Отметка «базовая линия компании записана» (первый прогон прошёл). */
const BASELINE_KEY = "baseline";
/** Исходники упавших ИИ-пакетов живут столько, потом — в корзину (§ 13.6). */
const FAILED_BATCH_TTL_DAYS = 30;
/** Загрузка без пакета и документа (обрыв связи) — сирота через сутки. */
const ORPHAN_UPLOAD_TTL_MS = 24 * 60 * 60 * 1000;

export type ReminderRunStats = {
  companies: number;
  planned: number;
  sent: number;
  undelivered: number;
  suppressed: number;
  skippedBlocked: number;
  failedCompanies: number;
  cleanedFiles: number;
};

type Member = { id: string; user_id: string; is_owner: boolean; is_active: boolean; module_access: Record<string, string> | null };
type MaRespRow = { category: "marktzugang"; member_id: string; slot: 1 | 2 };

const canReadMa = (m: Pick<Member, "is_owner" | "is_active" | "module_access">) =>
  m.is_active &&
  (m.is_owner || (m.module_access?.admin ?? "") === "edit" || ["view", "edit"].includes(m.module_access?.marktzugang ?? ""));
const isOwnerOrAdmin = (m: Member) => m.is_active && (m.is_owner || (m.module_access?.admin ?? "") === "edit");

/**
 * Кому и что уходит (экспорт — для теста). База — ответственные за Marktzugang по
 * слотам, кто активен и может читать раздел (271: каждый из двоих проверяется
 * отдельно); не осталось никого — владельцы и админы. Эскалация добавляет
 * владельцев и админов. Одно письмо на человека: ответственный, он же владелец,
 * получает одно, с пометкой «как ответственный».
 */
export function maRecipients<P>(
  all: Member[],
  rows: MaRespRow[],
  toSend: readonly (P & { escalate?: boolean })[],
): Map<string, { member: Member; items: P[]; asResponsible: boolean }> {
  const owners = all.filter(isOwnerOrAdmin);
  const baseIds = resolveResponsibles("marktzugang", rows, all, canReadMa, owners.map((m) => m.id));
  const responsibleIds = new Set(rows.map((r) => r.member_id).filter((id) => baseIds.includes(id)));
  const base = baseIds.map((id) => all.find((m) => m.id === id)).filter((m): m is Member => m != null);
  const perUser = new Map<string, { member: Member; items: P[]; asResponsible: boolean }>();
  for (const p of toSend) {
    const targets = p.escalate ? [...base, ...owners] : base;
    for (const m of targets) {
      const cur = perUser.get(m.user_id) ?? { member: m, items: [], asResponsible: false };
      if (responsibleIds.has(m.id)) cur.asResponsible = true;
      if (!cur.items.includes(p)) cur.items.push(p);
      perUser.set(m.user_id, cur);
    }
  }
  return perUser;
}

export async function runMaReminders(now: Date = new Date()): Promise<ReminderRunStats> {
  const admin = createAdminClient();
  const stats: ReminderRunStats = {
    companies: 0,
    planned: 0,
    sent: 0,
    undelivered: 0,
    suppressed: 0,
    skippedBlocked: 0,
    failedCompanies: 0,
    cleanedFiles: 0,
  };
  // Компании с Marktzugang: есть профиль или документы (на головной после 209).
  const [profiles, docOrgs] = await Promise.all([
    readAll<{ organization_id: string }>((from, to) =>
      admin.from("ma_company_profiles").select("organization_id").order("organization_id").range(from, to) as never,
    ),
    readAll<{ organization_id: string }>((from, to) =>
      admin.from("ma_documents").select("organization_id").order("organization_id").range(from, to) as never,
    ),
  ]);
  if (profiles.error || docOrgs.error) throw new Error(profiles.error?.message ?? docOrgs.error?.message);
  const ids = [...new Set([...profiles.data, ...docOrgs.data].map((r) => r.organization_id))];
  if (ids.length === 0) return stats;
  const { data: orgs, error: orgErr } = await admin.from("organizations").select("id, name, timezone, parent_id, is_demo").in("id", ids);
  if (orgErr) throw new Error(orgErr.message);

  // Публичное демо (212) пропускаем: письма ушли бы на адреса .invalid (отказы
  // Resend портят репутацию домена), а ночной сброс всё равно всё пересоздаст.
  for (const org of (orgs ?? []).filter((o) => o.parent_id === null && !o.is_demo)) {
    stats.companies++;
    try {
      await runCompany(org as { id: string; name: string; timezone: string | null }, now, stats);
    } catch (e) {
      stats.failedCompanies++;
      console.error("[marktzugang/reminders] company failed:", org.id, e instanceof Error ? e.message : e);
    }
  }
  try {
    stats.cleanedFiles = await cleanupUploads(now);
  } catch (e) {
    console.error("[marktzugang/reminders] cleanup failed:", e instanceof Error ? e.message : e);
  }
  return stats;
}

async function runCompany(org: { id: string; name: string; timezone: string | null }, now: Date, stats: ReminderRunStats) {
  const admin = createAdminClient();
  const { data: sub } = await admin.from("subscriptions").select("*").eq("organization_id", org.id).maybeSingle();
  // В биллинге нет «заблокирована» — только полный доступ и «только чтение»
  // (B4: рассылка не идёт заблокированным — появится такой уровень, исключить здесь).
  // «Только чтение» — рассылка идёт, с пометкой «загрузка закрыта».
  const access = billingAccessLevel((sub as Subscription | null) ?? null, now);
  // «Сегодня» — от момента прогона, а не от часов: прогон за конкретный момент
  // (догон, проверка) иначе считал бы пороги по другому дню (QA 29.09, L3).
  const today = todayIn(org.timezone ?? "Europe/Berlin", now);
  const state = await getMaStateSystem(org.id, today);

  // Журнал рассылки — целиком (PostgREST молча режет на 1000).
  const sendsRes = await readAll<{ key: string; status: string }>((from, to) =>
    admin.from("ma_reminder_sends").select("key, status").eq("organization_id", org.id).order("key").range(from, to) as never,
  );
  if (sendsRes.error) throw new Error(sendsRes.error.message);
  const sends = sendsRes.data;
  const done = new Set(sends.filter((s) => s.status === "sent" || s.status === "suppressed").map((s) => s.key));
  const known = new Set(sends.map((s) => s.key));
  // Первый прогон — пока нет отметки базовой линии: она пишется в первый же
  // прогон, даже если напоминать нечего (иначе «первым» был бы каждый прогон
  // до первого напоминания, и оно гасилось бы, QA этапа 6).
  const firstRun = !known.has(BASELINE_KEY);
  if (firstRun) {
    await admin
      .from("ma_reminder_sends")
      .upsert([{ organization_id: org.id, key: BASELINE_KEY, status: "suppressed", sent_on: today }], {
        onConflict: "organization_id,key",
        ignoreDuplicates: true,
      });
  }

  // Договорный список, впервые применимый, — своя базовая линия (спек Р.7):
  // строки есть, залпа писем нет. Отметка пишется после подавленных строк.
  const baselines = listBaselines({ trackers: state.trackers, known, firstRun });

  const plan = planReminders({
    trackers: state.trackers,
    docs: state.documents.map((d) => ({ id: d.id, status: d.status, confirmed_at: d.confirmed_at })),
    registration: state.registration,
    bnetzaAppliedOn: state.profile?.bnetza_applied_on ?? null,
    findings: state.findings,
    done,
    today,
    firstRun,
    baselineLists: baselines.lists,
    provisionalUntil: state.catalog.provisionalUntil,
    nowMs: now.getTime(),
  });
  stats.planned += plan.length;

  // Подавленные — записать и забыть; уже известные ключи (например, «не
  // доставлено» раньше) не трогаем и не считаем повторно.
  const suppressed = plan.filter((p) => p.suppress && !known.has(p.key));
  let suppressedSaved = true;
  if (suppressed.length) {
    const { data: ins, error: supErr } = await admin
      .from("ma_reminder_sends")
      .upsert(
        suppressed.map((p) => ({ organization_id: org.id, key: p.key, status: "suppressed", sent_on: today })),
        { onConflict: "organization_id,key", ignoreDuplicates: true },
      )
      .select("id");
    if (supErr) {
      suppressedSaved = false;
      console.error("[marktzugang/reminders] suppressed:", org.id, supErr.message);
    }
    stats.suppressed += ins?.length ?? 0;
  }
  // Отметка базовой линии списка — только когда её подавленные строки легли в
  // журнал: иначе завтрашний прогон, уже не базовый, разослал бы их письмами.
  if (baselines.write.length && suppressedSaved) {
    const { error: blErr } = await admin.from("ma_reminder_sends").upsert(
      baselines.write.map((key) => ({ organization_id: org.id, key, status: "suppressed", sent_on: today })),
      { onConflict: "organization_id,key", ignoreDuplicates: true },
    );
    // Не записалась — завтра базовая линия повторится (лишний тихий день), не залп.
    if (blErr) console.error("[marktzugang/reminders] list baseline:", org.id, blErr.message);
  }
  if (plan.length === 0) return;

  // Занять: новая строка или «не доставлено» / зависшее «занято».
  const toSend: PlannedReminder[] = [];
  const staleBefore = new Date(now.getTime() - CLAIM_STALE_MS).toISOString();
  for (const p of plan.filter((x) => !x.suppress)) {
    const ins = await admin
      .from("ma_reminder_sends")
      .insert({ organization_id: org.id, key: p.key, status: "claimed", sent_on: today })
      .select("id");
    if (!ins.error && ins.data?.length) {
      toSend.push(p);
      continue;
    }
    const upd = await admin
      .from("ma_reminder_sends")
      .update({ status: "claimed", sent_on: today })
      .eq("organization_id", org.id)
      .eq("key", p.key)
      .or(`status.eq.undelivered,and(status.eq.claimed,updated_at.lt.${staleBefore})`)
      .select("id");
    if (upd.data?.length) toSend.push(p);
  }
  if (toSend.length === 0) return;

  // Адресаты: ответственные за Marktzugang (до двух, 271), иначе владельцы и админы.
  const [{ data: members }, { data: resp, error: respErr }] = await Promise.all([
    admin.from("organization_members").select("id, user_id, is_owner, is_active, module_access").eq("organization_id", org.id).limit(1000),
    admin.from("org_responsibilities").select("category, member_id, slot").eq("organization_id", org.id).eq("category", "marktzugang"),
  ]);
  if (respErr) throw new Error(respErr.message);
  const perUser = maRecipients((members ?? []) as Member[], (resp ?? []) as MaRespRow[], toSend);
  const userIds = [...perUser.keys()];
  const [emails, { data: profs }] = await Promise.all([
    emailsByUserIds(admin as never, userIds),
    admin.from("profiles").select("id, locale").in("id", userIds.length ? userIds : ["00000000-0000-0000-0000-000000000000"]),
  ]);
  const localeOf = new Map(((profs ?? []) as { id: string; locale: string | null }[]).map((p) => [p.id, resolveLocale(p.locale)]));

  const deliveredBy = new Map<string, Set<string>>(); // key → user ids
  const channels = new Map<string, { email: number; push: number }>();
  const note = (key: string, user: string, ch: "email" | "push") => {
    const s = deliveredBy.get(key) ?? new Set<string>();
    s.add(user);
    deliveredBy.set(key, s);
    const c = channels.get(key) ?? { email: 0, push: 0 };
    c[ch]++;
    channels.set(key, c);
  };

  // Письма — по одному на человека.
  for (const [userId, { member, items, asResponsible }] of perUser) {
    const mail = emails.get(userId);
    if (!mail?.email) continue;
    const locale = localeOf.get(userId) ?? "de";
    const canSeeRestricted = isOwnerOrAdmin(member);
    const html = emailHtml(locale, org.name, state, items, { canSeeRestricted, asResponsible, readOnly: access === "read_only" });
    const subject = tFormat(locale, "maMailSubject", { firm: org.name, count: items.length });
    if (await sendEmail(mail.email, subject, html)) for (const p of items) note(p.key, userId, "email");
  }
  // Исход писем — сразу: сбой push ниже не должен оставить «занято» после
  // ушедших писем (иначе завтра письмо ушло бы снова, QA этапа 6).
  for (const p of toSend) {
    const who = deliveredBy.get(p.key);
    if (who?.size) {
      await admin
        .from("ma_reminder_sends")
        .update({ status: "sent", recipients: [...who], channels: channels.get(p.key) ?? {} })
        .eq("organization_id", org.id)
        .eq("key", p.key);
    }
  }
  // Push — один на человека, без названий документов.
  let pushed = new Set<string>();
  try {
    pushed = await sendPushToUsers(
    userIds,
    (userId) => {
      const locale = localeOf.get(userId) ?? "de";
      const n = perUser.get(userId)?.items.length ?? 0;
      return {
        title: `KEPwise · ${org.name}`,
        body: tFormat(locale, "maPushReminders", { count: n }),
        tag: `ma:${org.id}`,
        url: `/marktzugang?company=${encodeURIComponent(org.id)}`,
        companyId: org.id,
      };
    },
    { topic: `m${org.id.replace(/[^A-Za-z0-9_-]/g, "")}`.slice(0, 32) },
    );
  } catch (e) {
    console.error("[marktzugang/reminders] push failed:", org.id, e instanceof Error ? e.message : e);
  }
  for (const userId of pushed) for (const p of perUser.get(userId)?.items ?? []) note(p.key, userId, "push");

  // Исход по каждому напоминанию.
  for (const p of toSend) {
    const who = deliveredBy.get(p.key);
    const status = who && who.size > 0 ? "sent" : "undelivered";
    if (status === "sent") stats.sent++;
    else stats.undelivered++;
    await admin
      .from("ma_reminder_sends")
      .update({
        status,
        recipients: who ? [...who] : [],
        // Сколько адресатов пытались (для «Здоровья»: 0 — некому слать, N без доставки — нет каналов).
        channels: { ...(channels.get(p.key) ?? {}), attempted: [...perUser.values()].filter((u) => u.items.includes(p)).length },
      })
      .eq("organization_id", org.id)
      .eq("key", p.key);
  }
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const dateDe = (iso: string) => iso.slice(0, 10).split("-").reverse().join(".");

function itemLabel(state: MaState, p: PlannedReminder, canSeeRestricted: boolean, locale: Locale): string {
  if (!p.docType) return "";
  const type = state.catalog.docTypes.get(p.docType);
  // Закрытые: адресату без права — «конфиденциальный документ»; с правом — тип без имени лица.
  if (type?.sensitivity === "high") return canSeeRestricted ? type.name_de : t(locale, "maMailRestrictedDoc");
  const inst = type && p.instanceKey ? instanceLabel(type.instance_kind, p.instanceKey, state.catalog, state.directors) : "";
  return `${type?.name_de ?? p.docType}${inst ? ` · ${inst}` : ""}`;
}

function itemLine(locale: Locale, state: MaState, p: PlannedReminder, canSeeRestricted: boolean): string {
  const doc = itemLabel(state, p, canSeeRestricted, locale);
  switch (p.kind) {
    case "doc":
      return tFormat(locale, "maMailDoc", { doc, date: dateDe(p.expiresOn!), days: p.daysLeft ?? 0 });
    case "doc_expired": {
      const lists = listShortNames(String(p.params?.lists ?? ""));
      // expiresOn — последний действующий день: «был действителен до …».
      return tFormat(locale, "maMailDocExpired", { doc, date: dateDe(p.expiresOn!), lists });
    }
    case "reg_check":
      return tFormat(locale, "maMailRegCheck", { date: dateDe(String(p.params?.applied ?? "")) });
    case "reg_monthly":
      // «Не указан» — не то же, что «не подана»: фирма могла подать и не отметить.
      return t(locale, p.params?.status === "unknown" ? "maMailRegUnknown" : "maMailRegMonthly");
    case "f5_new":
      return tFormat(locale, "maMailF5New", {
        field: t(locale, `maKeyField_${String(p.params?.field ?? "")}`),
        date: dateDe(String(p.params?.date ?? "")),
        pqUntil: dateDe(String(p.params?.pqUntil ?? "")),
      });
    case "f5_due":
      return tFormat(locale, "maMailF5Due", { pqUntil: dateDe(String(p.params?.pqUntil ?? "")) });
  }
}

/** Письмо-сводка (экспорт — для проверки текста в тестах и скриптах). */
export function emailHtml(
  locale: Locale,
  firm: string,
  state: MaState,
  items: PlannedReminder[],
  opts: { canSeeRestricted: boolean; asResponsible: boolean; readOnly: boolean },
): string {
  const lines = items.map((p) => `<li style="margin:0 0 8px">${esc(itemLine(locale, state, p, opts.canSeeRestricted))}</li>`).join("");
  const link = `${siteUrl}/marktzugang?company=${encodeURIComponent(state.rights.companyId)}`;
  const why = tFormat(locale, opts.asResponsible ? "maMailWhyResponsible" : "maMailWhyOwner", { firm });
  return `<!doctype html><html><body style="font-family:Arial,sans-serif;color:#111;max-width:560px">
<p style="font-size:16px;font-weight:bold">${esc(tFormat(locale, "maMailTitle", { firm }))}</p>
<ul style="padding-left:18px">${lines}</ul>
${opts.readOnly ? `<p style="color:#8a5a00">${esc(t(locale, "maMailReadOnly"))}</p>` : ""}
<p><a href="${esc(link)}" style="display:inline-block;background:#2563eb;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none">${esc(t(locale, "maMailOpen"))}</a></p>
<p style="font-size:12px;color:#666">${esc(why)}<br>${esc(t(locale, "maMailFooter"))}</p>
</body></html>`;
}

/**
 * Уборка хвостов распознавания (§ 13.6, 13.7 п. 10): исходники упавших и
 * зависших пакетов старше 30 дней; загрузки в `<company>/pq/` без пакета и
 * документа старше суток. Ссылки читаются целиком; любая ошибка — ничего не удаляем.
 */
async function cleanupUploads(now: Date): Promise<number> {
  const admin = createAdminClient();
  let removed = 0;
  const cutoff = new Date(now.getTime() - FAILED_BATCH_TTL_DAYS * 86400000).toISOString();
  const { data: stale, error } = await admin
    .from("ma_upload_batches")
    .select("id, organization_id, file_path")
    .in("status", ["failed", "processing"])
    .is("discarded_at", null)
    .not("file_path", "is", null)
    .lt("updated_at", cutoff)
    .limit(200);
  if (error) throw new Error(error.message);
  for (const b of stale ?? []) {
    const path = b.file_path as string;
    if (!path.startsWith(`${b.organization_id}/pq-restricted/`) || path.includes("..")) continue;
    // Файл пакета может держать документ (ручная разметка, подтверждённое при
    // «Повторить»): ищем и по пакету, и по пути. Ошибка чтения — не трогаем.
    const [byBatch, byPath] = await Promise.all([
      admin.from("ma_documents").select("id").eq("batch_id", b.id).limit(1),
      admin.from("ma_documents").select("id").eq("file_path", path).limit(1),
    ]);
    if (byBatch.error || byPath.error || byBatch.data?.length || byPath.data?.length) continue;
    // Занять пакет атомарно ДО удаления: «Повторить» в ту же минуту его уже не возьмёт.
    const { data: claimed, error: claimErr } = await admin
      .from("ma_upload_batches")
      .update({ discarded_at: now.toISOString() })
      .eq("id", b.id)
      .is("discarded_at", null)
      .in("status", ["failed", "processing"])
      .lt("updated_at", cutoff)
      .select("id");
    if (claimErr || !claimed?.length) continue;
    const rm = await admin.storage.from("documents").remove([path]);
    if (rm.error) {
      await admin.from("ma_upload_batches").update({ discarded_at: null }).eq("id", b.id);
      continue;
    }
    await admin.from("ma_upload_batches").update({ file_path: null }).eq("id", b.id);
    removed++;
  }

  // Сироты в `<company>/pq/`: по компаниям с реестром.
  const [docPaths, batchPaths] = await Promise.all([
    readAll<{ file_path: string | null }>((from, to) =>
      admin.from("ma_documents").select("file_path").not("file_path", "is", null).order("id").range(from, to) as never,
    ),
    readAll<{ file_path: string | null }>((from, to) =>
      admin.from("ma_upload_batches").select("file_path").not("file_path", "is", null).order("id").range(from, to) as never,
    ),
  ]);
  if (docPaths.error || batchPaths.error) return removed;
  const used = new Set([...docPaths.data, ...batchPaths.data].map((r) => r.file_path as string));
  const companies = new Set([...used].map((p) => p.split("/")[0]));
  for (const company of companies) {
    const orphans: string[] = [];
    for (let page = 0; page < 20; page++) {
      const { data, error: listErr } = await admin.storage
        .from("documents")
        .list(`${company}/pq`, { limit: 100, offset: page * 100, sortBy: { column: "name", order: "asc" } });
      if (listErr) return removed;
      for (const f of data ?? []) {
        if (!f.id || !f.created_at) continue;
        const path = `${company}/pq/${f.name}`;
        if (used.has(path)) continue;
        // Возраст — по последнему изменению: перенос файла сохраняет created_at.
        const touched = Math.max(Date.parse(f.created_at), f.updated_at ? Date.parse(f.updated_at) : 0);
        if (now.getTime() - touched < ORPHAN_UPLOAD_TTL_MS) continue;
        orphans.push(path);
      }
      if ((data ?? []).length < 100) break;
    }
    if (orphans.length) {
      // Перечитать ссылки прямо перед удалением: файл мог переехать из
      // pq-restricted/ в pq/ (смена чувствительности) уже после первого чтения.
      const [d2, b2] = await Promise.all([
        admin.from("ma_documents").select("file_path").in("file_path", orphans),
        admin.from("ma_upload_batches").select("file_path").in("file_path", orphans),
      ]);
      if (d2.error || b2.error) return removed;
      const still = new Set([...(d2.data ?? []), ...(b2.data ?? [])].map((r) => r.file_path as string));
      const gone = orphans.filter((p) => !still.has(p));
      if (gone.length) {
        const rm = await admin.storage.from("documents").remove(gone);
        if (!rm.error) removed += gone.length;
      }
    }
  }
  return removed;
}
