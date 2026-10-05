// Шкала «Сроки на 90 дней»: три календарных месяца, точка на дату, ниже — списки
// по месяцам. Просроченное (deadlineMonths кладёт его в первый месяц) краснеет.
// Серверный компонент; названия видов сроков приходят готовыми (kindLabels).
// Один вид и одна дата на нескольких машинах — одна строка-группа, раскрывается
// кликом (DeadlineGroup, клиентский кусок; владелец 05.10).
import Link from "next/link";
import { DeadlineGroup } from "./deadline-group";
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

type Group = { kind: DeadlineKind; date: string; overdue: boolean; items: DeadlineItem[] };

/** Группы месяца по (вид, дата, просрочка) — в порядке первого появления (по дате). */
function groupsOf(items: DeadlineItem[]): Group[] {
  const map = new Map<string, Group>();
  for (const it of items) {
    const key = `${it.kind}|${it.date}|${it.overdue ? 1 : 0}`;
    const g = map.get(key);
    if (g) g.items.push(it);
    else map.set(key, { kind: it.kind, date: it.date, overdue: it.overdue, items: [it] });
  }
  return [...map.values()];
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
  vehiclesLabel,
  emptyText,
  hiddenNote,
  overdueLabel,
}: {
  title: string;
  months: ReturnType<typeof deadlineMonths>;
  locale: Locale;
  kindLabels: Record<DeadlineKind, string>;
  /** Число в свёрнутой группе: «машин: {count}». */
  vehiclesLabel: string;
  emptyText?: string;
  hiddenNote?: string;
  /** Пометка после даты у просроченного: «просрочено». */
  overdueLabel?: string;
}) {
  const total = months.reduce((s, m) => s + m.items.length, 0);
  // Красным — просроченное и всё, что истекает в текущем месяце (спек «Сроки на 90 дней»).
  const current = months[0]?.month;
  const isRed = (it: { overdue: boolean; date: string }) => it.overdue || it.date.slice(0, 7) === current;
  const grouped = months.map((m) => ({ month: m.month, groups: groupsOf(m.items) }));
  return (
    <section className="rounded-2xl bg-card p-4 shadow-sm">
      <h3 className="text-sm font-semibold">{title}</h3>
      <svg viewBox={`0 0 ${W} 44`} role="img" aria-label={title} className="mt-2 block w-full">
        <line x1={PAD} x2={W - PAD} y1={22} y2={22} strokeWidth={4} strokeLinecap="round" className="stroke-border" />
        {[1, 2].map((i) => (
          <line key={i} x1={PAD + SEG * i} x2={PAD + SEG * i} y1={6} y2={38} strokeWidth={2} className="stroke-muted-foreground" />
        ))}
        {/* Точка — на группу: у свёрнутых 17 машин одна дата, и точки легли бы друг на друга. */}
        {grouped.flatMap((m, mi) =>
          m.groups.map((g, i) => (
            <circle
              key={`${mi}-${i}`}
              cx={PAD + SEG * (mi + fraction(g.items[0], m.month))}
              cy={22}
              r={8}
              className={isRed(g) ? "fill-danger" : "fill-accent"}
            />
          )),
        )}
      </svg>
      {total === 0 && emptyText && <p className="mt-2 text-sm text-muted-foreground">{emptyText}</p>}
      {/* Строки переносятся, а не обрезаются: в трети карточки «Расторжение · B-KEP 1016 · 08.10» не помещается. */}
      <div className="mt-2 grid grid-cols-3 gap-3 text-xs">
        {grouped.map((m) => (
          <div key={m.month} className="min-w-0 space-y-0.5">
            <p className="font-semibold text-muted-foreground">{monthNameOf(m.month, locale)}</p>
            {m.groups.map((g, gi) => {
              const kind = kindLabels[g.kind];
              const day = dayMonth(g.date, locale);
              const markText = g.overdue && overdueLabel ? `· ${overdueLabel}` : "";
              const mark = markText ? ` ${markText}` : "";
              const cls = isRed(g) ? "text-danger" : "";
              if (g.items.length > 1) {
                const tail = `· ${day} — ${vehiclesLabel.replace("{count}", String(g.items.length))}`;
                return (
                  <DeadlineGroup
                    key={gi}
                    kind={kind}
                    tail={tail}
                    mark={markText || undefined}
                    title={`${kind} ${tail}${mark}`}
                    red={isRed(g)}
                    entries={g.items.map((it) => ({
                      text: it.plate ?? it.label ?? kind,
                      href: it.vehicleId ? `/fleet/${it.vehicleId}` : undefined,
                    }))}
                  />
                );
              }
              const it = g.items[0];
              const who = it.plate ?? it.label;
              // «HU/TÜV · KW BL 21 · 01.12»: перенос — только после вида срока и перед
              // пометкой; номер с датой не рвутся («B-KEP\n1016»).
              const tail = `· ${who ? `${who} · ` : ""}${day}`;
              const text = `${kind} ${tail}${mark}`;
              const body = (
                <>
                  {kind} <span className="whitespace-nowrap">{tail}</span>
                  {/* Пометка — отдельным куском: вместе с номером строка не влезала в треть карточки. */}
                  {markText && (
                    <>
                      {" "}
                      <span className="whitespace-nowrap">{markText}</span>
                    </>
                  )}
                </>
              );
              return it.vehicleId ? (
                <Link key={gi} prefetch={false} href={`/fleet/${it.vehicleId}`} title={text} className={`block break-words hover:underline ${cls}`}>
                  {body}
                </Link>
              ) : (
                <p key={gi} title={text} className={`break-words ${cls}`}>
                  {body}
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
