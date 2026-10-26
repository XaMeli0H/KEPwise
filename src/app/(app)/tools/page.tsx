import Link from "next/link";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { cabinetHref, requestHost } from "@/lib/auth/admin-host";
import { canEditModule, companyModuleLevel, getSessionContext, isAdmin, hasModuleAccess } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { signOut } from "@/lib/actions/auth";
import { CompanySwitchButton } from "@/components/layout/company-switcher";
import { AppIcon } from "@/components/ui/app-icon";
import { HubLink } from "@/components/ui/hub-link";
import { ToolsInstallItem } from "@/components/tools/install-item";
import { showReportsHub } from "@/lib/reports/registry";
import { kepgeoEnabledFor } from "@/lib/telematics/positions-query";

// Пятая вкладка — «Инструменты». Плоский список без секций (решение 12.09):
// инвентаризация, календарь, Tagesgeschäft (Claims + Warenschaden + Auto Check-up одним
// входом, 13.09), Compliance requirements (Datenschutz + Jahresunterweisung, 13.09), инструктажи, страховки, Marktzugang, «Arbeitszeit & Lohn» (учёт
// времени + Mindestlohn одним входом). Внизу — «Система»: настройки, команда,
// ответственные, импорт, платформа, установка, выход.
export default async function ToolsPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  const locale = resolveLocale(session.profile?.locale);
  const admin = isAdmin(session);
  // Разделы настроек с 14.09 (145) открывает и своё право, не только админ.
  const canTeam = admin || hasModuleAccess(session, "team");
  const canResp = admin || hasModuleAccess(session, "responsibilities");
  const canSchedule = admin || hasModuleAccess(session, "scheduling");
  const canFuel = admin || hasModuleAccess(session, "fuel");
  // Marktzugang — своё право с 207 (налоговые справки компании не для бригадира).
  const canMarktzugang = admin || hasModuleAccess(session, "marktzugang");
  // У фирмы с KEPgeo вкладку «Мастерская» занимает карта — мастерская здесь.
  // Мастерская общая на фирму — право в любой её локации (как решают её страницы).
  const canWorkshop = admin || companyModuleLevel(session, "maintenance") !== null;
  const workshopHere = canWorkshop && (await kepgeoEnabledFor(session.company?.id ?? session.organization.id));
  const canInsurance = admin || hasModuleAccess(session, "insurance");
  const canIncidents = admin || hasModuleAccess(session, "incidents");
  // «Инвентарь» — своё право (223): без него входа нет, прямой адрес уводит на homePath.
  const canInventory = admin || hasModuleAccess(session, "inventory");
  // «Рабочее время» — своё право (232): ставки и брутто не для остальных.
  const canWorktime = admin || hasModuleAccess(session, "worktime");

  return (
    <div className="space-y-3">
      <div>
        <h1 className="page-title">{t(locale, "toolsNav")}</h1>
        <p className="text-sm text-muted-foreground">{t(locale, "toolsSubtitle")}</p>
      </div>

      {canInventory && (
        <HubLink href="/inventory" icon="list" title={t(locale, "toolsInventur")} desc={t(locale, "toolsInventurSub")} />
      )}
      {workshopHere && <HubLink href="/workshop" icon="wrench" title={t(locale, "workshopNav")} desc={t(locale, "workshopSubtitle")} />}
      {canSchedule && <HubLink href="/scheduling" icon="calendar" title={t(locale, "calendarNav")} desc={t(locale, "toolsCalendarDesc")} />}
      <HubLink href="/daily" icon="package" title={t(locale, "toolsDaily")} desc={t(locale, "toolsDailyDesc")} />
      <HubLink
        href="/compliance-management"
        icon="lock"
        title={t(locale, "toolsComplianceMgmt")}
        desc={t(locale, "toolsComplianceMgmtDesc")}
      />
      {canInsurance && <HubLink href="/insurance" icon="shield" title={t(locale, "insTitle")} desc={t(locale, "toolsInsuranceDesc")} />}
      {canIncidents && <HubLink href="/incidents" icon="siren" title={t(locale, "incidents")} desc={t(locale, "toolsIncidentsDesc")} />}
      {canMarktzugang && <HubLink href="/marktzugang" icon="list" title={t(locale, "marktzugang")} desc={t(locale, "toolsMarktzugangDesc")} />}
      {canWorktime && (
        <HubLink
          href="/worktime"
          icon="clock"
          title={t(locale, "toolsWorktime")}
          desc={t(locale, "toolsWorktimeDesc")}
        />
      )}

      <p className="px-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
        {t(locale, "toolsSectionSystem")}
      </p>
      <div className="rounded-2xl bg-card p-1.5 shadow-sm">
        <HubRow href="/settings" icon="settings" label={t(locale, "settings")} />
        {/* «Команда и права» — один вход с вкладками «Люди · Права · Ответственные»
            (редизайн 29.09). С одним правом «Ответственные» ведёт прямо туда. */}
        {canTeam ? (
          <HubRow href="/settings/team" icon="shield" label={t(locale, "team")} />
        ) : (
          canResp && <HubRow href="/settings/responsibilities" icon="target" label={t(locale, "responsibilities")} />
        )}
        {showReportsHub(session) && <HubRow href="/reports" icon="chart" label={t(locale, "reportsNav")} />}
        {/* Импорт: лист «Инвентарь» в шаблоне — по праву правки «Инвентаря» (225). */}
        {(admin || canFuel || canEditModule(session, "inventory") || canEditModule(session, "incidents")) && (
          <HubRow href="/import" icon="import" label={t(locale, "importNav")} />
        )}
        {session.isPlatformAdmin && (
          // На клиентском хосте кабинета нет — ведём на админский.
          <HubRow href={cabinetHref(requestHost(await headers()))} icon="globe" label={t(locale, "platform")} />
        )}
        <ToolsInstallItem />
        {/* Сменить фирму и выйти из аккаунта — РАЗНЫЕ действия, и стоят рядом
            (решение владельца 23.09): человек, работающий в двух фирмах, раньше
            выходил из аккаунта только чтобы попасть во вторую. Кнопки нет, когда
            фирма одна. */}
        {session.companies.length > 1 && (
          <div className="px-3 py-1">
            <CompanySwitchButton companies={session.companies} activeId={session.organization?.id ?? null} />
          </div>
        )}
        <form action={signOut}>
          <button
            type="submit"
            className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-medium text-muted-foreground hover:bg-muted"
          >
            <AppIcon name="logout" className="size-5" />
            {t(locale, "logout")}
          </button>
        </form>
      </div>
    </div>
  );
}

// Компактная строка секции «Система» — в стиле пунктов бывшего шита «Ещё».
function HubRow({
  href,
  icon,
  label,
}: {
  href: string;
  icon: React.ComponentProps<typeof AppIcon>["name"];
  label: string;
}) {
  return (
    <Link
      href={href}
      className="flex items-center gap-3 rounded-xl px-3 py-3 text-sm font-medium text-foreground hover:bg-muted"
    >
      <AppIcon name={icon} className="size-5" />
      {label}
    </Link>
  );
}
