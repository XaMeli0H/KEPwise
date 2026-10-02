// Общий вход выгрузок (спек досье § 4, § 8, § 9): гард → выбор читателя → журнал.
// Сервисный ключ обходит RLS, поэтому здесь единственная защита: читатель выбирается
// только через chooseExportReader, а каждая функция чтения фильтрует по id активной
// организации, которую этот гард проверил.
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { chooseExportReader, isObserverWithoutSupport } from "@/lib/auth/report-access";
import { recordReportExport } from "@/lib/reports/audit-server";
import { trackAction } from "@/lib/activity/track-server";
import { REPORT_EXPORTED_ACTION } from "@/lib/activity/event-labels";
import { t, resolveLocale } from "@/lib/i18n/messages";
import type { SessionContext } from "@/types/database";

export type ReportDb = Awaited<ReturnType<typeof createClient>>;

/** Код отказа журнала — в KNOWN_ACTION_ERRORS и во всех 6 локалях. */
export const REPORT_AUDIT_FAILED = "errReportAuditFailed";

/**
 * Клиент для выгрузки модуля. Право модуля — обычный клиент (RLS). Только право
 * «Отчёты» — сервисный ключ; граница (активная организация в разрешённых) уже
 * проверена в chooseExportReader, а каждая функция чтения фильтрует по orgId.
 */
export async function exportDb(
  session: SessionContext,
  module: string,
): Promise<{ db: ReportDb; reader: "user" | "service" } | null> {
  const reader = chooseExportReader(session, module);
  if (reader === "forbidden") return null;
  if (reader === "user") return { db: await createClient(), reader };
  return { db: createAdminClient() as unknown as ReportDb, reader };
}

/**
 * Гард + журнал для маршрута выгрузки организации. Возвращает клиента чтения или
 * готовый отказ: 403 — нет права/вне границы, 503 — журнал не записан (fail-closed,
 * файл не собирается вовсе). Сессию маршрут получает сам: 401 «не вошёл» у API и
 * редирект мидлвара у страниц различаются.
 */
export async function beginReportExport(
  session: SessionContext,
  opts: { module: string; report: string; details?: Record<string, unknown> },
): Promise<{ ok: true; orgId: string; db: ReportDb; reader: "user" | "service" } | { ok: false; response: Response }> {
  const org = session.organization;
  if (!org) return { ok: false, response: new Response("Forbidden", { status: 403 }) };
  // Наблюдатель провайдера без сессии поддержки: право смотреть есть, выносить
  // файлом — нет. Причину называем (/qa 02.10): «нет права» звучало бы как
  // «попроси администратора», а выход — открыть сессию поддержки.
  if (isObserverWithoutSupport(session)) {
    return {
      ok: false,
      response: new Response("Forbidden", {
        status: 403,
        headers: { "x-error-code": "rptSupportOnly", "cache-control": "no-store" },
      }),
    };
  }
  const access = await exportDb(session, opts.module);
  if (!access) return { ok: false, response: new Response("Forbidden", { status: 403 }) };
  const locale = resolveLocale(session.profile?.locale);
  const logged = await recordReportExport(session, {
    organizationId: org.id,
    entityType: "organization",
    entityId: org.id,
    report: opts.report,
    details: { reader: access.reader, locale, ...opts.details },
  });
  if (!logged) {
    return {
      ok: false,
      response: new Response(t(locale, REPORT_AUDIT_FAILED), {
        status: 503,
        headers: {
          "content-type": "text/plain; charset=utf-8",
          "x-error-code": REPORT_AUDIT_FAILED,
          "cache-control": "no-store",
        },
      }),
    };
  }
  // Статистика активности (спек § 9: действие — в справочнике). trackAction не кидает и
  // молчит для провайдера; журнал выгрузки уже записан, так что файл от неё не зависит.
  await trackAction(session, REPORT_EXPORTED_ACTION, "ok");
  return { ok: true, orgId: org.id, db: access.db, reader: access.reader };
}
