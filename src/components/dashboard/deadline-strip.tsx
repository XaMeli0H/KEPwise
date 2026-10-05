// Шкала «Сроки на 90 дней»: три календарных месяца, точка на дату, ниже — списки
// по месяцам. Просроченное (deadlineMonths кладёт его в первый месяц) краснеет.
// Серверный компонент; названия видов сроков приходят готовыми (kindLabels).
import Link from "next/link";
import type { DeadlineItem, DeadlineKind, deadlineMonths } from "@/lib/dashboard/deadlines";
import { intlLocale } from "@/lib/i18n/datetime";
import type { Locale } from "@/lib/i18n/messages";

const W = 510;
const PAD = 10;
const SEG = (W - PAD * 2) / 3;

function monthNameOf(month: string, locale: Locale): string {
  const [y, m] = month.split("-").map(Number);
  return new Intl.DateTimeFormat(intlLocale(locale), { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, 1)));
}

// День и месяц по правилам языка зрителя («01.10», «01/10»); UTC — дата без пояса.
function dayMonth(iso: string, locale: Locale): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Intl.DateTimeFormat(intlLocale(locale), { day: "2-digit", month: "2-digit", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, d)));
}

/** Неразрывно: пробелы → U+00A0, после дефиса — U+2060 (перенос по дефису браузер иначе делает сам). */
function glue(s: string): string {
  return s.replace(/ /g, "\u00a0").replace(/-/g, "-\u2060");
}

/** Доля месяца для точки; просроченное и всё «до месяца» — в начале сегмента. */
function fraction(it: DeadlineItem, month: string): number {
  if (it.date.slice(0, 7) !== month) return 0.04;
  const [y, m] = month.split("-").map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Math.min(0.96, Math.max(0.04, (Number(it.date.slice(8, 10)) - 0.5) / days));
}

export function DeadlineStrip({
  title,
  months,
  locale,
  kindLabels,
  emptyText,
  hiddenNote,
}: {
  title: string;
  months: ReturnType<typeof deadlineMonths>;
  locale: Locale;
  kindLabels: Record<DeadlineKind, string>;
  emptyText?: string;
  hiddenNote?: string;
}) {
  const total = months.reduce((s, m) => s + m.items.length, 0);
  return (
    <section className="rounded-2xl bg-card p-4 shadow-sm">
      <h3 className="text-sm font-semibold">{title}</h3>
      <svg viewBox={`0 0 ${W} 44`} role="img" aria-label={title} className="mt-2 block w-full">
        <line x1={PAD} x2={W - PAD} y1={22} y2={22} strokeWidth={4} strokeLinecap="round" className="stroke-border" />
        {[1, 2].map((i) => (
          <line key={i} x1={PAD + SEG * i} x2={PAD + SEG * i} y1={6} y2={38} strokeWidth={2} className="stroke-muted-foreground" />
        ))}
        {months.flatMap((m, mi) =>
          m.items.map((it, i) => (
            <circle
              key={`${mi}-${i}`}
              cx={PAD + SEG * (mi + fraction(it, m.month))}
              cy={22}
              r={8}
              className={it.overdue ? "fill-danger" : "fill-accent"}
            />
          )),
        )}
      </svg>
      {total === 0 && emptyText && <p className="mt-2 text-sm text-muted-foreground">{emptyText}</p>}
      {/* Строки переносятся, а не обрезаются: в трети карточки «Расторжение B-KEP 1016 · 08.10» не помещается. */}
      <div className="mt-2 grid grid-cols-3 gap-3 text-xs">
        {months.map((m) => (
          <div key={m.month} className="min-w-0 space-y-0.5">
            <p className="font-semibold text-muted-foreground">{monthNameOf(m.month, locale)}</p>
            {m.items.map((it, i) => {
              const text = `${[kindLabels[it.kind], it.plate ?? it.label].filter(Boolean).join(" ")} · ${dayMonth(it.date, locale)}`;
              const cls = it.overdue ? "text-danger" : "";
              // Перенос — только после вида срока: номер и дата не рвутся («B-KEP\n1016»).
              const who = it.plate ?? it.label;
              const shown = `${kindLabels[it.kind]} ${glue(`${who ? `${who} ` : ""}· ${dayMonth(it.date, locale)}`)}`;
              return it.vehicleId ? (
                <Link key={i} prefetch={false} href={`/fleet/${it.vehicleId}`} title={text} className={`block break-words hover:underline ${cls}`}>
                  {shown}
                </Link>
              ) : (
                <p key={i} title={text} className={`break-words ${cls}`}>
                  {shown}
                </p>
              );
            })}
          </div>
        ))}
      </div>
      {hiddenNote && <p className="mt-2 text-xs text-muted-foreground">{hiddenNote}</p>}
    </section>
  );
}
