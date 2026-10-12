import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { homePath } from "@/lib/auth/home";
import { getSessionContext, type OrgSessionContext } from "@/lib/auth/session";
import { isMobileDevice } from "@/lib/layout/desktop";
import { workshopPageRights } from "@/lib/workshop/require-server";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { HubLink } from "@/components/ui/hub-link";
import { WorkshopOverview, WorkshopOverviewDateLine } from "@/components/workshop/workshop-overview";

// Хаб «Werkstatt». На телефоне и планшете — четыре раздела списком (регламент и сводка
// гарантий — не отдельные плитки: регламент — вкладка внутри «Ремонтов», гарантия видна в
// ремонтах и оборудовании). На компьютере (не телефон по подсказке устройства И ширина от
// xl — как у дашбордов «Сотрудники» и «Автопарк») сверху стоит «Обзор»: плитки и блоки, а
// те же четыре раздела уходят узкой строкой вниз. На телефоне обзор живёт на
// `/workshop/overview`, строки «Обзор» в списке нет (спек 2026-10-12, § 2).
export default async function WorkshopPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  const org = session as OrgSessionContext;
  // Как у «Карт»: без права на модуль хаб не показываем — иначе прямой адрес
  // открывал бы ссылки, которые молча отскакивают. Право — «в любой организации фирмы».
  const [rights, h] = await Promise.all([workshopPageRights(org), headers()]);
  if (!rights.view) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  const desktop = !isMobileDevice({ chUaMobile: h.get("sec-ch-ua-mobile"), userAgent: h.get("user-agent") });
  // Описание раздела в узкой строке — в одну строку: четыре карточки одной высоты.
  const desc = desktop ? "xl:truncate" : undefined;
  // Название в той же строке переносится на вторую строку, стрелки нет: в карточке шириной
  // около 200 px «Склад запчастей» и «Оборудование и инвестиции» резались до «Склад за…».
  const title = desktop ? "xl:whitespace-normal xl:hyphens-auto xl:[overflow-wrap:anywhere]" : undefined;
  const chevron = desktop ? "xl:hidden" : undefined;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-3">
        <div>
          <h1 className="page-title">{t(locale, "workshopNav")}</h1>
          <p className="text-sm text-muted-foreground">{t(locale, "workshopSubtitle")}</p>
        </div>
        {desktop && <WorkshopOverviewDateLine session={org} className="hidden shrink-0 xl:block" />}
      </div>
      {/* Разделы — одни и те же ссылки на всех экранах: на телефоне списком, на ПК строкой под обзором. */}
      <nav
        aria-label={t(locale, "wsOvSections")}
        className={`flex flex-col gap-3 ${desktop ? "xl:order-last xl:grid xl:grid-cols-4 xl:[&>a]:min-w-0" : ""}`}
      >
        <HubLink
          href="/workshop/repairs"
          icon="wrench"
          title={t(locale, "workshopRepairs")}
          desc={t(locale, "repairHubDesc")}
          descClassName={desc}
          titleClassName={title}
          chevronClassName={chevron}
        />
        <HubLink
          href="/workshop/stock"
          icon="archive"
          title={t(locale, "workshopStock")}
          desc={t(locale, "workshopStockDesc")}
          descClassName={desc}
          titleClassName={title}
          chevronClassName={chevron}
        />
        <HubLink
          href="/workshop/purchases"
          icon="euro"
          title={t(locale, "wsPurchases")}
          desc={t(locale, "wsPurchasesDesc")}
          descClassName={desc}
          titleClassName={title}
          chevronClassName={chevron}
        />
        <HubLink
          href="/workshop/equipment"
          icon="package"
          title={t(locale, "workshopEquipment")}
          desc={t(locale, "workshopEquipmentDesc")}
          descClassName={desc}
          titleClassName={title}
          chevronClassName={chevron}
        />
      </nav>
      {desktop && (
        <div data-dash className="hidden xl:block">
          <WorkshopOverview session={org} canEdit={rights.edit} layout="desktop" />
        </div>
      )}
    </div>
  );
}
