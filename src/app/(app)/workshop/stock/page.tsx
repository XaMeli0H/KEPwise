// Склад запчастей: остатки, минимумы, совместимость по моделям парка.
import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, isAdmin, canEditModule } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { formatNumber } from "@/lib/i18n/datetime";
import { getStockOverview } from "@/lib/workshop/query";
import { isLowStock } from "@/lib/workshop/logic";
import { StockItemForm } from "@/components/workshop/stock-item-form";
import { WS_CATEGORY_KEY, WS_UNIT_KEY } from "@/lib/workshop/labels";
import { AppIcon } from "@/components/ui/app-icon";
import { WORKSHOP_ITEM_CATEGORIES, type WorkshopItemCategory } from "@/types/database";

export default async function WorkshopStockPage({
  searchParams,
}: {
  searchParams: Promise<{ cat?: string; archived?: string }>;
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

  const { items, archivedItems, models } = await getStockOverview(session.organization.id);
  const visible = (showArchived ? archivedItems : items).filter(
    (i) => !cat || i.category === cat,
  );
  const lowCount = items.filter((i) => isLowStock(i.balance, i.min_quantity)).length;

  const chip = (active: boolean) =>
    `shrink-0 rounded-full border px-3 py-1 text-xs font-medium ${
      active ? "border-accent bg-accent text-accent-foreground" : "border-border bg-card text-muted-foreground"
    }`;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold">{t(locale, "workshopStock")}</h1>
          {lowCount > 0 && (
            <p className="text-sm text-danger">
              {t(locale, "wsLowStock")}: {lowCount}
            </p>
          )}
        </div>
        <Link href="/workshop" className="text-sm text-accent underline">
          {t(locale, "back")}
        </Link>
      </div>

      <div className="flex gap-1.5 overflow-x-auto pb-1">
        <Link href="/workshop/stock" className={chip(!cat)}>
          {t(locale, "all")}
        </Link>
        {WORKSHOP_ITEM_CATEGORIES.map((c) => (
          <Link key={c} href={`/workshop/stock?cat=${c}`} className={chip(cat === c)}>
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

      {visible.length === 0 && (
        <p className="rounded-2xl bg-card p-4 text-sm text-muted-foreground shadow-sm">
          {t(locale, "wsNoItems")}
        </p>
      )}

      <div className="space-y-2">
        {visible.map((item) => {
          const low = isLowStock(item.balance, item.min_quantity);
          return (
            <Link
              key={item.id}
              href={`/workshop/stock/${item.id}`}
              className={`flex items-center gap-3 rounded-2xl bg-card p-4 shadow-sm transition-transform duration-100 active:scale-[0.99] ${
                low ? "ring-1 ring-danger/60" : ""
              }`}
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">
                  {item.name}
                  {item.part_number && (
                    <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                      {item.part_number}
                    </span>
                  )}
                </span>
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  {t(locale, WS_CATEGORY_KEY[item.category])}
                  {" · "}
                  {item.compatible_models.length === 0
                    ? t(locale, "wsAllModels")
                    : item.compatible_models.map((m) => m.model).join(", ")}
                </span>
              </span>
              <span className="text-right">
                <span className={`block text-lg font-bold tabular-nums ${low ? "text-danger" : ""}`}>
                  {formatNumber(item.balance, locale, item.unit === "liter" ? 1 : 0)}
                </span>
                <span className="block text-xs text-muted-foreground">
                  {t(locale, WS_UNIT_KEY[item.unit])}
                  {item.min_quantity > 0 &&
                    ` · min ${formatNumber(item.min_quantity, locale, 0)}`}
                </span>
              </span>
              {low && <AppIcon name="shield" className="size-4 shrink-0 text-danger" />}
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
            {showArchived
              ? t(locale, "back")
              : `${t(locale, "fleetArchive")} · ${archivedItems.length}`}
          </Link>
        </p>
      )}
    </div>
  );
}
