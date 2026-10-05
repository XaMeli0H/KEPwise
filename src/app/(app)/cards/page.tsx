import { redirect } from "next/navigation";
import { getSessionContext, isAdmin, hasModuleAccess } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { HubLink } from "@/components/ui/hub-link";
import { SectionMenu } from "@/components/ui/section-menu";

// Хаб «Tankkarten» (колонка 3 схемы Миши). Порядок пунктов — из спека аудита
// топлива (§ 7): реестр карт, «Заправки», «Аудит», «Обход одометра», «Договорные
// цены», «Настройки аудита», внизу — старый месячный «Учёт по машинам».
// «Выписки» отдельным пунктом не дублируем: на них ведёт экран «Заправки», как и
// передача карты с PIN живут ВНУТРИ карточки карты. Заглушек «Скоро» здесь больше
// нет: фазы 2 и 3 выпущены, а «Аналитика» (фаза 5) встала своим пунктом сразу за
// «Аудитом» — туда уже есть что открыть.
export default async function CardsPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  const locale = resolveLocale(session.profile?.locale);
  const canFuel = isAdmin(session) || hasModuleAccess(session, "fuel");
  // Вкладка «Tankkarten» в навигации скрыта без canFuel (app-shell.tsx) — без
  // редиректа страница всё равно открывалась бы прямым URL и показывала одни
  // заглушки, хотя доступа к разделу нет.
  if (!canFuel) redirect("/tools");

  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{t(locale, "cardsNav")}</h1>
          <p className="text-sm text-muted-foreground">{t(locale, "cardsSubtitle")}</p>
        </div>
        {/* Реестр карт в PDF (02.10) — для чтения и печати; передачи карт за период (05.10) —
            экран с периодом, поиском и выгрузкой. */}
        <SectionMenu
          items={[
            { label: t(locale, "listPdf"), href: "/api/lists/cards", icon: "download" },
            { label: t(locale, "fcHoTitle"), href: "/cards/handovers", icon: "swap" },
          ]}
        />
      </div>
      <HubLink
        href="/cards/registry"
        icon="card"
        title={t(locale, "cardsRegistry")}
        desc={t(locale, "cardsRegistryDesc")}
      />
      {/* Передачи карт (05.10): посмотреть за период прямо на экране — сразу под реестром,
          потому что спрашивают о тех же картах («у кого была карта в сентябре»). */}
      <HubLink href="/cards/handovers" icon="swap" title={t(locale, "fcHoTitle")} desc={t(locale, "fcHoDesc")} />
      {canFuel && (
        <>
          <HubLink
            href="/fuel/transactions"
            icon="fuel"
            title={t(locale, "fuelTransactionsTitle")}
            desc={t(locale, "fuelTransactionsDesc")}
          />
          <HubLink
            href="/fuel/audit"
            icon="chart"
            title={t(locale, "cardsAudit")}
            desc={t(locale, "cardsAuditDesc")}
          />
          {/* «Аналитика» — рядом с «Аудитом»: аудит отвечает «что разбирать», аналитика —
              «кто вне своей группы», и смотрят их одно за другим. */}
          <HubLink
            href="/fuel/analytics"
            icon="target"
            title={t(locale, "fuelAnalyticsTitle")}
            desc={t(locale, "fuelAnalyticsDesc")}
          />
          {/* Плитки «Обход одометра» здесь больше нет (решение владельца 21.09):
              показание снимают на обходе машины — «Авто Check-up» (/inspection), где
              человек раз в месяц и так стоит рядом с машиной. Отдельный экран в хабе
              «Топливо» звал ко второму проходу по той же стоянке. */}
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
          {/* Пороги правил — САМЫМ последним пунктом (решение владельца 20.09): их
              трогают раз в полгода, а заправки, аудит и учёт смотрят каждую неделю.
              Настройка, стоящая среди рабочих экранов, отнимает у них первый взгляд. */}
          <HubLink
            href="/fuel/settings"
            icon="settings"
            title={t(locale, "cardsAuditSettings")}
            desc={t(locale, "cardsAuditSettingsDesc")}
          />
        </>
      )}
    </div>
  );
}
