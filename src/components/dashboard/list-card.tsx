"use client";

// Короткий список-карточка («свободны сегодня», «отсутствуют»): строки готовы
// снаружи, здесь только лимит и «Ещё N» на месте.
import Link from "next/link";
import { useState } from "react";

export function ListCard({
  title,
  lines,
  emptyText,
  limit = 6,
  moreLabel,
}: {
  title: string;
  lines: { text: string; href?: string }[];
  emptyText: string;
  limit?: number;
  moreLabel: (n: number) => string;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? lines : lines.slice(0, limit);
  const hidden = lines.length - shown.length;

  return (
    <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
      <p className="text-sm font-semibold">{title}</p>
      {lines.length === 0 ? (
        <p className="text-sm text-muted-foreground">{emptyText}</p>
      ) : (
        <>
          <ul className="space-y-1 text-sm">
            {shown.map((l, i) => (
              <li key={i}>
                {l.href ? (
                  <Link prefetch={false} href={l.href} className="hover:underline">
                    {l.text}
                  </Link>
                ) : (
                  l.text
                )}
              </li>
            ))}
          </ul>
          {hidden > 0 && (
            <button type="button" onClick={() => setAll(true)} className="text-xs font-medium text-accent hover:underline">
              {moreLabel(hidden)}
            </button>
          )}
        </>
      )}
    </section>
  );
}
