import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionContext, isAdmin, hasModuleAccess } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { signOut } from "@/lib/actions/auth";
import { AppIcon } from "@/components/ui/app-icon";
import { HubLink } from "@/components/ui/hub-link";
import { ComingSoonItem } from "@/components/ui/coming-soon-item";
import { ToolsInstallItem } from "@/components/tools/install-item";

// Пятая колонка схемы Миши — «All tools»: инвентаризация, Tagesgeschäft,
// инструктажи, комплаенс. Сюда же переехали пункты бывшего шита «Ещё»
// (настройки, команда, платформа, установка, выход) — секция «Система».
export default async function ToolsPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  const locale = resolveLocale(session.profile?.locale);
  const admin = isAdmin(session);
  const canSchedule = admin || hasModuleAccess(session, "scheduling");
  const canFuel = admin || hasModuleAccess(session, "fuel");
  const canClaims = admin || hasModuleAccess(session, "claims");
  const canCompliance = admin || hasModuleAccess(session, "compliance");
  const canInsurance = admin || hasModuleAccess(session, "insurance");
  const canInspection =
    admin || hasModuleAccess(session, "inspection") || hasModuleAccess(session, "fleet");
  const soon = { badge: t(locale, "comingSoon"), note: t(locale, "comingSoonNote") };

  const sectionLabel = "px-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground";

  return (
    <div className="space-y-3">
      <div>
        <h1 className="text-xl font-semibold">{t(locale, "toolsNav")}</h1>
        <p className="text-sm text-muted-foreground">{t(locale, "toolsSubtitle")}</p>
      </div>

      {/* Инвентаризация одной строкой (12.09): склад, общая, офисная — пока
          заглушки, разрабатываем позже. Проверка оснастки ушла внутрь неё. */}
      <p className={sectionLabel}>{t(locale, "toolsSectionInventory")}</p>
      <ComingSoonItem
        icon="list"
        title={t(locale, "toolsInventur")}
        desc={`${t(locale, "toolsInventurSub")} — ${t(locale, "toolsInventurDesc")}`}
        {...soon}
      />

      <p className={sectionLabel}>{t(locale, "toolsSectionOps")}</p>
      {canSchedule && <HubLink href="/scheduling" icon="calendar" title={t(locale, "scheduling")} />}
      {canInspection && <HubLink href="/inspection" icon="inspection" title={t(locale, "walkaround")} />}
      {(admin || canFuel) && <HubLink href="/import" icon="import" title={t(locale, "importNav")} />}

      {/* Tagesgeschäft — секция, не хаб (прогулка 12.09): Claims и UHB.
          Уведомлений здесь нет намеренно: колокольчик в шапке виден на любом
          экране, а второй вход в тот же раздел только удлиняет список. */}
      <p className={sectionLabel}>{t(locale, "toolsSectionDaily")}</p>
      {canClaims && <HubLink href="/complaints" icon="package" title={t(locale, "claims")} />}
      <ComingSoonItem
        icon="file"
        title={t(locale, "toolsUhb")}
        desc={t(locale, "toolsUhbDesc")}
        {...soon}
      />

      <p className={sectionLabel}>{t(locale, "toolsSectionTraining")}</p>
      <ComingSoonItem
        icon="lock"
        title={t(locale, "toolsDatenschutz")}
        desc={t(locale, "toolsDatenschutzDesc")}
        {...soon}
      />
      <ComingSoonItem
        icon="bulb"
        title={t(locale, "toolsAnnualTraining")}
        desc={t(locale, "toolsAnnualTrainingDesc")}
        {...soon}
      />

      {canInsurance && (
        <>
          <p className={sectionLabel}>{t(locale, "toolsSectionInsurance")}</p>
          <HubLink href="/insurance" icon="shield" title={t(locale, "insTitle")} />
        </>
      )}

      <p className={sectionLabel}>{t(locale, "toolsSectionCompliance")}</p>
      {canCompliance && <HubLink href="/marktzugang" icon="list" title={t(locale, "marktzugang")} />}
      <ComingSoonItem
        icon="clock"
        title={t(locale, "toolsArbeitszeiten")}
        desc={t(locale, "toolsArbeitszeitenDesc")}
        {...soon}
      />
      <ComingSoonItem
        icon="euro"
        title={t(locale, "toolsMindestlohn")}
        desc={t(locale, "toolsMindestlohnDesc")}
        {...soon}
      />

      <p className={sectionLabel}>{t(locale, "toolsSectionSystem")}</p>
      <div className="rounded-2xl bg-card p-1.5 shadow-sm">
        <HubRow href="/settings" icon="settings" label={t(locale, "settings")} />
        {admin && <HubRow href="/settings/team" icon="shield" label={t(locale, "team")} />}
        {admin && (
          <HubRow href="/settings/responsibilities" icon="target" label={t(locale, "responsibilities")} />
        )}
        {session.isPlatformAdmin && <HubRow href="/platform" icon="globe" label={t(locale, "platform")} />}
        <ToolsInstallItem />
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
