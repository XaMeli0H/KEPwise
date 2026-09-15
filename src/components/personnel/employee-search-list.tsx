"use client";

// Живой поиск по сотрудникам. Устроен как поиск в автопарке (fleet-search-list):
// карточки приходят уже отрисованными с сервера, в клиент уезжает только строка
// для сравнения — i18n и личные данные в клиентский бандл не утекают.
import { useState, type ReactNode } from "react";
import { AppIcon } from "@/components/ui/app-icon";

export type EmployeeCard = { key: string; haystack: string; node: ReactNode };

export function EmployeeSearchList({
  cards,
  placeholder,
  empty,
  noResults,
}: {
  cards: EmployeeCard[];
  placeholder: string;
  /** Список действительно пуст (нет ни одного человека или фильтр статуса). */
  empty: string;
  /** Люди есть, но поиск ничего не нашёл. */
  noResults: string;
}) {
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
      <div className="stagger space-y-2">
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
