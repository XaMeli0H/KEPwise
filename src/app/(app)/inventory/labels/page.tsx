// «QR-наклейки» (спек «Инвентарь» § 9, п. 3, § 11): выбрать вещи, формат листа и
// стартовую позицию, скачать PDF, потом отметить «Наклейки наклеены». Здесь же —
// выгрузка Verzeichnis для Steuerberater: обе бумаги из реестра живут в одном месте.
import { redirect } from "next/navigation";
import { canEditModule, getSessionContext, hasModuleAccess, type OrgSessionContext } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { todayIn } from "@/lib/i18n/datetime";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { defaultFiscalYear } from "@/lib/inventory/export-rows";
import { loadRegister } from "@/lib/inventory/query";
import { ExportPanel } from "./export-panel";
import { LabelsClient, type LabelRow } from "./labels-client";

export default async function InventoryLabelsPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!hasModuleAccess(session, "inventory")) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  const canEdit = canEditModule(session, "inventory");

  const view = await loadRegister(session as OrgSessionContext, {});
  const today = todayIn(session.organization.timezone);
  const rows: LabelRow[] = view.items.map((i) => ({
    id: i.id,
    number: i.inventory_number,
    name: i.name,
    place: i.placeName,
    own: i.number_source === "own",
    applied: i.label_applied_at != null,
  }));

  const thisYear = Number(today.slice(0, 4));
  const years = [thisYear, thisYear - 1, thisYear - 2, thisYear - 3, thisYear - 4];

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">{t(locale, "invLblTitle")}</h1>
        <p className="text-sm text-muted-foreground">{t(locale, "invLblSubtitle")}</p>
      </div>
      <LabelsClient items={rows} canEdit={canEdit} />
      {/* Якорь для пункта «Реестр для Steuerberater» в меню реестра. */}
      <div id="inv-export" className="scroll-mt-4">
        <ExportPanel years={years} defaultYear={defaultFiscalYear(today)} />
      </div>
    </div>
  );
}
