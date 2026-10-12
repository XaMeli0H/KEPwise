// Шкала «Сроки на 90 дней»: три календарных месяца, точки на датах, ниже — списки
// по месяцам. Просроченное (deadlineMonths кладёт его в первый месяц) краснеет.
// Серверный компонент; названия видов сроков приходят готовыми (kindLabels).
// В месяце одна строка на вид срока (groupByKind, владелец 05.10): один срок —
// «HU/TÜV · B-KEP 1004 · 06.11», несколько — «HU/TÜV — 3 ▸», раскрывается кликом
// (DeadlineGroup, клиентский кусок).
// «Все локации» (07.10, `allScope`): срок ведёт в депо машины через `/locations/open`
// (DashLink рисует такой адрес обычной `<a>`); в одной локации — карточка, как прежде.
import { locationsOpenHref } from "@/lib/auth/scope";
import { DashLink } from "./dash-link";
import { DeadlineGroup } from "./deadline-group";
import { DeadlineUnit, NB, entryTitle, type DeadlineEntry } from "./deadline-line";
import { groupByKind, mergeDots, type DeadlineItem, type DeadlineKind, type deadlineMonths } from "@/lib/dashboard/deadlines";
import { intlLocale } from "@/lib/i18n/datetime";
import type { Locale } from "@/lib/i18n/messages";

const W = 510;
const PAD = 10;
const SEG = (W - PAD * 2) / 3;
const R = 6;

function monthNameOf(month: string, locale: Locale): string {
  const [y, m] = month.split("-").map(Number);
  return new Intl.DateTimeFormat(intlLocale(locale), { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, 1)));
}

// День и месяц по правилам языка зрителя («01.10», «01/10»); UTC — дата без пояса.
function dayMonth(iso: string, locale: Locale): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Intl.DateTimeFormat(intlLocale(locale), { day: "2-digit", month: "2-digit", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, d)));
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
  overdueLabel,
  allScope = false,
}: {
  title: string;
  months: ReturnType<typeof deadlineMonths>;
  locale: Locale;
  kindLabels: Record<DeadlineKind, string>;
  emptyText?: string;
  hiddenNote?: string;
  /** Пометка после даты у просроченного: «просрочено». */
  overdueLabel?: string;
  /** «Все локации»: ссылки — вход в депо срока, а не карточка активной локации. */
  allScope?: boolean;
}) {
  const total = months.reduce((s, m) => s + m.items.length, 0);
  // Красным — просроченное и всё, что истекает в текущем месяце (спек «Сроки на 90 дней»).
  const current = months[0]?.month;
  const isRed = (it: { overdue: boolean; date: string }) => it.overdue || it.date.slice(0, 7) === current;
  const grouped = months.map((m) => ({ month: m.month, groups: groupByKind(m.items) }));
  // Точка на дату; соседние, что налезли бы друг на друга, — одной точкой
  // (31 красная точка в октябре читалась как сплошная полоса).
  const dots = mergeDots(
    months.flatMap((m, mi) => m.items.map((it) => ({ x: PAD + SEG * (mi + fraction(it, m.month)), red: isRed(it) }))),
    R * 2,
  );
  const entryOf = (it: DeadlineItem): DeadlineEntry => ({
    who: it.plate ?? it.label ?? null,
    plate: it.plate != null,
    day: dayMonth(it.date, locale),
    ...(it.overdue && overdueLabel ? { mark: overdueLabel } : {}),
    ...(it.vehicleId ? { href: allScope ? locationsOpenHref(it.orgId, `/fleet/${it.vehicleId}`) : `/fleet/${it.vehicleId}` } : {}),
    red: isRed(it),
  });
  return (
    <section className="rounded-2xl bg-card p-4 shadow-sm">
      <h3 className="text-sm font-semibold">{title}</h3>
      {/* Дашборд по кнопке на узком телефоне (320 px): шкала и три месяца держат наименьшую
          ширину и прокручиваются внутри рамки (`.dash-strip`, globals.css) — в колонке 70 px
          слова рвались посреди («Расторжени-е»). На компьютере обёртка ничего не меняет. */}
      <div className="dash-strip">
        <div>
          <svg viewBox={`0 0 ${W} 44`} role="img" aria-label={title} className="mt-2 block w-full">
            <line x1={PAD} x2={W - PAD} y1={22} y2={22} strokeWidth={4} strokeLinecap="round" className="stroke-border" />
            {[1, 2].map((i) => (
              <line key={i} x1={PAD + SEG * i} x2={PAD + SEG * i} y1={6} y2={38} strokeWidth={2} className="stroke-muted-foreground" />
            ))}
            {dots.map((d, i) => (
              <circle key={i} cx={d.x} cy={22} r={R} className={d.red ? "fill-danger-vivid" : "fill-accent"} />
            ))}
          </svg>
          {total === 0 && emptyText && <p className="mt-2 text-sm text-muted-foreground">{emptyText}</p>}
          {/* Строки переносятся, а не обрезаются: «Расторжение · B-KEP 1016 · 08.10» в треть карточки не влезает. */}
          <div className="mt-2 grid grid-cols-3 gap-3 text-xs">
            {grouped.map((m) => (
              <div key={m.month} className="min-w-0 space-y-0.5">
                <p className="font-semibold text-muted-foreground">{monthNameOf(m.month, locale)}</p>
                {m.groups.map((g) => {
                  const kind = kindLabels[g.kind];
                  const red = g.items.some(isRed);
                  if (g.items.length > 1) {
                    const overdueNote = g.overdue > 0 && overdueLabel ? `${g.overdue} ${overdueLabel}` : undefined;
                    return (
                      <DeadlineGroup
                        key={g.kind}
                        kind={kind}
                        overdueNote={overdueNote}
                        title={[`${kind} — ${g.items.length}`, overdueNote].filter(Boolean).join(" · ")}
                        red={red}
                        entries={g.items.map(entryOf)}
                      />
                    );
                  }
                  const e = entryOf(g.items[0]);
                  const text = `${kind} · ${entryTitle(e)}`;
                  // «HU/TÜV ·» — точка приклеена к виду: перенос только после неё.
                  const body = (
                    <>
                      {`${kind}${NB}·`} <DeadlineUnit {...e} />
                    </>
                  );
                  const cls = `block break-words ${red ? "text-danger" : ""}`;
                  return e.href ? (
                    <DashLink key={g.kind} href={e.href} title={text} className={`${cls} hover:underline`}>
                      {body}
                    </DashLink>
                  ) : (
                    <p key={g.kind} title={text} className={cls}>
                      {body}
                    </p>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </div>
      {hiddenNote && <p className="mt-2 text-xs text-muted-foreground">{hiddenNote}</p>}
    </section>
  );
}
