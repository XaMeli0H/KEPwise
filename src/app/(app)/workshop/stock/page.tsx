// Склад запчастей: плитки «стоимость / ниже минимума», фильтр по машине
// (совместимость по модели) и категориям, карточки позиций.
import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, isAdmin, canEditModule } from "@/lib/auth/session";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { formatNumber } from "@/lib/i18n/datetime";
import { getStockOverview } from "@/lib/workshop/query";
import { isLowStock, itemFitsVehicle, stockValue } from "@/lib/workshop/logic";
import { WS_CATEGORY_KEY, WS_UNIT_KEY } from "@/lib/workshop/labels";
import { StockItemForm } from "@/components/workshop/stock-item-form";
import { VehicleFilter } from "@/components/workshop/vehicle-filter";
import { WORKSHOP_ITEM_CATEGORIES, type WorkshopItemCategory } from "@/types/database";

export default async function WorkshopStockPage({
  searchParams,
}: {
  searchParams: Promise<{ cat?: string; vehicle?: string; archived?: string }>;
}) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "maintenance")) redirect("/workshop");
  const locale = resolveLocale(session.profile?.locale);
  const canEdit = canEditModule(session, "maintenance");

  const sp = await searchParams;
  const cat = WORKSHOP_ITEM_CATEGORIES.includes(sp.cat as WorkshopItemCategory)
    ? (sp.cat as WorkshopItemCategory)
    : null;
  const showArchived = sp.archived === "1";

  const { items, archivedItems, models, vehicles } = await getStockOverview(session.organization.id);
  const vehicle = vehicles.find((v) => v.id === sp.vehicle) ?? null;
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
    return qs ? `/workshop/stock?${qs}` : "/workshop/stock";
  };
  const chip = (active: boolean) =>
    `inline-flex h-8 shrink-0 items-center whitespace-nowrap rounded-full border px-3 text-xs font-medium ${
      active ? "border-accent bg-accent text-accent-foreground" : "border-border bg-card text-muted-foreground"
    }`;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">{t(locale, "workshopStock")}</h1>
        <Link href="/workshop" className="shrink-0 text-sm text-accent underline">
          {t(locale, "back")}
        </Link>
      </div>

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
            href={showArchived ? "/workshop/stock" : "/workshop/stock?archived=1"}
            className="text-xs text-muted-foreground underline"
          >
            {showArchived ? t(locale, "back") : `${t(locale, "fleetArchive")} · ${archivedItems.length}`}
          </Link>
        </p>
      )}
    </div>
  );
}
