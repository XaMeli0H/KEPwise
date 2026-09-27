import Link from "next/link";
import { redirect } from "next/navigation";
import { canEditModule, getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { BRIEFING_GROUPS, BRIEFING_GROUP_TITLE_KEY } from "@/lib/briefings/groups";
import { HubLink } from "@/components/ui/hub-link";
import { AppIcon, type AppIconName } from "@/components/ui/app-icon";

// «Compliance requirements» (по-английски во всех локалях, кроме русской —
// «Требования по соблюдению законодательства и нормативов», решение владельца
// 13.09).
//
// Решение владельца 28.09: первым экраном раздела — сразу ДВЕ строки инструктажей,
// «Einarbeitung» и «Jährliche Unterweisung», в виде строк хаба (как «Werkstatt»):
// значок, название, подпись, стрелка. Цифры — уже внутри группы («туда заходим и
// видим инфу»), поэтому страница не читает охват и открывается сразу. Обзор (карта
// охвата и журнал ведомостей) и «Свой инструктаж» — маленькими ссылками ниже.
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

  const rows: { group: "einarbeitung" | "jaehrlich"; icon: AppIconName; hintKey: string }[] = [
    { group: "einarbeitung", icon: "user", hintKey: "briefingGroupEinarbeitungHint" },
    { group: "jaehrlich", icon: "calendar", hintKey: "briefingGroupJaehrlichHint" },
  ];

  return (
    <div className="space-y-3">
      <div>
        <h1 className="text-xl font-semibold">{t(locale, "toolsComplianceMgmt")}</h1>
        <p className="text-sm text-muted-foreground">{t(locale, "toolsComplianceMgmtDesc")}</p>
      </div>

      {/* Без права раздела — те же строки, но без ссылок и стрелки, с объяснением
          ниже: живая ссылка обещала бы то, чего клик не даст. */}
      {rows.map(({ group, icon, hintKey }) => {
        const title = t(locale, BRIEFING_GROUP_TITLE_KEY[group]);
        const desc = tFormat(locale, hintKey, { n: BRIEFING_GROUPS[group].length });
        return canBriefings ? (
          <HubLink key={group} href={`/compliance-management/briefings/${group}`} icon={icon} title={title} desc={desc} />
        ) : (
          <div key={group} className="flex items-center gap-3 rounded-2xl bg-card p-4 opacity-70 shadow-sm">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-accent/15 text-accent">
              <AppIcon name={icon} className="size-5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium text-foreground">{title}</span>
              <span className="mt-0.5 block text-xs text-muted-foreground">{desc}</span>
            </span>
          </div>
        );
      })}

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
