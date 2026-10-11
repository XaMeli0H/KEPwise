// Оболочка шага на экране месяца (спек 2026-10-11, § 4.3): номер, название, итог одной
// строкой. Готовый шаг свёрнут в строку с галочкой и раскрывается нажатием; шаг, в котором
// что-то осталось, открыт. Обычный `<details>`: работает без JS и не теряет место в списке.
import type { ReactNode } from "react";

export function StepShell({
  n,
  title,
  line,
  left,
  open,
  plain = false,
  children,
}: {
  /** Номер шага на экране (у фирмы без сверки счетов шагов три, и номера идут подряд). */
  n: number;
  title: string;
  /** Итог словами: «2 из 2, суммы сходятся», «у 2 машин нет показания». */
  line: string;
  /** Сколько единиц шага осталось; 0 — шаг готов. */
  left: number;
  /** Месяц только на чтение (до начала аудита): ни галочки, ни «осталось» — просто раздел. */
  plain?: boolean;
  /** Раскрыть готовый шаг принудительно (открыт журнал пробега машины). */
  open?: boolean;
  children: ReactNode;
}) {
  const done = !plain && left === 0;
  return (
    <details id={`step-${n}`} open={open ?? (!plain && !done)} className="group scroll-mt-4 rounded-2xl bg-card shadow-sm">
      <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden">
        <span
          aria-hidden="true"
          className={`flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold tabular-nums ${
            done ? "bg-success/15 text-success" : plain ? "bg-muted text-muted-foreground" : "bg-accent/10 text-accent"
          }`}
        >
          {done ? "✓" : n}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold">{title}</span>
          <span className={`block text-xs leading-snug tabular-nums ${done || plain ? "text-muted-foreground" : "text-foreground"}`}>{line}</span>
        </span>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden="true">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </summary>
      <div className="space-y-3 border-t border-border px-4 py-3">{children}</div>
    </details>
  );
}

/** Строка «почему здесь нет кнопок»: только чтение, подписка, «Все локации», закрытый месяц. */
export function StepNote({ children }: { children: ReactNode }) {
  return <p className="rounded-xl bg-muted/60 px-3 py-2 text-xs leading-snug text-muted-foreground">{children}</p>;
}
