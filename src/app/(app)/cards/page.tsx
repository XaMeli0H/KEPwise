import { redirect } from "next/navigation";
import { getSessionContext, isAdmin, hasModuleAccess } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { HubLink } from "@/components/ui/hub-link";
import { ComingSoonItem } from "@/components/ui/coming-soon-item";

// Хаб «Tankkarten» (колонка 3 схемы Миши). Порядок пунктов — из спека аудита
// топлива (§ 7): реестр карт, «Заправки» (каждая заправка из выписки провайдера),
// «Договорные цены», внизу — старый месячный «Учёт по машинам».
// «Выписки» отдельным пунктом не дублируем: на них ведёт экран «Заправки», как и
// передача карты с PIN живут ВНУТРИ карточки карты. Аудит находок и нормативы
// остаются заглушками до своих фаз.
export default async function CardsPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  const locale = resolveLocale(session.profile?.locale);
  const canFuel = isAdmin(session) || hasModuleAccess(session, "fuel");
  // Вкладка «Tankkarten» в навигации скрыта без canFuel (app-shell.tsx) — без
  // редиректа страница всё равно открывалась бы прямым URL и показывала одни
  // заглушки, хотя доступа к разделу нет.
  if (!canFuel) redirect("/tools");
  const soon = { badge: t(locale, "comingSoon"), note: t(locale, "comingSoonNote") };

  return (
    <div className="space-y-3">
      <div>
        <h1 className="text-xl font-semibold">{t(locale, "cardsNav")}</h1>
        <p className="text-sm text-muted-foreground">{t(locale, "cardsSubtitle")}</p>
      </div>
      <HubLink
        href="/cards/registry"
        icon="card"
        title={t(locale, "cardsRegistry")}
        desc={t(locale, "cardsRegistryDesc")}
      />
      {canFuel && (
        <>
          <HubLink
            href="/fuel/transactions"
            icon="fuel"
            title={t(locale, "fuelTransactionsTitle")}
            desc={t(locale, "fuelTransactionsDesc")}
          />
          <HubLink
            href="/fuel/prices"
            icon="list"
            title={t(locale, "fuelPricesTitle")}
            desc={t(locale, "fuelPricesDesc")}
          />
          <HubLink
            href="/fuel"
            icon="truck"
            title={t(locale, "cardsFuelLog")}
            desc={t(locale, "cardsFuelDesc")}
          />
        </>
      )}
      <ComingSoonItem
        icon="chart"
        title={t(locale, "cardsAudit")}
        desc={t(locale, "cardsAuditDesc")}
        {...soon}
      />
      <ComingSoonItem
        icon="gauge"
        title={t(locale, "cardsNorm")}
        desc={t(locale, "cardsNormDesc")}
        {...soon}
      />
    </div>
  );
}
