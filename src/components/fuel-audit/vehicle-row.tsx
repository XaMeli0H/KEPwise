// Строка машины в списках топлива (группы расхода, рейтинг аудита) — 07.10.
//
// Раньше это была синяя подчёркнутая ссылка «B-KEP 1002 · Ion Popescu»: в списке на десяток
// машин она читалась как веб-страница девяностых (владелец 07.10). Теперь вся строка — цель
// нажатия, как карточки машин в «Топливе»: госномер жирным, водитель серым, справа число и
// «›», подсветка при наведении. Серверный компонент: ни состояния, ни обработчиков.
import Link from "next/link";

export function VehicleRow({
  href,
  plate,
  driver,
  note,
  right,
  external = false,
}: {
  href: string;
  plate: string;
  /** Водитель периода; нет — строка без него. */
  driver?: string | null;
  /** Вторая строка серым (например, «в локации Depot Süd»). */
  note?: React.ReactNode;
  /** Число справа (расход, баллы). */
  right?: React.ReactNode;
  /** Обычная ссылка вместо клиентского перехода (группы расхода — их страница без Link). */
  external?: boolean;
}) {
  const name = driver?.trim();
  const className =
    "group -mx-2 flex items-center justify-between gap-3 rounded-xl px-2 py-2 transition-colors hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-accent";
  const body = (
    <>
      <span className="min-w-0">
        <span className="block truncate text-sm">
          <span className="font-semibold tracking-wide">{plate}</span>
          {name && <span className="text-muted-foreground"> · {name}</span>}
        </span>
        {note && <span className="block truncate text-xs text-muted-foreground">{note}</span>}
      </span>
      <span className="flex shrink-0 items-center gap-2 text-right">
        {right}
        <span aria-hidden="true" className="text-muted-foreground transition-colors group-hover:text-foreground">
          ›
        </span>
      </span>
    </>
  );
  return external ? (
    <a href={href} className={className}>
      {body}
    </a>
  ) : (
    <Link prefetch={false} href={href} className={className}>
      {body}
    </Link>
  );
}
