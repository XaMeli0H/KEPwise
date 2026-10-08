// Журнал вещи на карточке (спек 6.2): каждое действие — строка, новые сверху.
// Дата строки — деловая (`occurred_on`), а не день ввода: бумагу привезли 28.12,
// оприходовали 05.01 — в журнале 28.12. Серверный компонент: словарь в браузер
// не уходит.
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import { formatDate } from "@/lib/i18n/datetime";
import { formatQty, INV_DISPOSAL_KEY, INV_EVENT_KEY, qtyWithUnit } from "@/lib/inventory/labels";
import type { ItemEventView } from "@/lib/inventory/query";
import { DISPOSAL_REASONS, type DisposalReason, type ItemKind, type ItemUnit } from "@/types/inventory";

/** Поле из `changes` правки → подпись поля формы. */
const CHANGE_LABEL_KEY: Record<string, string> = {
  inventory_number: "invNumber",
  legacy_label: "invLegacyLabel",
  name: "invName",
  category: "invCategory",
  manufacturer: "invManufacturer",
  model: "invModel",
  serial_number: "invSerial",
  place_detail: "invPlaceDetail",
  condition: "invCondition",
  unit: "invUnit",
  min_quantity: "invMinQuantity",
  purchased_on: "invPurchasedOn",
  unit_cost_net: "invUnitCost",
  supplier: "invSupplier",
  invoice_number: "invInvoiceNumber",
  warranty_until: "invWarrantyUntil",
  note: "note",
  photo_path: "invPhoto",
  receipt_path: "invReceipt",
  label_applied_at: "invLabelApplied",
};

const isDisposalReason = (v: string | null): v is DisposalReason =>
  v != null && (DISPOSAL_REASONS as readonly string[]).includes(v);

/** «Изменено: Название, Модель» по ключам `changes`. */
function changedLine(changes: object, locale: Locale): string {
  const labels = Object.keys(changes).map((k) => (CHANGE_LABEL_KEY[k] ? t(locale, CHANGE_LABEL_KEY[k]) : k));
  return tFormat(locale, "invEvChanged", { fields: labels.join(", ") });
}

/**
 * Строки под заголовком события журнала. Чистая функция — проверяется тестом
 * (item-journal.test.ts) без рендера.
 */
export function itemEventLines(
  e: ItemEventView,
  kind: ItemKind,
  unit: ItemUnit,
  locale: Locale,
  quantityHidden: boolean,
): string[] {
  const qty = (n: number | null) => (n == null ? "" : qtyWithUnit(n, unit, locale, (k) => t(locale, k)));
  const signed = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : "±"}${formatQty(Math.abs(n), locale)}`;
  // Изменение остатка: «+4 → 6 пачек»; скрыт слепым счётом — так и сказано.
  const balance = (lines: string[], withDelta: boolean) => {
    if (e.qty_after != null) {
      lines.push(
        withDelta && e.qty_delta != null
          ? `${signed(e.qty_delta)} → ${qty(e.qty_after)}`
          : tFormat(locale, "invEvNewBalance", { qty: qty(e.qty_after) }),
      );
    } else if (quantityHidden) {
      lines.push(t(locale, "invQtyHiddenShort"));
    }
  };
  const lines: string[] = [];
  switch (e.kind) {
    case "created":
      // У вещи по количеству — с чего начался остаток.
      if (kind === "stock" && e.qty_after != null) lines.push(qty(e.qty_after));
      if (e.to_place_name) lines.push(tFormat(locale, "invEvAt", { place: e.to_place_name }));
      if (e.count_id) lines.push(t(locale, "invEvCreatedInCount"));
      break;
    case "moved":
      lines.push(`${e.from_place_name ?? "—"} → ${e.to_place_name ?? "—"}`);
      if (e.count_id) lines.push(t(locale, "invEvByCount"));
      break;
    case "relocated":
      lines.push(`${e.from_org_name ?? "—"} → ${e.to_org_name ?? "—"}`);
      if (e.to_place_name) lines.push(tFormat(locale, "invEvAt", { place: e.to_place_name }));
      break;
    case "booked_in":
    case "booked_out":
    case "counted":
    case "corrected":
      balance(lines, e.kind !== "corrected");
      break;
    // Передача в связанную фирму (238): куда/откуда — снимок названия фирмы (ссылок на
    // другую фирму в журнале нет), у количества — изменение остатка, у прихода — место.
    case "transferred_out":
      if (kind === "stock") balance(lines, true);
      lines.push(tFormat(locale, "lnkInvToCompany", { name: e.to_org_name || "—" }));
      break;
    case "transferred_in":
      if (kind === "stock") balance(lines, true);
      lines.push(tFormat(locale, "lnkInvFromCompany", { name: e.from_org_name || "—" }));
      if (e.to_place_name) lines.push(tFormat(locale, "invEvAt", { place: e.to_place_name }));
      // Возврат «как мяч»: описание обновилось от вещи получателя — какие поля.
      if (e.changes && Object.keys(e.changes).length) lines.push(changedLine(e.changes, locale));
      break;
    case "disposed":
      if (isDisposalReason(e.reason)) lines.push(t(locale, INV_DISPOSAL_KEY[e.reason]));
      break;
    case "restored":
      if (e.from_place_name && e.to_place_name) lines.push(`${e.from_place_name} → ${e.to_place_name}`);
      break;
    case "edited":
      if (Object.keys(e.changes ?? {}).length) lines.push(changedLine(e.changes ?? {}, locale));
      break;
    default:
      break;
  }
  return lines;
}

export function ItemJournal({
  events,
  kind,
  unit,
  locale,
  quantityHidden,
}: {
  events: ItemEventView[];
  kind: ItemKind;
  unit: ItemUnit;
  locale: Locale;
  quantityHidden: boolean;
}) {
  if (events.length === 0) {
    return <p className="text-sm text-muted-foreground">{t(locale, "invJournalEmpty")}</p>;
  }

  return (
    <ol className="divide-y divide-border">
      {events.map((e) => {
        const lines = itemEventLines(e, kind, unit, locale, quantityHidden);
        // Причина: у поправки и списания — своя строка выше; у пересчёта — код причины
        // разницы, его покажет протокол. Здесь — текст человека.
        const why = e.kind === "corrected" || e.kind === "restored" ? e.reason : null;
        return (
          <li key={e.id} className="py-2.5 text-sm">
            <div className="flex items-baseline justify-between gap-3">
              <span className="font-medium">{t(locale, INV_EVENT_KEY[e.kind])}</span>
              <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                {formatDate(e.occurred_on, null, locale)}
              </span>
            </div>
            {lines.map((l, i) => (
              <p key={i} className="text-xs text-muted-foreground">
                {l}
              </p>
            ))}
            {why && <p className="text-xs text-muted-foreground">{why}</p>}
            {e.note && <p className="text-xs text-muted-foreground/80">{e.note}</p>}
            {e.authorName && <p className="text-[11px] text-muted-foreground/70">{e.authorName}</p>}
          </li>
        );
      })}
    </ol>
  );
}
