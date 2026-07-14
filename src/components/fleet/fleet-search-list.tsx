"use client";

import { useState, type ReactNode } from "react";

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
}: {
  cards: FleetCard[];
  placeholder: string;
  /** Список действительно пуст (нет ни одной машины). */
  empty: string;
  /** Есть машины, но поиск ничего не нашёл. */
  noResults: string;
}) {
  const [q, setQ] = useState("");
  const query = q.trim().toLowerCase();
  const shown = query ? cards.filter((c) => c.haystack.includes(query)) : cards;

  return (
    <div>
      <input
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder={placeholder}
        className="mb-4 min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm outline-none ring-blue-500 focus:ring-2"
      />
      <div className="stagger space-y-3">
        {shown.length ? (
          shown.map((c) => <div key={c.key}>{c.node}</div>)
        ) : (
          <p className="rounded-2xl bg-card p-6 text-center text-sm text-muted-foreground">
            {query ? noResults : empty}
          </p>
        )}
      </div>
    </div>
  );
}
