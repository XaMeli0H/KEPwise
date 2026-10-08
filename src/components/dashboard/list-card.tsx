"use client";

// Короткий список-карточка («свободны сегодня», «отсутствуют»): строки готовы
// снаружи, здесь только лимит и «Ещё N» на месте.
import { useState } from "react";
import { DashLink } from "./dash-link";

export function ListCard({
  title,
  lines,
  emptyText,
  limit = 6,
  moreLabel,
  lessLabel,
  note,
}: {
  title: string;
  lines: { text: string; href?: string }[];
  emptyText: string;
  limit?: number;
  moreLabel: (n: number) => string;
  lessLabel: string;
  /** Приглушённая строка под списком (почему чего-то нет). */
  note?: string;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? lines : lines.slice(0, limit);
  const extra = lines.length - limit;

  return (
    <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
      <h3 className="text-sm font-semibold">{title}</h3>
      {lines.length === 0 ? (
        <p className="text-sm text-muted-foreground">{emptyText}</p>
      ) : (
        <>
          <ul className="space-y-1 text-sm">
            {shown.map((l, i) => (
              <li key={i}>
                {l.href ? (
                  <DashLink href={l.href} className="hover:underline">
                    {l.text}
                  </DashLink>
                ) : (
                  l.text
                )}
              </li>
            ))}
          </ul>
          {extra > 0 && (
            <button type="button" aria-expanded={all} onClick={() => setAll((v) => !v)} className="text-xs font-medium text-accent hover:underline">
              {all ? lessLabel : moreLabel(extra)}
            </button>
          )}
        </>
      )}
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
    </section>
  );
}
