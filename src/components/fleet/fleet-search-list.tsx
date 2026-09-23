"use client";

import { useState, type ReactNode } from "react";
import { AppIcon } from "@/components/ui/app-icon";
import { SelectableCard, useBulkSelection } from "@/components/locations/bulk-select";
import { BulkMoveBar } from "@/components/locations/bulk-move-bar";
import { useI18n } from "@/lib/i18n/context";
import type { DepotInfo } from "@/lib/auth/active-org";

export type FleetCard = { key: string; haystack: string; node: ReactNode };

/**
 * Живой поиск по парку: фильтрация после каждого символа по всем полям сразу
 * (госномер, парковый №, марка, модель, год, водитель, тур, статус, топливо).
 * Карточки приходят уже отрендеренными с сервера — i18n в клиент не утекает.
 */
export function FleetSearchList({
  cards,
  placeholder,
  empty,
  noResults,
  bulk,
}: {
  cards: FleetCard[];
  placeholder: string;
  /** Список действительно пуст (нет ни одной машины). */
  empty: string;
  /** Есть машины, но поиск ничего не нашёл. */
  noResults: string;
  /** Массовый перевод: только когда у компании есть куда переводить и есть право. */
  bulk?: { labels: Record<string, string>; locations: DepotInfo[]; currentId: string };
}) {
  const { t } = useI18n();
  const sel = useBulkSelection("vehicle");
  const [q, setQ] = useState("");
  const query = q.trim().toLowerCase();
  const shown = query ? cards.filter((c) => c.haystack.includes(query)) : cards;

  return (
    <div>
      {/* Лупа внутри поля: без неё строка читается как «ещё одно поле ввода», а
          не как поиск — особенно на телефоне, где подпись не помещается. */}
      <div className="relative mb-4">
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
      {/* Вход в режим выбора. Кнопки нет вовсе, когда переводить некуда или
          нет права: пустая кнопка хуже отсутствующей. */}
      {bulk && !sel.active && cards.length > 0 && (
        <button
          type="button"
          onClick={sel.enter}
          className="mb-3 min-h-10 rounded-full border border-border px-3 text-xs text-muted-foreground"
        >
          {t("bulkSelect")}
        </button>
      )}
      {/* Отступ снизу в режиме выбора: нижняя панель не должна накрывать
          последнюю карточку — до неё человек не долистает. */}
      <div className={`stagger space-y-3 ${sel.active ? "pb-24" : ""}`}>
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
          kind="vehicle"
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
