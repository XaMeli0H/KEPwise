// Склад секциями по категориям: каждая — со своей иконкой, внутри плотные
// строки (название · совместимые модели · остаток). Позиция ниже минимума
// подсвечена и показывает «есть / надо». Тап по строке открывает шторку
// быстрых действий (списание без ремонта / приход, «Изменить», «Удалить»). Остаток в минусе — бейдж
// «остаток не сходится».
"use client";

import { useState } from "react";
import Link from "next/link";
import { useI18n } from "@/lib/i18n/context";
import { formatQty } from "@/lib/workshop/repair-ui";
import { isStockMismatch, needsRestock } from "@/lib/workshop/logic";
import { shownCategory, WS_CATEGORY_ICON, WS_CATEGORY_KEY, WS_UNIT_KEY } from "@/lib/workshop/labels";
import { AppIcon } from "@/components/ui/app-icon";
import { StockQuickSheet } from "@/components/workshop/stock-quick-sheet";
import type { StockItemRow } from "@/lib/workshop/query";
import { WORKSHOP_ITEM_CATEGORIES, type CompatibleModel } from "@/types/database";

export function StockSections({
  items,
  emptyLabelKey = "wsNoItems",
  canEdit,
  orgToday,
  suppliers = [],
  models = [],
}: {
  /** Модели парка — галочки совместимости в «Изменить» шторки позиции. */
  models?: CompatibleModel[];
  items: StockItemRow[];
  /**
   * Что писать, когда список пуст: под фильтром по модели — свой текст.
   * Тип — союз литералов, а не `string`: сторож `keys-exist` видит только
   * буквальные ключи в `t("…")`, и опечатка в пропе прошла бы мимо него —
   * человек увидел бы сырой ключ вместо текста.
   */
  emptyLabelKey?: "wsNoItems" | "wsNoItemsForModel" | "wsUnpricedEmpty";
  canEdit: boolean;
  orgToday: string;
  /** Прежние поставщики фирмы — подсказки в приходе быстрой шторки. */
  suppliers?: string[];
}) {
  const { t, locale } = useI18n();
  const [openItem, setOpenItem] = useState<StockItemRow | null>(null);

  const sections = WORKSHOP_ITEM_CATEGORIES.map((cat) => ({
    cat,
    rows: items.filter((i) => shownCategory(i.category) === cat),
  })).filter((s) => s.rows.length > 0);

  if (items.length === 0) {
    return (
      <p className="rounded-2xl bg-card p-4 text-sm text-muted-foreground shadow-sm">
        {t(emptyLabelKey)}
      </p>
    );
  }

  return (
    <div className="space-y-4">
      {sections.map(({ cat, rows }) => (
        <section key={cat}>
          <div className="mb-1.5 flex items-center gap-2 px-1">
            <AppIcon name={WS_CATEGORY_ICON[cat]} className="size-4 text-muted-foreground" />
            <span className="text-sm font-medium">{t(WS_CATEGORY_KEY[cat])}</span>
            <span className="text-xs text-muted-foreground">{rows.length}</span>
          </div>

          <div className="overflow-hidden rounded-2xl bg-card shadow-sm">
            {rows.map((item, i) => {
              const low = needsRestock(item.balance, item.min_quantity);
              const mismatch = isStockMismatch(item.balance);
              const models =
                item.compatible_models.length === 0
                  ? t("wsAllModels")
                  : item.compatible_models.map((m) => m.model).join(", ");
              const rowCls = `flex w-full items-center gap-3 px-4 py-3 text-left transition active:bg-muted/40 ${
                i > 0 ? "border-t border-border" : ""
              }`;
              const body = (
                <>
                  <span
                    className={`h-8 w-0.5 shrink-0 rounded-full ${low ? "bg-danger" : "bg-transparent"}`}
                    aria-hidden
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{item.name}</span>
                    {mismatch && (
                      <span className="mt-0.5 inline-block rounded-full bg-danger/10 px-2 py-0.5 text-[11px] font-medium text-danger">
                        {t("wsStockMismatch")}
                      </span>
                    )}
                    <span className="block truncate text-xs text-muted-foreground">{models}</span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className={`block text-sm font-semibold tabular-nums ${low ? "text-danger" : ""}`}>
                      {formatQty(item.balance, locale)}
                      {low && item.min_quantity > 0 && (
                        <span className="font-normal text-muted-foreground">
                          {" / "}
                          {formatQty(item.min_quantity, locale)}
                        </span>
                      )}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {t(WS_UNIT_KEY[item.unit])}
                    </span>
                  </span>
                </>
              );
              // Архивная позиция — в карточку: там «Вернуть из архива», а шторка прихода и
              // списания предложила бы действие, которое закончится отказом.
              return canEdit && !item.archived_at ? (
                <button key={item.id} type="button" onClick={() => setOpenItem(item)} className={rowCls}>
                  {body}
                </button>
              ) : (
                <Link prefetch={false} key={item.id} href={`/workshop/stock/${item.id}`} className={rowCls}>
                  {body}
                </Link>
              );
            })}
          </div>
        </section>
      ))}

      {openItem && (
        <StockQuickSheet
          item={openItem}
          orgToday={orgToday}
          suppliers={suppliers}
          models={models}
          onClose={() => setOpenItem(null)}
        />
      )}
    </div>
  );
}
