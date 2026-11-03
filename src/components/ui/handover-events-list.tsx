"use client";

// Список журнала передач (05.10, «Передачи карт»; с 03.11 тот же — у передач машин,
// /fleet/handovers): живой поиск и группы по дням. Тексты строк приходят с сервера уже
// переведёнными — словарь в браузер не едет; здесь только фильтр по набранному и разметка.
import Link from "next/link";
import { useMemo, useState } from "react";
import { AppIcon, type AppIconName } from "@/components/ui/app-icon";

export type HandoverEventItem = {
  key: string;
  /** Подпись дня-группы: «Сегодня», «Вчера» или «пн, 05.10.2026». */
  group: string;
  kind: "issued" | "returned" | "move";
  /** «Выдана», «Возвращена», «Перенесена: Основная → Köln». */
  title: string;
  /** Сотрудник; у переноса пусто. */
  who: string;
  /** Вторая строка: «Hoyer ···· 4821 · KURIER 7» у карт, «KW BL 21 · 81 200 km» у машин. */
  card: string;
  /** «оформлено: …» */
  meta: string;
  /** Пометка «замена карты». */
  badge?: string;
  /** «Отменена: причина» — строка зачёркнута. */
  voided?: string;
  /** Куда ведёт строка: карточка карты (если карта сейчас в этой локации) или акт передачи. */
  href?: string;
  haystack: string;
};

const ICON: Record<HandoverEventItem["kind"], { name: AppIconName; tone: string }> = {
  issued: { name: "arrowOut", tone: "bg-success/15 text-success" },
  returned: { name: "arrowIn", tone: "bg-sky-500/15 text-sky-600 dark:text-sky-400" },
  move: { name: "swap", tone: "bg-muted text-muted-foreground" },
};

export function HandoverEventsList({
  items,
  searchPlaceholder,
  nothingFound,
}: {
  items: HandoverEventItem[];
  searchPlaceholder: string;
  nothingFound: string;
}) {
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const shown = useMemo(() => (needle ? items.filter((i) => i.haystack.includes(needle)) : items), [items, needle]);

  // Группы по дню — подряд идущие строки одного дня (список уже по дате, свежие сверху).
  const groups: { label: string; rows: HandoverEventItem[] }[] = [];
  for (const it of shown) {
    const last = groups[groups.length - 1];
    if (last && last.label === it.group) last.rows.push(it);
    else groups.push({ label: it.group, rows: [it] });
  }

  return (
    <div className="space-y-2">
      <label className="flex min-h-11 items-center gap-2 rounded-2xl border border-border bg-card px-3">
        <AppIcon name="search" className="size-4 shrink-0 text-muted-foreground" />
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={searchPlaceholder}
          aria-label={searchPlaceholder}
          className="min-w-0 flex-1 bg-transparent py-2 text-sm outline-none placeholder:text-muted-foreground"
        />
      </label>

      {groups.length === 0 ? (
        <p className="rounded-2xl bg-card p-4 text-center text-sm text-muted-foreground shadow-sm">{nothingFound}</p>
      ) : (
        groups.map((g) => (
          <section key={g.label} className="space-y-1.5">
            <p className="px-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{g.label}</p>
            <ul className="divide-y divide-border/60 overflow-hidden rounded-2xl bg-card shadow-sm">
              {g.rows.map((r) => (
                <li key={r.key}>
                  <Row item={r} />
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}

function Row({ item }: { item: HandoverEventItem }) {
  const icon = ICON[item.kind];
  const body = (
    <>
      <span className={`grid size-9 shrink-0 place-items-center rounded-full ${icon.tone}`}>
        <AppIcon name={icon.name} className="size-4" />
      </span>
      <span className={`min-w-0 flex-1 ${item.voided ? "opacity-60" : ""}`}>
        <span className="flex flex-wrap items-baseline gap-x-1.5">
          <span className={`text-sm font-semibold ${item.voided ? "line-through" : ""}`}>{item.title}</span>
          {item.who && <span className={`text-sm ${item.voided ? "line-through" : ""}`}>· {item.who}</span>}
          {item.badge && (
            <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground">{item.badge}</span>
          )}
        </span>
        <span className="mt-0.5 block truncate text-xs tabular-nums text-muted-foreground">{item.card}</span>
        <span className="block truncate text-[11px] text-muted-foreground/80">{item.meta}</span>
        {item.voided && <span className="mt-0.5 block text-xs text-danger">{item.voided}</span>}
      </span>
      {item.href && <span className="self-center text-xs text-muted-foreground">›</span>}
    </>
  );
  const cls = "flex items-start gap-3 px-3.5 py-3";
  return item.href ? (
    <Link prefetch={false} href={item.href} className={`${cls} hover:bg-muted/60`}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}
