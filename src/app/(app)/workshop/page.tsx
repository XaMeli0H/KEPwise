// «Мастерская»: одна страница с вкладками Ремонты / Склад / Оборудование
// (по макету пользователя). Склад — плитки «стоимость / ниже минимума»,
// фильтр по машине (совместимость по модели) и категориям, карточки позиций.
import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, isAdmin, canEditModule } from "@/lib/auth/session";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { formatNumber } from "@/lib/i18n/datetime";
import { getStockOverview, getEquipmentList } from "@/lib/workshop/query";
import { isLowStock, itemFitsVehicle, stockValue } from "@/lib/workshop/logic";
import { WS_CATEGORY_KEY, WS_UNIT_KEY } from "@/lib/workshop/labels";
import { getRepairs } from "@/lib/maintenance/query";
import { StockItemForm } from "@/components/workshop/stock-item-form";
import { VehicleFilter } from "@/components/workshop/vehicle-filter";
import { EquipmentSection } from "@/components/workshop/equipment-section";
import { RepairsList } from "@/components/maintenance/repairs-list";
import { WORKSHOP_ITEM_CATEGORIES, type WorkshopItemCategory } from "@/types/database";

type Tab = "repairs" | "stock" | "equipment";

export default async function WorkshopPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; cat?: string; vehicle?: string; archived?: string }>;
}) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  const locale = resolveLocale(session.profile?.locale);
  const orgId = session.organization.id;
  const canView = isAdmin(session) || hasModuleAccess(session, "maintenance");
  const canEdit = canEditModule(session, "maintenance");
  const today = new Date().toISOString().slice(0, 10);

  const sp = await searchParams;
  const tab: Tab = sp.tab === "repairs" || sp.tab === "equipment" ? sp.tab : "stock";
  const cat = WORKSHOP_ITEM_CATEGORIES.includes(sp.cat as WorkshopItemCategory)
    ? (sp.cat as WorkshopItemCategory)
    : null;
  const vehicleId = sp.vehicle ?? "";
  const showArchived = sp.archived === "1";

  const tabCls = (active: boolean) =>
    `flex-1 rounded-full px-3 py-2 text-center text-sm font-medium transition ${
      active ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"
    }`;
  const tabHref = (tb: Tab) => (tb === "stock" ? "/workshop" : `/workshop?tab=${tb}`);

  return (
    <div className="space-y-3">
      <div>
        <h1 className="text-xl font-semibold">{t(locale, "workshopNav")}</h1>
        <p className="text-sm text-muted-foreground">{t(locale, "workshopSubtitle")}</p>
      </div>

      <div className="flex gap-1 rounded-full bg-muted/60 p-1">
        <Link href={tabHref("repairs")} className={tabCls(tab === "repairs")}>
          {t(locale, "workshopRepairs")}
        </Link>
        <Link href={tabHref("stock")} className={tabCls(tab === "stock")}>
          {t(locale, "remCatStock")}
        </Link>
        <Link href={tabHref("equipment")} className={tabCls(tab === "equipment")}>
          {t(locale, "wsEquipmentSection")}
        </Link>
      </div>

      {!canView && (
        <p className="rounded-2xl bg-card p-4 text-sm text-muted-foreground shadow-sm">
          {t(locale, "noAppAccess")}
        </p>
      )}

      {canView && tab === "stock" && (
        <StockTab
          orgId={orgId}
          locale={locale}
          canEdit={canEdit}
          cat={cat}
          vehicleId={vehicleId}
          showArchived={showArchived}
        />
      )}

      {canView && tab === "equipment" && (
        <EquipmentSection
          equipment={await getEquipmentList(orgId)}
          canEdit={canEdit}
          locale={locale}
          today={today}
        />
      )}

      {canView && tab === "repairs" && <RepairsTab orgId={orgId} locale={locale} canEdit={canEdit} />}
    </div>
  );
}

async function StockTab({
  orgId,
  locale,
  canEdit,
  cat,
  vehicleId,
  showArchived,
}: {
  orgId: string;
  locale: ReturnType<typeof resolveLocale>;
  canEdit: boolean;
  cat: WorkshopItemCategory | null;
  vehicleId: string;
  showArchived: boolean;
}) {
  const { items, archivedItems, models, vehicles } = await getStockOverview(orgId);
  const vehicle = vehicles.find((v) => v.id === vehicleId) ?? null;
  const base = showArchived ? archivedItems : items;
  const visible = base.filter(
    (i) => (!cat || i.category === cat) && (!vehicle || itemFitsVehicle(i.compatible_models, vehicle)),
  );
  const lowCount = items.filter((i) => isLowStock(i.balance, i.min_quantity)).length;
  const value = stockValue(items);

  const catHref = (c: WorkshopItemCategory | null) => {
    const p = new URLSearchParams();
    if (c) p.set("cat", c);
    if (vehicle) p.set("vehicle", vehicle.id);
    const qs = p.toString();
    return qs ? `/workshop?${qs}` : "/workshop";
  };
  const chip = (active: boolean) =>
    `inline-flex h-8 shrink-0 items-center whitespace-nowrap rounded-full border px-3 text-xs font-medium ${
      active ? "border-accent bg-accent text-accent-foreground" : "border-border bg-card text-muted-foreground"
    }`;

  return (
    <>
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-2xl bg-card p-3 shadow-sm">
          <p className="text-xs text-muted-foreground">{t(locale, "wsStockValue")}</p>
          <p className="mt-1 text-2xl font-bold tabular-nums">
            {formatNumber(value, locale, 0)} <span className="text-base font-normal">€</span>
          </p>
        </div>
        <div className="rounded-2xl bg-card p-3 shadow-sm">
          <p className="text-xs text-muted-foreground">{t(locale, "wsLowStock")}</p>
          <p className={`mt-1 text-2xl font-bold tabular-nums ${lowCount > 0 ? "text-danger" : "text-success"}`}>
            {lowCount}
          </p>
        </div>
      </div>

      <VehicleFilter vehicles={vehicles} value={vehicle?.id ?? ""} category={cat} />

      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        <Link href={catHref(null)} className={chip(!cat)}>
          {t(locale, "all")}
        </Link>
        {WORKSHOP_ITEM_CATEGORIES.map((c) => (
          <Link key={c} href={catHref(c)} className={chip(cat === c)}>
            {t(locale, WS_CATEGORY_KEY[c])}
          </Link>
        ))}
      </div>

      {canEdit && !showArchived && (
        <details className="group rounded-2xl bg-card p-4 shadow-sm">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-medium [&::-webkit-details-marker]:hidden">
            ＋ {t(locale, "wsAddItem")}
            <span className="text-xs text-muted-foreground transition group-open:rotate-90">›</span>
          </summary>
          <div className="mt-3">
            <StockItemForm models={models} />
          </div>
        </details>
      )}

      <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
        {t(locale, "repairParts")}
        {vehicle
          ? ` · ${vehicle.plate_number} · ${tFormat(locale, "wsFitsCount", { count: String(visible.length) })}`
          : ` · ${visible.length}`}
      </p>

      {visible.length === 0 && (
        <p className="rounded-2xl bg-card p-4 text-sm text-muted-foreground shadow-sm">
          {t(locale, "wsNoItems")}
        </p>
      )}

      <div className="space-y-2">
        {visible.map((item) => {
          const low = isLowStock(item.balance, item.min_quantity);
          const digits = item.unit === "liter" ? 1 : 0;
          return (
            <Link
              key={item.id}
              href={`/workshop/stock/${item.id}`}
              className={`block rounded-2xl bg-card p-4 shadow-sm transition-transform duration-100 active:scale-[0.99] ${
                low ? "ring-1 ring-danger/50" : ""
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold">{item.name}</p>
                  <p className="mt-0.5 truncate text-xs text-muted-foreground">
                    {item.compatible_models.length === 0
                      ? t(locale, "wsAllModels")
                      : item.compatible_models.map((m) => m.model).join(", ")}
                    {item.part_number && ` · ${item.part_number}`}
                    {item.min_quantity > 0 &&
                      ` · ${t(locale, "wsMinQuantity").toLowerCase()} ${formatNumber(item.min_quantity, locale, 0)}`}
                  </p>
                </div>
                <p className={`shrink-0 text-sm font-semibold tabular-nums ${low ? "text-danger" : "text-success"}`}>
                  {formatNumber(item.balance, locale, digits)} {t(locale, WS_UNIT_KEY[item.unit])}
                </p>
              </div>
              {low && (
                <span className="mt-2 inline-block rounded-full bg-danger/15 px-2.5 py-1 text-xs font-medium text-danger">
                  {t(locale, "wsLowStock")}
                </span>
              )}
            </Link>
          );
        })}
      </div>

      {archivedItems.length > 0 && (
        <p className="text-center">
          <Link
            href={showArchived ? "/workshop" : "/workshop?archived=1"}
            className="text-xs text-muted-foreground underline"
          >
            {showArchived ? t(locale, "back") : `${t(locale, "fleetArchive")} · ${archivedItems.length}`}
          </Link>
        </p>
      )}
    </>
  );
}

async function RepairsTab({
  orgId,
  locale,
  canEdit,
}: {
  orgId: string;
  locale: ReturnType<typeof resolveLocale>;
  canEdit: boolean;
}) {
  const repairs = (await getRepairs(orgId)).slice(0, 50);
  return (
    <>
      {canEdit && (
        <Link
          href="/maintenance/new"
          className="block rounded-2xl bg-accent px-4 py-3 text-center text-sm font-medium text-accent-foreground"
        >
          {t(locale, "repairAdd")}
        </Link>
      )}
      <p className="text-xs text-muted-foreground">{t(locale, "workshopRepairsDesc")}</p>
      {repairs.length === 0 ? (
        <p className="rounded-2xl bg-card p-4 text-sm text-muted-foreground shadow-sm">
          {t(locale, "noRepairs")}
        </p>
      ) : (
        <RepairsList repairs={repairs} canEdit={canEdit} />
      )}
    </>
  );
}
