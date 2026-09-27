import Link from "next/link";
import { redirect } from "next/navigation";
import { canEditModule, getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { todayIn } from "@/lib/i18n/datetime";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { getCoverage } from "@/lib/briefings/query";
import { coverageMap } from "@/lib/briefings/coverage";
import { groupCounters } from "@/lib/briefings/group-status";
import { BriefingGroupTiles } from "@/components/briefings/group-tiles";

// «Compliance requirements» (по-английски во всех локалях, кроме русской —
// «Требования по соблюдению законодательства и нормативов», решение владельца
// 13.09).
//
// Решение владельца 28.09: первым экраном раздела — сразу ДВЕ крупные кнопки
// инструктажей, «Einarbeitung» и «Jährliche Unterweisung», с теми же цифрами,
// что на обзоре инструктажей (`groupCounters` по той же карте покрытия), а не
// одна плитка «Инструктажи». Обзор (карта охвата и журнал ведомостей) остаётся
// маленькой ссылкой ниже, «Свой инструктаж» — тоже.
//
// Плитку «Защита данных» («в разработке») владелец убрал 22.09: инструктаж по
// защите данных уже лежит в библиотеке шаблонов. Страница открыта любому
// участнику, вход в инструктажи — по праву.
export default async function ComplianceManagementPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  const locale = resolveLocale(session.profile?.locale);
  const canBriefings = isAdmin(session) || hasModuleAccess(session, "compliance");
  const canEdit = canEditModule(session, "compliance");

  // Один запрос охвата (внутри — одной волной: штат, подписи, ведомости) и
  // только с правом: без него цифры не показываются, а чужие данные читать
  // незачем.
  let counters: ReturnType<typeof groupCounters> | null = null;
  if (canBriefings) {
    const today = todayIn(session.organization.timezone);
    const coverage = await getCoverage(await createClient(), session.organization.id, today);
    counters = groupCounters(coverageMap(coverage.employees, coverage.rows, today));
  }

  return (
    <div className="space-y-3">
      <div>
        <h1 className="text-xl font-semibold">{t(locale, "toolsComplianceMgmt")}</h1>
        <p className="text-sm text-muted-foreground">{t(locale, "toolsComplianceMgmtDesc")}</p>
      </div>

      {/* Без права раздела — те же две карточки, но без ссылок и цифр, с
          объяснением: живая ссылка обещала бы то, чего клик не даст. */}
      <BriefingGroupTiles locale={locale} counters={counters} />

      {canBriefings ? (
        <div className="flex flex-col items-start gap-1">
          <Link
            href="/compliance-management/briefings"
            className="inline-flex min-h-11 items-center text-sm text-muted-foreground underline"
          >
            {t(locale, "briefingOverviewLink")}
          </Link>
          {canEdit && (
            <Link
              href="/compliance-management/briefings/new"
              className="inline-flex min-h-11 items-center text-sm font-medium text-accent underline"
            >
              {t(locale, "briefingCustomLink")}
            </Link>
          )}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">{t(locale, "briefingsNeedRight")}</p>
      )}
    </div>
  );
}
