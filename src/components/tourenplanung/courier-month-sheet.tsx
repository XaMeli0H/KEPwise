// Месячный лист курьеров FLEX на экране (вкладка «Лист», режим «Месяц · курьеры»).
//
// Таблица «курьеры × календарные дни месяца»: что видит фирма перед тем, как
// отправить отчёт заказчику. Данные считает `buildCourierMonth`, здесь только
// разметка: ни запросов, ни состояния — серверный компонент, `<details>` без JS.
// Клетка, с днём которой есть что делать, — кнопка: она открывает форму назначения
// поверх листа (клиентская обёртка `CourierMonthHost`), в «День» не уводит. Что с днём
// можно сделать, решает то же правило, что на «Дне» (`courierRowAction`); клетка без
// действия — простой текст, а не выключенная кнопка. Спек 2026-10-11-flex-courier-day-plan, § 6.3.
import Link from "next/link";
import { DownloadLink } from "@/components/download/download-link";
import { intlLocale } from "@/lib/i18n/datetime";
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import { courierRowAction } from "@/lib/tourenplanung/courier";
import type { CourierMonth, MonthCell } from "@/lib/tourenplanung/courier-month";
import { monthCellKey } from "@/lib/tourenplanung/courier-rows";
import { dayNum, dayShort } from "@/lib/tourenplanung/format";
import { CourierMonthHost, MonthCellButton, type CourierMonthForm } from "./courier-month-host";

/** «12.10.2026»: начало учёта может лежать в другом году, чем показанный месяц. */
const fullDate = (iso: string, locale: string) =>
  new Intl.DateTimeFormat(intlLocale(locale), { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${iso}T12:00:00Z`),
  );

const BTN = "rounded-full bg-card px-3 py-1.5 text-xs font-medium shadow-sm";
/** Глухой фон закреплённой колонки имён (как у нижнего листа формы). */
const STICKY_BG = { background: "var(--card)" };

/** Фон клетки: «не заполнено» — тревожный, пустое и нерабочая колонка — серый. */
function cellTone(cell: MonthCell, workday: boolean): string {
  if (cell.kind === "unfilled") return "bg-warning/20";
  if (cell.kind === "blank" || !workday) return "bg-muted/40";
  return "";
}

/** Подпись клетки для чтения с экрана: «—» и пустое сами по себе ничего не говорят. */
function cellLabel(name: string, c: MonthCell, locale: Locale): string {
  const head = `${name} · ${dayNum(c.date, locale)}`;
  // Запись на день вне работы в фирме: знак «×» вслух ничего не скажет — говорим, что это и что с ним делать.
  if (c.leftover) return `${head}: ${t(locale, "cmLeftover")}`;
  if (c.kind === "blank") return head;
  return `${head}: ${c.kind === "unfilled" ? t(locale, "cmLegendUnfilled") : c.code}`;
}

/** Знак клетки с записью на день, когда человек в фирме не работает. Только экран: в файлах его нет. */
const LEFTOVER = "×";

/** Цвет кода: отсутствие приглушено, чтобы работа читалась сразу. */
const codeTone = (kind: MonthCell["kind"]) =>
  kind === "U" || kind === "UU" || kind === "EZ" || kind === "K" || kind === "A" || kind === "FR" ? "text-muted-foreground" : "";

export function CourierMonthSheet({
  month, sheet, locale, today, hasState, providerBlocked, hasCouriers, canSetFlex, canOpenDepots, form,
}: {
  /** YYYY-MM — для адреса выгрузки. */
  month: string;
  sheet: CourierMonth;
  locale: Locale;
  today: string;
  /** Земля локации задана: без неё праздники не знаем и считаем их рабочими. */
  hasState: boolean;
  /** Платформенный аккаунт: больничных в таблице нет, счётчик «не заполнено» завышен. */
  providerBlocked: boolean;
  /** Есть ли в локации хоть один FLEX или запись дня курьера. */
  hasCouriers: boolean;
  /** Может сам выбрать FLEX в карточке сотрудника (см. `CourierDayProps.canSetFlex`). */
  canSetFlex: boolean;
  /** Может открыть «Локации» (`/settings/depots`) — там задают землю; иначе строка про землю без ссылки. */
  canOpenDepots: boolean;
  /** Что нужно форме назначения, которую открывает клетка (то же, что получает «День»). */
  form: CourierMonthForm;
}) {
  if (!hasCouriers) {
    return (
      <section className="rounded-2xl border border-dashed border-border p-4 text-sm text-muted-foreground">
        <p>{t(locale, "cdNoCouriers")}</p>
        {canSetFlex ? (
          <Link href="/employees" className="mt-2 inline-flex text-accent">{t(locale, "employees")} ›</Link>
        ) : (
          <p className="mt-2 text-xs">{t(locale, "cdNoCouriersAsk")}</p>
        )}
      </section>
    );
  }

  const workday = new Map(sheet.days.map((d) => [d.date, d.workday]));
  // Что можно сделать с днём — по строкам формы: у платформенного аккаунта они уже вычищены,
  // и клетка, державшаяся на одной заметке, кнопкой не станет.
  const actionOf = new Map(form.rows.map((r) => [monthCellKey(r.employee_id, r.date), courierRowAction(r)]));
  const notes = sheet.details.filter((d) => d.note !== "");
  const file = (format: "pdf" | "xlsx") => `/api/tourenplanung/courier-month?month=${month}&format=${format}`;

  // Постоянные коды листа; сокращения мест месяца идут следом из `sheet.legend`.
  const legend: { code: string; label: string; tone?: string }[] = [
    { code: "07", label: t(locale, "cmLegendDrives") },
    { code: "12+", label: t(locale, "cmLegendHelp") },
    { code: "07*", label: t(locale, "cmLegendMulti") },
    { code: "HD", label: t(locale, "cmLegendOwn") },
    { code: "U", label: t(locale, "tpAbsVacation") },
    { code: "UU", label: t(locale, "tpAbsUnpaid") },
    { code: "EZ", label: t(locale, "tpAbsParental") },
    { code: "FR", label: t(locale, "cdFrei") },
    // Платформенному аккаунту больничные не отдаются вовсе — кода K в его таблице не бывает.
    ...(providerBlocked ? [] : [{ code: "K", label: t(locale, "tpAbsSick") }]),
    { code: "A", label: t(locale, "tpAbsOther") },
    { code: "—", label: t(locale, "cmLegendUnfilled"), tone: "bg-warning/20" },
    ...sheet.legend,
    // Знак объясняем, только когда он в таблице есть: случай редкий, строка легенды была бы шумом.
    ...(sheet.rows.some((r) => r.cells.some((c) => c.leftover)) ? [{ code: LEFTOVER, label: t(locale, "cmLeftover"), tone: "bg-muted/40" }] : []),
  ];

  return (
    <CourierMonthHost month={month} today={today} locale={locale} providerBlocked={providerBlocked} form={form}>
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 text-xs text-muted-foreground">
          {sheet.trackingFrom !== null
            ? `${tFormat(locale, "cmTrackingFrom", { date: fullDate(sheet.trackingFrom, locale) })} · ${tFormat(locale, "cmUnfilled", { n: sheet.unfilled })}`
            : // «Назначь первый день» — только тому, кто назначить может; остальным — что учёта ещё нет.
              t(locale, form.canEdit && !providerBlocked ? "cmTrackingNone" : "cmTrackingNoneRead")}
        </p>
        <DownloadLink href={file("pdf")} className={BTN}>⤓ {t(locale, "tpPdf")}</DownloadLink>
        <DownloadLink href={file("xlsx")} className={BTN}>⤓ {t(locale, "tpExcel")}</DownloadLink>
      </div>

      {providerBlocked && (
        // Вторая строка — почему клетки здесь только читаются и что сделать: до первого нажатия.
        <div className="space-y-1 rounded-xl border border-dashed border-border p-3 text-xs text-muted-foreground">
          <p>{t(locale, "sickProviderBlocked")}</p>
          <p>{t(locale, "cdProviderReadOnly")}</p>
        </div>
      )}
      {!hasState && (
        <p className="rounded-xl border border-dashed border-border p-3 text-xs text-muted-foreground">
          {canOpenDepots ? <Link href="/settings/depots" className="text-accent">{t(locale, "cmNoState")} ›</Link> : t(locale, "cmNoState")}
        </p>
      )}

      <div className="overflow-x-auto rounded-2xl bg-card shadow-sm">
        <table className="min-w-full border-separate border-spacing-0 text-[11px]">
          <thead>
            <tr>
              {/* Не bg-card: в стеклянном стиле он полупрозрачный, и прокрученные клетки просвечивали
                  сквозь закреплённую колонку. Сама переменная `--card` глухая в обеих темах. */}
              <th scope="col" style={STICKY_BG} className="sticky left-0 z-10 px-2 py-1.5 text-left font-medium text-muted-foreground">
                <span className="sr-only">{t(locale, "employees")}</span>
              </th>
              {sheet.days.map((d) => (
                <th
                  key={d.date}
                  scope="col"
                  className={`min-w-9 px-0.5 py-1 text-center font-medium ${d.workday ? "" : "bg-muted/40 text-muted-foreground"} ${d.date === today ? "text-accent" : ""}`}
                >
                  <span className="block">{Number(d.date.slice(8))}</span>
                  <span className="block text-[9px] font-normal text-muted-foreground">{dayShort(d.date, locale)}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {/* Курьеры в локации есть, а в этом месяце никто из них не работал (все приняты позже
                или месяц до первого приёма): без строки таблица из одной шапки выглядит поломкой. */}
            {sheet.rows.length === 0 && (
              <tr>
                <td colSpan={sheet.days.length + 1} className="border-t border-border px-2 py-3 text-xs text-muted-foreground">
                  {t(locale, "cmNoRowsThisMonth")}
                </td>
              </tr>
            )}
            {sheet.rows.map((r) => (
              <tr key={r.employee_id}>
                <th scope="row" style={STICKY_BG} className="sticky left-0 z-10 max-w-32 truncate whitespace-nowrap border-t border-border px-2 py-1.5 text-left text-xs font-medium">
                  {r.name}
                </th>
                {r.cells.map((c) => {
                  const key = monthCellKey(r.employee_id, c.date);
                  const inner = `relative block min-h-8 w-full px-0.5 py-1.5 text-center font-medium tabular-nums ${codeTone(c.kind)} ${c.date === today ? "ring-1 ring-inset ring-accent" : ""}`;
                  const content = (
                    <>
                      {/* Ушёл или ещё не вышел, а запись осталась: серую клетку от соседних отличает знак (решение 45). */}
                      {c.leftover ? <span data-leftover aria-hidden className="text-muted-foreground">{LEFTOVER}</span> : c.code}
                      {c.note && <span data-note-dot aria-hidden className="absolute right-0.5 top-0.5 size-1.5 rounded-full bg-accent" />}
                    </>
                  );
                  return (
                    <td key={c.date} className={`border-t border-border p-0 text-center ${cellTone(c, workday.get(c.date) ?? true)}`}>
                      {(actionOf.get(key) ?? "none") === "none" ? (
                        // Делать с днём нечего (отсутствует или вне фирмы без записи, не FLEX без записи):
                        // простая клетка, чтобы чтение с экрана не объявляло мёртвый элемент управления.
                        <span className={inner}>{content}</span>
                      ) : (
                        <MonthCellButton cellKey={key} label={cellLabel(r.name, c, locale)} className={inner}>{content}</MonthCellButton>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ul data-testid="cm-legend" className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
        {legend.map((l) => (
          <li key={`${l.code}|${l.label}`}>
            <span className={`rounded px-1 font-medium text-foreground ${l.tone ?? ""}`}>{l.code}</span> {l.label}
          </li>
        ))}
        <li>
          <span aria-hidden className="mr-1 inline-block size-1.5 rounded-full bg-accent align-middle" />
          {t(locale, "cmLegendNote")}
        </li>
      </ul>

      {notes.length > 0 && (
        <details className="rounded-2xl bg-card p-3 text-xs shadow-sm">
          <summary className="cursor-pointer font-medium">{tFormat(locale, "cmNotes", { n: notes.length })}</summary>
          <ul className="mt-2 space-y-2">
            {notes.map((n) => (
              // Ключ — сотрудник и день (пара в `details` единственная), не имя: однофамильцы не редкость.
              <li key={`${n.employee_id}|${n.date}`}>
                <p>
                  <span className="font-medium">{dayShort(n.date, locale)} {dayNum(n.date, locale)} · {n.name}</span>{" "}
                  <span className="text-muted-foreground">{n.where}</span>
                </p>
                <p className="whitespace-pre-wrap">{n.note}</p>
              </li>
            ))}
          </ul>
        </details>
      )}
    </CourierMonthHost>
  );
}
