"use client";

// Свёрнутая группа шкалы «Сроки на 90 дней»: один вид срока, одна дата, несколько
// машин («HU/TÜV · 01.11 — машин: 17 ▸»). HU почти всегда первого числа, и без
// свёртки ноябрь вырастал в башню из 17 строк (владелец 05.10). Клик раскрывает
// номера на месте — каждый ссылка на карточку машины, полис без машины — подпись.
// Строки готовит сервер (DeadlineStrip): функции через границу не передаются.
import Link from "next/link";
import { useId, useState } from "react";

export type DeadlineGroupEntry = { text: string; href?: string };

export function DeadlineGroup({
  kind,
  tail,
  mark,
  title,
  red,
  entries,
}: {
  /** Вид срока — до него разрешён перенос. */
  kind: string;
  /** «· 01.11 — машин: 17» — не рвётся. */
  tail: string;
  /** «· просрочено» — отдельный неразрывный кусок. */
  mark?: string;
  title: string;
  red: boolean;
  entries: DeadlineGroupEntry[];
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const cls = red ? "text-danger" : "";
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        title={title}
        onClick={() => setOpen((o) => !o)}
        className={`block w-full cursor-pointer break-words text-left hover:underline ${cls}`}
      >
        {kind} <span className="whitespace-nowrap">{tail}</span>
        {mark && (
          <>
            {" "}
            <span className="whitespace-nowrap">{mark}</span>
          </>
        )}{" "}
        <span aria-hidden="true" className={`inline-block text-muted-foreground transition-transform ${open ? "rotate-90" : ""}`}>
          ▸
        </span>
      </button>
      {open && (
        <div id={id} className="mt-0.5 space-y-0.5 border-l border-border pl-2">
          {entries.map((e, i) =>
            e.href ? (
              <Link key={i} prefetch={false} href={e.href} className={`block break-words hover:underline ${cls}`}>
                {e.text}
              </Link>
            ) : (
              <p key={i} className={`break-words ${cls}`}>
                {e.text}
              </p>
            ),
          )}
        </div>
      )}
    </div>
  );
}
