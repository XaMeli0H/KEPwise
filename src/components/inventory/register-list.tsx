// Список реестра, сгруппированный по местам (спек 8, макет «Экран 1 · реестр»):
// номер — акцентным цветом, «мало» — цветом предупреждения, пропавшие и
// списанные — своей плашкой. На ПК та же строка раскладывается колонками.
// Серверный компонент: словарь в браузер не уходит.
import Link from "next/link";
import { t, type Locale } from "@/lib/i18n/messages";
import { formatDate } from "@/lib/i18n/datetime";
import { formatQty, INV_CATEGORY_KEY, INV_DISPOSAL_KEY, INV_KIND_KEY, unitWord } from "@/lib/inventory/labels";
import type { RegisterItem } from "@/lib/inventory/query";
import { AppIcon } from "@/components/ui/app-icon";

type Group = { placeId: string; placeName: string; items: RegisterItem[] };

function groupByPlace(items: RegisterItem[]): Group[] {
  const map = new Map<string, Group>();
  for (const i of items) {
    const g = map.get(i.place_id) ?? { placeId: i.place_id, placeName: i.placeName, items: [] };
    g.items.push(i);
    map.set(i.place_id, g);
  }
  return [...map.values()].sort((a, b) => a.placeName.localeCompare(b.placeName));
}

export function RegisterList({ items, locale }: { items: RegisterItem[]; locale: Locale }) {
  const groups = groupByPlace(items);
  return (
    <div className="space-y-3">
      {/* Шапка колонок — только на ПК, где строка раскладывается таблицей. */}
      <div className="hidden grid-cols-[8rem_minmax(0,1fr)_10rem_9rem_7rem] gap-3 px-4 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground lg:grid">
        <span>{t(locale, "invNumber")}</span>
        <span>{t(locale, "invName")}</span>
        <span>{t(locale, "invCategory")}</span>
        <span>{t(locale, "invPlaceDetail")}</span>
        <span className="text-right">{t(locale, "invQuantity")}</span>
      </div>
      {groups.map((g) => (
        <section key={g.placeId} className="overflow-hidden rounded-2xl bg-card shadow-sm">
          <h2 className="flex items-center justify-between gap-2 border-b border-border px-4 py-2 text-xs font-semibold text-muted-foreground">
            <span className="truncate">{g.placeName}</span>
            <span className="shrink-0 tabular-nums">{g.items.length}</span>
          </h2>
          <ul className="divide-y divide-border">
            {g.items.map((i) => (
              <li key={i.id}>
                <Link
                  prefetch={false}
                  href={`/inventory/${i.id}`}
                  className="flex items-center gap-3 px-4 py-3 hover:bg-muted lg:grid lg:grid-cols-[8rem_minmax(0,1fr)_10rem_9rem_7rem]"
                >
                  <span className="min-w-0 flex-1 lg:contents">
                    <span className="block truncate font-mono text-xs font-semibold text-accent lg:text-sm">
                      {i.inventory_number}
                    </span>
                    <span className="block min-w-0">
                      <span className="block truncate text-sm font-medium">{i.name}</span>
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground lg:hidden">
                        <span>{t(locale, INV_KIND_KEY[i.kind])}</span>
                        {i.place_detail && <span className="truncate">· {i.place_detail}</span>}
                      </span>
                      <StatusBadges item={i} locale={locale} />
                    </span>
                    <span className="hidden truncate text-sm text-muted-foreground lg:block">
                      {t(locale, INV_CATEGORY_KEY[i.category])}
                    </span>
                    <span className="hidden truncate text-sm text-muted-foreground lg:block">{i.place_detail ?? ""}</span>
                  </span>
                  <span className="shrink-0 text-right">
                    <Quantity item={i} locale={locale} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function Quantity({ item, locale }: { item: RegisterItem; locale: Locale }) {
  if (item.kind !== "stock") return <AppIcon name="chevron" className="size-4 -rotate-90 text-muted-foreground lg:hidden" />;
  if (item.quantityHidden) {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-muted-foreground" title={t(locale, "invQtyHidden")}>
        <AppIcon name="eye" className="size-3.5" />
        {t(locale, "invQtyHiddenShort")}
      </span>
    );
  }
  return (
    <span className={`block text-sm font-semibold tabular-nums ${item.belowMinimum ? "text-warning" : ""}`}>
      {formatQty(item.quantity ?? 0, locale)}{" "}
      <span className="text-xs font-normal text-muted-foreground">
        {unitWord(item.quantity ?? 0, item.unit, locale, (k) => t(locale, k))}
      </span>
      {item.belowMinimum && <span className="block text-[11px] font-medium text-warning">{t(locale, "invLow")}</span>}
    </span>
  );
}

function StatusBadges({ item, locale }: { item: RegisterItem; locale: Locale }) {
  const badges: { text: string; tone: string }[] = [];
  if (item.status === "missing") badges.push({ text: t(locale, "invStatusMissing"), tone: "bg-danger/10 text-danger" });
  if (item.status === "disposed") {
    const why = item.disposal_reason ? t(locale, INV_DISPOSAL_KEY[item.disposal_reason]) : "";
    badges.push({
      text: [t(locale, "invStatusDisposed"), formatDate(item.disposed_on, null, locale), why].filter(Boolean).join(" · "),
      tone: "bg-muted text-muted-foreground",
    });
  }
  if (item.inOpenCount) badges.push({ text: t(locale, "invInCount"), tone: "bg-warning/10 text-warning" });
  if (!badges.length) return null;
  return (
    <span className="mt-1 flex flex-wrap gap-1">
      {badges.map((b) => (
        <span key={b.text} className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${b.tone}`}>
          {b.text}
        </span>
      ))}
    </span>
  );
}
