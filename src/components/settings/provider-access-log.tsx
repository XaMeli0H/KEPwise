// Прозрачность DSGVO: владелец/админ видит, когда и зачем провайдер заходил в его данные.
//
// Журнал показывает клиенту ТОЛЬКО реальный доступ к его данным: вход в организацию,
// сессия поддержки, запрос доступа. Административные действия провайдера (лимиты,
// подписка, промокоды, ключи, настройки орг) к данным клиента не относятся и сюда
// НЕ попадают.
import { AppIcon } from "@/components/ui/app-icon";
import type { OrgSessionContext } from "@/lib/auth/session";
import { formatDateTime } from "@/lib/i18n/datetime";
import type { Locale } from "@/lib/i18n/locales";
import { t } from "@/lib/i18n/messages";
import { createClient } from "@/lib/supabase/server";

const DATA_ACCESS_ACTIONS = [
  "enter_org",
  "support_start",
  "support_end",
  "request_access",
  "chat_read",
  // Связка фирм (236): провайдер предлагает и рвёт её для обеих сторон — это действие
  // над данными клиента (передачи между его фирмами), и админ фирмы видит его в журнале.
  "propose_company_link",
  "dissolve_company_link",
  // Жалоба в чате (274): платформа удалила сообщение фирмы — действие над её
  // данными. `chat_report_handled` сюда не входит: раскрыло бы факт жалобы.
  "chat_report_delete",
];
const ACCESS_ACTION_KEY: Record<string, string> = {
  enter_org: "accessEnterOrg",
  support_start: "accessSupportStart",
  support_end: "accessSupportEnd",
  // Чат фирмы (202): каждый заход поддержки KEPwise в чат фирмы.
  chat_read: "accessChatRead",
  request_access: "accessRequestAccess",
  propose_company_link: "accessProposeCompanyLink",
  dissolve_company_link: "accessDissolveCompanyLink",
  chat_report_delete: "accessChatReportDelete",
};

export async function ProviderAccessLog({ session, locale }: { session: OrgSessionContext; locale: Locale }) {
  const supabase = await createClient();
  const { data: accessLog } = await supabase
    .from("platform_access_log")
    .select("action, reason, created_at")
    .eq("organization_id", session.organization.id)
    .in("action", DATA_ACCESS_ACTIONS)
    .order("created_at", { ascending: false })
    .limit(30);
  const rows = (accessLog ?? []).map((e, i) => (
    <li key={i} className="flex justify-between gap-2">
      <span className="min-w-0 truncate">
        {t(locale, ACCESS_ACTION_KEY[e.action] ?? e.action)}
        {e.reason ? ` · ${e.reason}` : ""}
      </span>
      <span className="shrink-0 tabular-nums">{formatDateTime(e.created_at, session.organization.timezone, locale)}</span>
    </li>
  ));
  return (
    <section className="rounded-2xl bg-card p-4 shadow-sm">
      <p className="mb-1 text-sm font-medium"><AppIcon name="shield" className="inline size-4 -translate-y-px" /> {t(locale, "providerAccessTitle")}</p>
      <p className="mb-3 text-xs text-muted-foreground">{t(locale, "providerAccessHint")}</p>
      {rows.length > 0 ? (
        <>
          {/* Последние 5 — сразу, остальное свёрнуто. */}
          <ul className="space-y-1 text-xs text-muted-foreground">{rows.slice(0, 5)}</ul>
          {rows.length > 5 && (
            <details className="mt-1.5">
              <summary className="cursor-pointer text-xs font-medium text-accent">
                {t(locale, "showMore")} ({rows.length - 5})
              </summary>
              <ul className="mt-1.5 space-y-1 text-xs text-muted-foreground">{rows.slice(5)}</ul>
            </details>
          )}
        </>
      ) : (
        <p className="text-xs text-muted-foreground">{t(locale, "providerAccessNone")}</p>
      )}
    </section>
  );
}
