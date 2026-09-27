"use client";

// «Оформить новичка целиком» (спек 28.09, § 4.2, находка F4). Группа устроена
// «тема → люди», а у кадровика в первый день новичка задача «человек → все
// темы». Приёмная форма в карточке делает это одним экраном — сюда только
// поиск человека и переход в неё.
//
// Список уже отобран сервером: работающие и будущие (дата начала позже
// сегодня), без уволенных и архивных. Сверху — те, кому приём ещё не закрыт.
// Подписи приходят строками: словарь шести языков в браузер не везём.
import { useMemo, useState } from "react";
import Link from "next/link";

export interface HireCandidate {
  id: string;
  name: string;
  role: string;
  /** «выходит с …» у будущих. */
  note: string | null;
  /** Приём не закрыт или человек ещё не вышел — показываем без поиска. */
  suggested: boolean;
}

export function HireWholePicker({
  candidates,
  labels,
}: {
  candidates: HireCandidate[];
  labels: { open: string; hint: string; search: string; nobody: string; nothingFound: string };
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? candidates.filter((c) => c.name.toLowerCase().includes(q))
      : candidates.filter((c) => c.suggested);
    return list.slice(0, 12);
  }, [candidates, query]);

  return (
    <section className="space-y-2 rounded-2xl border border-border bg-card p-3 shadow-sm">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-11 w-full items-center justify-between gap-2 text-left text-sm font-medium"
      >
        <span>{labels.open}</span>
        <span aria-hidden className="text-muted-foreground">{open ? "▾" : "▸"}</span>
      </button>
      {open && (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">{labels.hint}</p>
          {candidates.length === 0 ? (
            <p className="text-sm text-muted-foreground">{labels.nobody}</p>
          ) : (
            <>
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={labels.search}
                className="min-h-11 w-full rounded-xl border border-border bg-background px-3 text-base"
              />
              {shown.length === 0 ? (
                <p className="text-xs text-muted-foreground">{labels.nothingFound}</p>
              ) : (
                <ul className="divide-y divide-border">
                  {shown.map((c) => (
                    <li key={c.id}>
                      <Link
                        prefetch={false}
                        href={`/employees/${c.id}?add=briefing`}
                        className="flex min-h-11 items-center justify-between gap-2 py-1 text-sm"
                      >
                        <span className="min-w-0 truncate">{c.name}</span>
                        <span className="shrink-0 text-xs text-muted-foreground">{c.note ?? c.role}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
