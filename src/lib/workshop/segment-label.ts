// Подпись состава списания по партиям (279) — общая для карточки позиции (сервер) и карточки
// ремонта (клиент). Перевод приходит снаружи (`tFormat` на сервере, `tf` из useI18n в браузере):
// словарь шести языков в клиентский бандл не тянем (сторож client-bundle.test).
import { formatDate, formatNumber } from "@/lib/i18n/datetime";
import type { Locale } from "@/lib/i18n/locales";
import { formatQty } from "./repair-ui";
import type { TakeSegment } from "./lots";

export type SegmentLabelCtx = {
  tf: (key: "wsTakeNoLot" | "wsTakeFrom" | "wsTakeFromAdjustment", vars: Record<string, string>) => string;
  locale: Locale;
  /** Единица позиции словом («литр», «шт»). */
  unit: string;
};

/** «3 × 2,50 € · закупка 27.09.2026 · MANN»; хвост без партии — «N без партии (остаток не сходился)». */
export function segmentLabel(s: TakeSegment, ctx: SegmentLabelCtx): string {
  const qty = `${formatQty(s.quantity, ctx.locale)} ${ctx.unit}`;
  if (s.lotId === null) return ctx.tf("wsTakeNoLot", { qty });
  return ctx.tf(s.isAdjustment ? "wsTakeFromAdjustment" : "wsTakeFrom", {
    qty,
    price: s.unitPrice == null ? "—" : formatNumber(s.unitPrice, ctx.locale, 2),
    date: s.occurredOn ? formatDate(s.occurredOn, null, ctx.locale) : "",
    supplier: s.supplier ? ` · ${s.supplier}` : "",
  });
}
