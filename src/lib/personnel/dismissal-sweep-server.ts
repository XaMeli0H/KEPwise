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
// МАШИНА — ТОЛЬКО АКТОМ (решение владельца 17.10). Дата прошла, а за человеком
// ещё закреплена машина — в архив его НЕ уводим и не трогаем ничего: ни тур, ни
// карту, ни вход. Машину снимает «Возврат машины» с показанием и подписью, а не
// ночная задача молча; до возврата человек остаётся как есть, а следующая ночь
// попробует снова. Админ видит его в напоминаниях («увольнение ждёт возврата
// машины», `personal.ts`), карточка — то же на полосе увольнения.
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
import { formatDate } from "@/lib/i18n/datetime";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { dueForArchive, releaseOnFor } from "./leaving";
import { releaseEmployeeHoldings } from "./release-server";
import { vehiclesHeldBy } from "./held-vehicles-server";
import { accessLeftOpen, closeDismissalAccess, type DismissalAccessStatus } from "./dismissal-access-server";

/**
 * Последнее событие «увольнение назначено» этого человека — по ВСЕЙ компании,
 * ключ — id сотрудника. Событие пишется в локацию, где назначали; после
 * переезда человека (`move_employee_to_location`) текущая локация другая, и
 * фильтр по ней терял решение: ночная задача закрывала вход, который
 * назначавший закрыть не вправе, а отмена обнуляла конец срочного договора
 * (стыки 28.09, п. 6). `error` — не прочитали (ни компанию, ни журнал).
 */
export async function latestDismissalScheduled(
  db: ReturnType<typeof createAdminClient>,
  orgId: string,
  employeeId: string,
): Promise<{ payload: Record<string, unknown> | null; error: string | null }> {
  const { data: org, error: orgErr } = await db
    .from("organizations")
    .select("id, parent_id")
    .eq("id", orgId)
    .maybeSingle();
  if (orgErr || !org) return { payload: null, error: orgErr?.message ?? "organization_not_found" };
  const companyId = (org.parent_id as string | null) ?? (org.id as string);
  const { data: ids, error: idsErr } = await db.rpc("company_org_ids", { p_company: companyId });
  const companyOrgIds = (ids ?? []) as string[];
  if (idsErr || companyOrgIds.length === 0) return { payload: null, error: idsErr?.message ?? "company_empty" };
  const { data, error } = await db
    .from("audit_log")
    .select("payload")
    .in("organization_id", companyOrgIds)
    .eq("entity_type", "employee")
    .eq("entity_id", employeeId)
    .eq("action", "dismissal_scheduled")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) return { payload: null, error: error.message };
  return { payload: ((data as { payload?: Record<string, unknown> | null } | null)?.payload ?? null), error: null };
}

/**
 * Решил ли назначавший, что вход он закрыть не вправе (`access_hold` в последнем
 * событии `dismissal_scheduled` — в любой локации компании). Сбой чтения — «да,
 * держим»: отключить админа по ошибке хуже, чем оставить вход открытым, — его
 * админ увидит в напоминаниях.
 */
export async function accessHeldAtScheduling(
  db: ReturnType<typeof createAdminClient>,
  orgId: string,
  employeeId: string,
): Promise<boolean> {
  const { payload, error } = await latestDismissalScheduled(db, orgId, employeeId);
  if (error) {
    console.error("[dismissal-sweep] hold read failed:", error);
    return true;
  }
  return Boolean(payload?.access_hold);
}

export type DismissalSweepResult = {
  /** Сколько человек ушло в архив этой ночью. */
  archived: number;
  /** У скольких не удалось снять машину, тур или карту — требуют руки человека. */
  notReleased: number;
  /** Сколько сорвалось до архива: строка не обновилась или запрос упал. */
  failed: number;
  /**
   * Сколько не ушло в архив, потому что за ними ещё машина (17.10). Не сбой: это
   * ожидание акта возврата, его видит админ в напоминаниях. Имя — не `skipped`:
   * тот счётчик cron-health считает провалом.
   */
  waitingVehicle: number;
  /** У скольких ушедших в архив закрыт вход в фирму (197). */
  accessClosed: number;
  /** У скольких вход остался открытым (сбой, владелец, последний админ) — их видит админ в напоминаниях. */
  accessNotClosed: number;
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
  const out: DismissalSweepResult = { archived: 0, notReleased: 0, failed: 0, waitingVehicle: 0, accessClosed: 0, accessNotClosed: 0 };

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

    // Машина за человеком — ждём акта возврата: ни архива, ни освобождения, ни
    // закрытия входа (см. шапку). Не прочитали — тоже не архивируем: правило,
    // которое не проверилось, не считается выполненным; это уже сбой прогона.
    const held = await vehiclesHeldBy(db, p.organization_id, p.id);
    if (held.error) {
      console.error("[dismissal-sweep] held vehicles read failed:", held.error);
      out.failed++;
      continue;
    }
    if (held.plates.length) {
      out.waitingVehicle++;
      continue;
    }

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
    // Пропущенная ночь (сбой крона) не сдвигает возврат: день после ухода, а не
    // день прогона (T3, /qa 28.09) — если журнал позже него пуст.
    const releaseOn = releaseOnFor(p.employed_until, today);
    const released = await releaseEmployeeHoldings(
      db,
      p.organization_id,
      p.id,
      null,
      today,
      t(locale, "cardReturnedOnArchive"),
      tz,
      releaseOn < today
        ? {
            releaseOn,
            lateNote: tFormat(locale, "releaseDatedTodayNote", { date: formatDate(p.employed_until, tz, locale) }),
          }
        : undefined,
    );
    if (released.failed.length) out.notReleased++;

    // Вход в фирму — в тот же момент, что и архив (решение владельца 28.09, 197).
    // Владельца и последнего админа функция не отключит: действие увольнения
    // отказало бы им ещё при назначении, но за две недели права могли смениться.
    // Назначал увольнение не-админ, а цель — человек, которого он в «Команде и
    // правах» тронуть не вправе (SEC1a, правило 149): решение записано в событии
    // назначения. Вход не закрываем — админ увидит человека в напоминаниях.
    const access: DismissalAccessStatus = (await accessHeldAtScheduling(db, p.organization_id, p.id))
      ? "held"
      : await closeDismissalAccess(db, p.id, null);
    if (access === "closed") out.accessClosed++;
    else if (accessLeftOpen(access)) out.accessNotClosed++;

    const { error: auditError } = await db.from("audit_log").insert(
      buildAuditEvent({
        organizationId: p.organization_id,
        actorId: null,
        entityType: "employee",
        entityId: p.id,
        action: "archived",
        payload: { auto: true, employed_until: p.employed_until, termination_type: p.termination_type, released, access },
      }),
    );
    if (auditError) console.error("[dismissal-sweep] audit failed:", auditError.message);
  }

  return out;
}
