// «QR-наклейки» (спек «Инвентарь» § 9, п. 3, § 11; спек 2026-10-07-ptouch-labels § 8):
// «Куда печатаем» — лента Brother P-touch по профилю фирмы или лист A4, выбрать вещи,
// скачать PDF, потом отметить «Наклейки наклеены». Здесь же — «Принтеры фирмы» и
// выгрузка Verzeichnis для Steuerberater: обе бумаги из реестра живут в одном месте.
import { redirect } from "next/navigation";
import {
  canEditModule,
  canWrite,
  getSessionContext,
  hasModuleAccess,
  hasModuleEditRight,
  type OrgSessionContext,
} from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { isObserverWithoutSupport } from "@/lib/auth/report-access";
import { todayIn } from "@/lib/i18n/datetime";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { defaultFiscalYear } from "@/lib/inventory/export-rows";
import { labelProfileOrgId, loadLabelProfiles } from "@/lib/inventory/label-profiles-server";
import { wantsPrinterForm } from "@/lib/inventory/label-target";
import { loadRegister } from "@/lib/inventory/query";
import type { InventoryLabelProfile } from "@/types/inventory";
import { ExportPanel } from "./export-panel";
import { LabelsClient, type LabelRow } from "./labels-client";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_PROFILES: InventoryLabelProfile[] = [];

export default async function InventoryLabelsPage({ searchParams }: { searchParams: Promise<{ item?: string | string[]; add?: string | string[] }> }) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!hasModuleAccess(session, "inventory")) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  const canEdit = canEditModule(session, "inventory");
  // Право правки есть, но подписка только для чтения: причина — оплата, а не права.
  const readOnly = !canWrite(session) && hasModuleEditRight(session, "inventory");
  // Наблюдатель провайдера без сессии поддержки печатать не может (маршрут ответит 403):
  // профили ему не читаем вовсе, блок «Куда печатаем» закрыт словами (спек § 5).
  const observer = isObserverWithoutSupport(session);
  const orgSession = session as OrgSessionContext;

  const [view, profiles, sp] = await Promise.all([
    loadRegister(orgSession, {}),
    observer ? NO_PROFILES : loadLabelProfiles(orgSession),
    searchParams,
  ]);
  const today = todayIn(session.organization.timezone);
  const rows: LabelRow[] = view.items.map((i) => ({
    id: i.id,
    number: i.inventory_number,
    name: i.name,
    place: i.placeName,
    own: i.number_source === "own",
    applied: i.label_applied_at != null,
    qrCode: i.qr_code,
  }));
  // `?item=<uuid>` — пришли из карточки вещи: выбрана только она (если она в реестре).
  const item = typeof sp.item === "string" && UUID_RE.test(sp.item) ? sp.item : null;
  const preselect = item && rows.some((r) => r.id === item) ? item : null;
  // `?add=printer` — «Добавить» из листа печати: сразу форма нового принтера (только с правкой).
  const openPrinterForm = wantsPrinterForm(sp.add, { canEdit, observer });

  const thisYear = Number(today.slice(0, 4));
  const years = [thisYear, thisYear - 1, thisYear - 2, thisYear - 3, thisYear - 4];

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">{t(locale, "invLblTitle")}</h1>
        <p className="text-sm text-muted-foreground">{t(locale, "invLblSubtitle")}</p>
      </div>
      <LabelsClient
        items={rows}
        canEdit={canEdit}
        readOnly={readOnly}
        profiles={profiles}
        companyId={labelProfileOrgId(orgSession)}
        observer={observer}
        preselect={preselect}
        openPrinterForm={openPrinterForm}
      />
      {/* Якорь для пункта «Реестр для Steuerberater» в меню реестра. */}
      <div id="inv-export" className="scroll-mt-4">
        <ExportPanel years={years} defaultYear={defaultFiscalYear(today)} />
      </div>
    </div>
  );
}
