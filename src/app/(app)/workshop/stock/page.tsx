// Склад запчастей — один на фирму (246): плитки «стоимость / ниже минимума»,
// фильтр по модели парка (универсальные позиции показываются вместе с подходящими)
// и категориям, карточки позиций.
import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, hasOrgContext, isAdmin, canEditModule } from "@/lib/auth/session";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { formatNumber } from "@/lib/i18n/datetime";
import { getStockOverview } from "@/lib/workshop/query";
import { workshopCompanyId } from "@/lib/workshop/require-server";
import { isStockMismatch, itemMatchesModelKey, modelKey, needsRestock, stockValue } from "@/lib/workshop/logic";
import { StockSections } from "@/components/workshop/stock-sections";
import { WS_UNIT_KEY } from "@/lib/workshop/labels";
import { StockItemForm } from "@/components/workshop/stock-item-form";
import { FocusScreen } from "@/components/ui/focus-screen";
import { ModelFilter } from "@/components/workshop/model-filter";

export default async function WorkshopStockPage({
  searchParams,
}: {
  searchParams: Promise<{ model?: string; archived?: string; add?: string }>;
}) {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "maintenance")) redirect("/workshop");
  const locale = resolveLocale(session.profile?.locale);
  const canEdit = canEditModule(session, "maintenance");

  const sp = await searchParams;
  const showArchived = sp.archived === "1";

  const { items, archivedItems, models } = await getStockOverview(workshopCompanyId(session));
  // Фильтр по модели парка: совместимость запчасти задана моделью, а не бортом.
  const model = models.find((m) => modelKey(m) === (sp.model ?? "")) ?? null;
  const base = showArchived ? archivedItems : items;
  const visible = base.filter((i) => itemMatchesModelKey(i, model ? modelKey(model) : ""));
  // В «ниже минимума» и в закупку идут и позиции с остатком в минусе (расход есть, прихода нет).
  const low = items.filter((i) => needsRestock(i.balance, i.min_quantity));
  const lowCount = low.length;
  const value = stockValue(items);

  // Новая позиция склада — отдельным экраном, а сохранение возвращает к списку.
  if (canEdit && sp.add) {
    return (
      <FocusScreen title={t(locale, "wsAddItem")}>
        <div className="rounded-2xl bg-card p-4 shadow-sm">
          <StockItemForm models={models} returnTo="/workshop/stock" />
        </div>
      </FocusScreen>
    );
  }

  return (
    <div className="space-y-3">
      <h1 className="page-title">{t(locale, "workshopStock")}</h1>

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

      {lowCount > 0 && !showArchived && (
        <details className="group overflow-hidden rounded-2xl bg-danger/5 shadow-sm">
          <summary className="flex cursor-pointer list-none items-center gap-2 p-4 text-sm font-semibold text-danger [&::-webkit-details-marker]:hidden">
            {t(locale, "wsBuyTitle")} · {lowCount}
            <span className="ml-auto text-xs transition group-open:rotate-90">›</span>
          </summary>
          <ul className="divide-y divide-border px-4 pb-2">
            {low.map((i) => (
              <li key={i.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                <Link prefetch={false} href={`/workshop/stock/${i.id}`} className="min-w-0 flex-1 truncate">
                  {i.name}
                  {isStockMismatch(i.balance) && (
                    <span className="ml-2 rounded-full bg-danger/10 px-2 py-0.5 text-[11px] font-medium text-danger">
                      {t(locale, "wsStockMismatch")}
                    </span>
                  )}
                </Link>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {tFormat(locale, "wsMissing", {
                    count: `${formatNumber(Math.max(0, i.min_quantity - i.balance), locale, i.unit === "liter" ? 1 : 0)} ${t(locale, WS_UNIT_KEY[i.unit])}`,
                  })}
                  {i.lastUnitPrice != null && ` · ~${formatNumber(i.lastUnitPrice, locale, 2)} €`}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}

      <ModelFilter models={models} value={sp.model ?? ""} />

      {/* Под фильтром по модели пустой список — это не «склад пуст». */}
      <StockSections
        items={visible}
        canEdit={canEdit}
        emptyLabelKey={model ? "wsNoItemsForModel" : "wsNoItems"}
      />

      {canEdit && !showArchived && (
        <Link
          href="/workshop/stock?add=1"
          className="flex items-center gap-2 rounded-2xl bg-card p-4 text-sm font-medium shadow-sm hover:bg-muted"
        >
          ＋ {t(locale, "wsAddItem")}
        </Link>
      )}

      {archivedItems.length > 0 && (
        <p className="text-center">
          <Link
            replace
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
