"use client";

// «Требует внимания»: закреплённые группы (документы и онбординг — как на
// телефоне) видны всегда и первыми; к ним до четырёх остальных, прочие — «Ещё N».
// Нет права на источник — группы в списке нет (это решает сборка групп), а под
// карточкой строка «Не показано по правам: …» называет, чего зритель не видит.
import Link from "next/link";
import { useState } from "react";
import { AppIcon } from "@/components/ui/app-icon";
import type { AttentionGroup } from "@/lib/dashboard/attention";

const VISIBLE = 4;
// Имён в строке — как на телефоне (names(list, 4) в employees/page.tsx): сторож
// qa:desktop сверяет видимый текст строк телефон↔ПК.
const INLINE_ITEMS = 4;

/** Строка группы: «Название (N): имя, имя, имя, имя +M»; «+M» раскрывает остальных на месте. */
function GroupLine({ g, lessLabel }: { g: AttentionGroup; lessLabel: string }) {
  const [open, setOpen] = useState(false);
  const names = open ? g.items : g.items.slice(0, INLINE_ITEMS);
  const rest = g.items.length - INLINE_ITEMS;
  // Сводная группа несёт число в своей строке («тем: 6») — в заголовке «(N)» был бы дублем.
  const head = g.summary ? g.label : `${g.label} (${g.count})`;
  return (
    <li data-testid="attn-group" className="text-sm">
      {/* Без flex-wrap: длинная строка переносится внутри текста, а точка остаётся слева у первой строки. */}
      <p className="flex gap-x-1.5">
        <span aria-hidden="true" className={`mt-[0.4em] size-2 shrink-0 rounded-full ${g.severity === "red" ? "bg-danger" : "bg-warning"}`} />
        <span className="min-w-0">
          {g.href ? (
            <Link prefetch={false} href={g.href} className="font-medium hover:underline">
              {head}
            </Link>
          ) : (
            <span className="font-medium">{head}</span>
          )}
          {!g.summary && g.items.length > 0 && ": "}
          {!g.summary &&
            names.map((it, i) => (
              <span key={it.href + i}>
                <Link prefetch={false} href={it.href} title={it.note} className="text-muted-foreground underline-offset-2 hover:underline">
                  {it.label}
                </Link>
                {/* пояснение («осталось 300 км») видно; у групп телефона заметок нет — их строка не меняется */}
                {it.note && <span className="text-muted-foreground"> — {it.note}</span>}
                {i < names.length - 1 ? ", " : ""}
              </span>
            ))}
          {!g.summary && rest > 0 && (
            <>
              {" "}
              <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="text-accent hover:underline">
                {open ? lessLabel : `+${rest}`}
              </button>
            </>
          )}
        </span>
      </p>
      {g.summary && <p className="pl-4 text-xs text-muted-foreground">{g.summary}</p>}
    </li>
  );
}

export function AttentionCard({
  title,
  groups,
  okText,
  moreLabel,
  lessLabel,
  hiddenText,
}: {
  title: string;
  groups: AttentionGroup[];
  okText: string;
  moreLabel: (n: number) => string;
  lessLabel: string;
  /** «Не показано по правам: …» — всегда, когда права прячут группы (и при пустой карточке тоже). */
  hiddenText?: string;
}) {
  const [all, setAll] = useState(false);
  // Закреплённые — вперёд и мимо лимита (паритет с телефоном, где их строки всегда на экране).
  const pinned = groups.filter((g) => g.pinned);
  const rest = groups.filter((g) => !g.pinned);
  const ordered = [...pinned, ...rest];
  const shown = all ? ordered : [...pinned, ...rest.slice(0, VISIBLE)];
  const extra = Math.max(0, rest.length - VISIBLE);

  return (
    <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
      <h3 className="text-sm font-semibold">
        <AppIcon name="warn" className="inline size-4 -translate-y-px" /> {title}
      </h3>
      {groups.length === 0 ? (
        <p className="text-sm text-success">{okText}</p>
      ) : (
        <>
          <ul className="space-y-2">
            {shown.map((g) => (
              <GroupLine key={g.id} g={g} lessLabel={lessLabel} />
            ))}
          </ul>
          {extra > 0 && (
            <button type="button" aria-expanded={all} onClick={() => setAll((v) => !v)} className="text-xs font-medium text-accent hover:underline">
              {all ? lessLabel : moreLabel(extra)}
            </button>
          )}
        </>
      )}
      {hiddenText && (
        <p data-testid="attn-hidden" className="text-xs text-muted-foreground">
          {hiddenText}
        </p>
      )}
    </section>
  );
}
