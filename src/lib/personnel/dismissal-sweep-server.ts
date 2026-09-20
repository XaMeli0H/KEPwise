// src/lib/personnel/dismissal-sweep-server.ts — ночное довершение назначенных увольнений.
//
// Увольнение с будущей датой больше не архивирует человека сразу: он работает до
// своего последнего дня, и машина, тур и карта остаются за ним (решение владельца
// 20.09). Кто-то должен довести дело в срок — это и делает задача, прицепленная к
// ночному прогону (`/api/platform/subscriptions-sweep`). Своего крон-слота нет: на
// Hobby их всего два, и оба заняты, поэтому задача идёт прицепом со своим `catch`,
// как телематика и чистка файлов.
//
// ЧТО АРХИВИРУЕМ И ЧТО НЕТ. Только тех, у кого заполнено ОСНОВАНИЕ ухода, то есть
// кого провели через «Уволить сотрудника». Дата `employed_until` сама по себе не
// приговор: кадровики пишут туда и конец срочного договора, а в реестре решений
// записано — «`employed_until` в прошлом не архив, человек может вернуться».
// Архивировать всех с прошедшей датой значило бы отменить это решение задним
// числом, разом по всем клиентам и без обратного пути: восстановление машину, тур
// и карту не возвращает, а запись в журнале передач append-only.
//
// ПОРЯДОК ВАЖЕН. Сначала `archived_at`, потом освобождение: `releaseEmployeeHoldings`
// сама проверяет, что человек уже в архиве («последний рубеж сервисного ключа»), и
// без этого не снимет ничего.
//
// СУТКИ У КАЖДОЙ ФИРМЫ СВОИ. `today` считается в поясе организации, а не в UTC:
// прогон идёт ночью по Гринвичу, и для фирмы с другим поясом «сегодня» отличается.
// Депо — отдельная организация со своим поясом, и это тот же случай.
import { createAdminClient } from "@/lib/supabase/admin";
import { readAll } from "@/lib/supabase/paged";
import { todayIn } from "@/lib/i18n/datetime";
import { buildAuditEvent } from "@/lib/audit/event";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { dueForArchive } from "./leaving";
import { releaseEmployeeHoldings } from "./release-server";

export type DismissalSweepResult = {
  /** Сколько человек ушло в архив этой ночью. */
  archived: number;
  /** У скольких не удалось снять машину, тур или карту — требуют руки человека. */
  notReleased: number;
  /** Сколько сорвалось до архива: строка не обновилась или запрос упал. */
  failed: number;
};

type OrgRow = { id: string; timezone: string | null };
/** Язык у организации не хранится — он есть только у человека (`profiles.locale`). */
type OwnerRow = { organization_id: string; profiles: { locale: string | null } | null };
type PersonRow = {
  id: string;
  organization_id: string;
  employed_until: string | null;
  termination_type: string | null;
  archived_at: string | null;
};

export async function sweepDueDismissals(now: Date = new Date()): Promise<DismissalSweepResult> {
  const db = createAdminClient();
  const out: DismissalSweepResult = { archived: 0, notReleased: 0, failed: 0 };

  // Одной волной: организации нужны ради пояса, владельцы — ради языка, люди — сами
  // по себе. Язык нужен, потому что запись в журнал передач карты и причину архива
  // читают в фирме: писать их по-немецки румынской компании было бы небрежностью.
  const [{ data: orgs, error: orgError }, { data: owners }, { data: people, error: peopleError }] = await Promise.all([
    db.from("organizations").select("id, timezone"),
    db.from("organization_members").select("organization_id, profiles(locale)").eq("is_owner", true).eq("is_active", true),
    readAll<PersonRow>((from, to) =>
      db
        .from("employees")
        .select("id, organization_id, employed_until, termination_type, archived_at")
        .is("archived_at", null)
        .not("termination_type", "is", null)
        .not("employed_until", "is", null)
        .order("id")
        .range(from, to),
    ),
  ]);
  if (orgError || peopleError) {
    console.error("[dismissal-sweep] read failed:", orgError?.message ?? peopleError?.message);
    return { ...out, failed: 1 };
  }

  const orgById = new Map(((orgs as OrgRow[] | null) ?? []).map((o) => [o.id, o]));
  // Владельца может не быть (организация в переходном состоянии) — тогда немецкий,
  // как и везде по умолчанию: рынок немецкий, и документ читают на нём.
  const localeByOrg = new Map(
    ((owners as unknown as OwnerRow[] | null) ?? []).map((o) => [o.organization_id, o.profiles?.locale ?? null]),
  );

  for (const p of (people as PersonRow[] | null) ?? []) {
    const org = orgById.get(p.organization_id);
    if (!org) continue;
    const tz = org.timezone ?? "Europe/Berlin";
    const today = todayIn(tz, now);
    if (!dueForArchive(p, today)) continue;

    const locale = resolveLocale(localeByOrg.get(p.organization_id) ?? null);
    // Причина словами: иначе в карточке у автоматического архива пусто и там же
    // пуст автор — «неизвестно кто и почему» в кадровом документе.
    const { data: archived, error } = await db
      .from("employees")
      .update({
        archived_at: now.toISOString(),
        archived_by: null,
        archive_reason: t(locale, "archiveReasonAutoDismissal"),
      })
      .eq("id", p.id)
      .eq("organization_id", p.organization_id)
      .is("archived_at", null)
      .select("id");
    // Ноль строк без ошибки — человека успели заархивировать вручную секундой
    // раньше. Это не отказ, просто делать больше нечего.
    if (error) {
      console.error("[dismissal-sweep] archive failed:", error.message);
      out.failed++;
      continue;
    }
    if (!archived?.length) continue;
    out.archived++;

    // Автора у ночной записи нет: журнал передач пометит строку системной (161).
    const released = await releaseEmployeeHoldings(
      db,
      p.organization_id,
      p.id,
      null,
      today,
      t(locale, "cardReturnedOnArchive"),
      tz,
    );
    if (released.failed.length) out.notReleased++;

    const { error: auditError } = await db.from("audit_log").insert(
      buildAuditEvent({
        organizationId: p.organization_id,
        actorId: null,
        entityType: "employee",
        entityId: p.id,
        action: "archived",
        payload: { auto: true, employed_until: p.employed_until, termination_type: p.termination_type, released },
      }),
    );
    if (auditError) console.error("[dismissal-sweep] audit failed:", auditError.message);
  }

  return out;
}
