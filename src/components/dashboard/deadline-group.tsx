"use client";

// Свёрнутая группа шкалы «Сроки на 90 дней»: один вид срока в месяце, несколько
// сроков («HU/TÜV — 3 ▸», с просрочкой «— 3 · 2 просрочено»). Владелец 05.10:
// одна строка на вид, иначе месяц с десятком дат HU вырастал в башню. Клик
// раскрывает сроки на месте по дате — номер ведёт в карточку машины, полис без
// машины — подпись. Строки готовит сервер (DeadlineStrip): функции через границу
// не передаются.
import { useId, useState } from "react";
import { DashLink } from "./dash-link";
import { DeadlineUnit, NB, entryTitle, type DeadlineEntry } from "./deadline-line";

export function DeadlineGroup({
  kind,
  overdueNote,
  title,
  red,
  entries,
}: {
  /** Вид срока — переносится только по своим пробелам, «— 3» к нему приклеено. */
  kind: string;
  /** «2 просрочено» — только если просроченные есть. */
  overdueNote?: string;
  title: string;
  red: boolean;
  entries: DeadlineEntry[];
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        title={title}
        onClick={() => setOpen((o) => !o)}
        className={`block w-full cursor-pointer break-words text-left hover:underline ${red ? "text-danger" : ""}`}
      >
        {`${kind}${NB}—${NB}${entries.length}${overdueNote ? `${NB}·` : NB}`}
        {overdueNote && (
          <>
            {" "}
            <span className="whitespace-nowrap">{`${overdueNote}${NB}`}</span>
          </>
        )}
        <span aria-hidden="true" className={`inline-block text-muted-foreground transition-transform ${open ? "rotate-90" : ""}`}>
          ▸
        </span>
      </button>
      {open && (
        <div id={id} className="mt-0.5 space-y-0.5 border-l border-border pl-2">
          {entries.map((e, i) => {
            const cls = `block break-words ${e.red ? "text-danger" : ""}`;
            return e.href ? (
              <DashLink key={i} href={e.href} title={entryTitle(e)} className={`${cls} hover:underline`}>
                <DeadlineUnit {...e} />
              </DashLink>
            ) : (
              <p key={i} title={entryTitle(e)} className={cls}>
                <DeadlineUnit {...e} />
              </p>
            );
          })}
        </div>
      )}
    </div>
  );
}
