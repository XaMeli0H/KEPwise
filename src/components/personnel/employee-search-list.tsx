"use client";

// Живой поиск по сотрудникам. Устроен как поиск в автопарке (fleet-search-list):
// карточки приходят уже отрисованными с сервера, в клиент уезжает только строка
// для сравнения — i18n и личные данные в клиентский бандл не утекают.
import { useState, type ReactNode } from "react";
import { AppIcon } from "@/components/ui/app-icon";
import { SelectableCard, useBulkSelection } from "@/components/locations/bulk-select";
import { BulkMoveBar } from "@/components/locations/bulk-move-bar";
import { useI18n } from "@/lib/i18n/context";
import type { DepotInfo } from "@/lib/auth/active-org";

export type EmployeeCard = { key: string; haystack: string; node: ReactNode };

export function EmployeeSearchList({
  cards,
  placeholder,
  empty,
  noResults,
  bulk,
}: {
  cards: EmployeeCard[];
  placeholder: string;
  /** Список действительно пуст (нет ни одного человека или фильтр статуса). */
  empty: string;
  /** Люди есть, но поиск ничего не нашёл. */
  noResults: string;
  /** Массовый перевод: только когда есть куда переводить и есть право. */
  bulk?: { labels: Record<string, string>; locations: DepotInfo[]; currentId: string };
}) {
  const { t } = useI18n();
  const sel = useBulkSelection("employee");
  const [q, setQ] = useState("");
  const query = q.trim().toLowerCase();
  const shown = query ? cards.filter((c) => c.haystack.includes(query)) : cards;

  return (
    <div>
      <div className="relative mb-3">
        <AppIcon
          name="search"
          className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={placeholder}
          className="min-h-11 w-full rounded-xl border border-border bg-card pl-9 pr-3 text-sm outline-none ring-blue-500 focus:ring-2"
        />
      </div>
      {bulk && !sel.active && cards.length > 0 && (
        <button
          type="button"
          onClick={sel.enter}
          className="mb-3 min-h-10 rounded-full border border-border px-3 text-xs text-muted-foreground"
        >
          {t("bulkSelect")}
        </button>
      )}
      <div className={`stagger space-y-2 ${sel.active ? "pb-24" : ""}`}>
        {shown.length ? (
          shown.map((c) =>
            bulk && sel.active ? (
              <SelectableCard
                key={c.key}
                selected={sel.ids.includes(c.key)}
                disabled={sel.atLimit && !sel.ids.includes(c.key)}
                onToggle={() => sel.toggle(c.key)}
              >
                {c.node}
              </SelectableCard>
            ) : (
              <div key={c.key}>{c.node}</div>
            ),
          )
        ) : (
          <p className="rounded-2xl bg-card p-6 text-center text-sm text-muted-foreground">
            {query ? noResults : empty}
          </p>
        )}
      </div>
      {bulk && sel.active && (
        <BulkMoveBar
          kind="employee"
          ids={sel.ids}
          labels={bulk.labels}
          locations={bulk.locations}
          currentId={bulk.currentId}
          onCancel={sel.exit}
          onDone={sel.exit}
        />
      )}
    </div>
  );
}
