import { redirect } from "next/navigation";
import { getSessionContext, isAdmin, hasModuleAccess } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { HubLink } from "@/components/ui/hub-link";
import { ComingSoonItem } from "@/components/ui/coming-soon-item";

// Хаб «Тankkarten» по схеме Миши (колонка 3): живой пункт — учёт заправок и
// расхода; остальное (карты как объекты, аудит, нормативы, PIN) — заглушки.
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
      {canFuel && (
        <HubLink
          href="/fuel"
          icon="fuel"
          title={t(locale, "fuel")}
          desc={t(locale, "cardsFuelDesc")}
        />
      )}
      <ComingSoonItem
        icon="card"
        title={t(locale, "cardsRegistry")}
        desc={t(locale, "cardsRegistryDesc")}
        {...soon}
      />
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
      <ComingSoonItem
        icon="file"
        title={t(locale, "cardsHandover")}
        desc={t(locale, "cardsHandoverDesc")}
        {...soon}
      />
      <ComingSoonItem
        icon="key"
        title={t(locale, "cardsPin")}
        desc={t(locale, "cardsPinDesc")}
        {...soon}
      />
    </div>
  );
}
