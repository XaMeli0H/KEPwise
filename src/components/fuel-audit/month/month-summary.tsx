// «Итог месяца» на экране закрытого месяца (спек 2026-11-11): деньги тремя плитками, месяцы рядом,
// люди для разговора, чем кончился аудит, расход парка, данные и хвосты. Серверный компонент
// без состояния: всё считает модель (`month-summary-screen.ts`), здесь только вёрстка.
//
// Правила точности: оценка перерасхода всегда с «≈» и никогда не складывается с точной суммой
// нарушений; нет оценки — прочерк, а не ноль; разница с прошлым месяцем — только когда снимок
// есть у обоих, абсолютная, без процентов. Имён здесь нет в снимке: модель подставила их по id.
import Link from "next/link";
import type { ReactNode } from "react";
import { formatDate, formatDateTime, formatNumber } from "@/lib/i18n/datetime";
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import { analyticsHref } from "@/lib/fuel-audit/analytics-query";
import { deltaOf, type ColumnWord, type MonthSummarySnapshot } from "@/lib/fuel-audit/month-summary";
import {
  byRuleLabel, fleetNoDataText, hasNoFills, objectionText, personTitle, tileTones, type PersonLine, type SummaryScreenModel,
} from "@/lib/fuel-audit/month-summary-screen";
import { monthLabel, monthShortLabel } from "@/lib/fuel-audit/month-label";
import { findingBlockId } from "@/lib/fuel-audit/person-blocks";
import { resolvePeriod } from "@/lib/fuel-audit/period";
import { monthDate } from "@/lib/fuel-audit/month-actions";
import { actionChipClasses } from "@/components/ui/action-chip";

const WORD_KEY: Record<ColumnWord, string> = {
  running: "fuelSumWordRunning",
  reopened: "fuelSumWordReopened",
  closed_no_summary: "fuelSumWordNoSummary",
  before_start: "fuelSumWordBefore",
  empty: "fuelSumWordEmpty",
};

const CARD = "rounded-2xl bg-card p-4 shadow-sm";

/** Номера шагов страницы месяца, к которым ведут ссылки блока. */
export type Steps = { binding: number; findings: number };
const TITLE = "text-base font-semibold";
const DASH = "—";

/** Кому разница хороша: меньше трат и нарушений — зелёным, больше — жёлтым. */
function deltaTone(d: number): string {
  return d < 0 ? "text-success" : d > 0 ? "text-warning" : "text-muted-foreground";
}

function signed(d: number, text: string): string {
  return `${d > 0 ? "+" : d < 0 ? "−" : ""}${text}`;
}

export function MonthSummary({
  model,
  locale,
  tz,
  steps,
}: {
  model: SummaryScreenModel;
  locale: Locale;
  tz: string;
  /** Номера шагов «Привязка» и «Находки» на этом экране: ссылка из блока человека ведёт к ним. */
  steps: Steps;
}) {
  const { summary } = model;
  const eur = (n: number) => `${formatNumber(n, locale, 2)} €`;
  const liters = (n: number) => formatNumber(n, locale, 1);
  const int = (n: number) => formatNumber(n, locale, 0);

  const prevColumn = model.columns[1];
  const prev: MonthSummarySnapshot | null = prevColumn?.column.kind === "snapshot" ? prevColumn.column.summary : null;

  const noFills = hasNoFills(summary);
  const when = formatDateTime(model.signedAt, tz, locale);
  const who = model.signedBy ?? t(locale, "fuelFormerEmployee");

  return (
    <section aria-label={t(locale, "fuelSumTitle")} className="space-y-3">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">{t(locale, "fuelSumTitle")}</h2>
        {model.companyWide && <p className="text-xs leading-snug text-muted-foreground">{t(locale, "fuelSumCompany")}</p>}
        {model.note && (
          <p className="rounded-xl bg-muted/60 px-3 py-2 text-sm leading-snug">
            <span className="block text-xs text-muted-foreground">{t(locale, "fuelSumNoteLabel")}</span>
            <span className="whitespace-pre-line break-words">{model.note}</span>
          </p>
        )}
        <p className="text-xs leading-snug tabular-nums text-muted-foreground">
          {tFormat(locale, model.collected ? "fuelSumCollectedBy" : "fuelSumClosedBy", { who, date: when })}
        </p>
        {model.changedDecisions > 0 && (
          <p className="rounded-xl bg-warning/15 px-3 py-2 text-sm leading-snug text-warning">
            {tFormat(locale, "fuelSumChanged", { n: int(model.changedDecisions) })}
          </p>
        )}
      </div>

      {/* Месяц без заправок: одна строка вместо денег и людей — иначе «0 €» и «нарушений нет» читаются как «проверено, чисто». */}
      {noFills ? (
        <p className={`${CARD} text-sm leading-snug text-muted-foreground`}>{t(locale, "fuelSumNoFills")}</p>
      ) : (
        <Tiles summary={summary} prev={prev} locale={locale} eur={eur} liters={liters} int={int} />
      )}
      <MonthsTable model={model} locale={locale} eur={eur} int={int} />
      {!noFills && <People model={model} locale={locale} steps={steps} eur={eur} liters={liters} int={int} />}
      <div className="grid gap-3 lg:grid-cols-2">
        <Outcome summary={summary} locale={locale} int={int} />
        <Fleet model={model} prev={prev} locale={locale} int={int} />
      </div>
      <Data summary={summary} today={model.today} locale={locale} int={int} />
    </section>
  );
}

// ── 1. Деньги ────────────────────────────────────────────────────────────────

function Tile({ label, tone = "", children }: { label: string; tone?: string; children: ReactNode }) {
  return (
    <div className={`${CARD} space-y-1.5`}>
      <p className={`text-sm font-semibold ${tone || "text-muted-foreground"}`}>{label}</p>
      {children}
    </div>
  );
}

const BIG = "text-3xl font-bold leading-tight tabular-nums break-words";

function Tiles({
  summary, prev, locale, eur, liters, int,
}: {
  summary: MonthSummarySnapshot; prev: MonthSummarySnapshot | null; locale: Locale;
  eur: (n: number) => string; liters: (n: number) => string; int: (n: number) => string;
}) {
  const m = summary.money;
  const over = m.overNorm;
  const spentDelta = prev ? deltaOf(m.spentNet, prev.money.spentNet) : null;
  const source = m.priceSource === "invoice" ? "fuelSumSrcInvoice" : m.priceSource === "contract" ? "fuelSumSrcContract" : m.priceSource === "mixed" ? "fuelSumSrcMixed" : null;
  const hasOver = over.liters > 0 || over.vehicles > 0;
  // Тон — из общего правила (то же в PDF и письме): спокойная плитка как «Потрачено», строка состояния зелёная.
  const tone = tileTones(summary);
  const noViol = summary.counts.violations === 0 && m.violationFills === 0;
  return (
    <div className="grid gap-3 md:grid-cols-3">
      <Tile label={t(locale, "fuelSumSpent")}>
        <p className={BIG}>{eur(m.spentNet)}</p>
        {spentDelta !== null && (
          <p className={`text-sm tabular-nums ${deltaTone(spentDelta)}`}>
            {spentDelta === 0
              ? t(locale, "fuelSumVsPrevSame")
              : tFormat(locale, spentDelta < 0 ? "fuelSumVsPrevLess" : "fuelSumVsPrevMore", { delta: eur(Math.abs(spentDelta)) })}
          </p>
        )}
        <p className="text-xs leading-snug text-muted-foreground">
          {t(locale, "fuelSumSpentHint")}{source ? ` · ${t(locale, source)}` : ""}
        </p>
        {m.unpricedFills > 0 && (
          <p className="text-xs leading-snug tabular-nums text-warning">{tFormat(locale, "fuelSumUnpriced", { n: int(m.unpricedFills) })}</p>
        )}
      </Tile>
      <Tile label={t(locale, "fuelSumViol")} tone={tone.violations === "warm" ? "text-warning" : ""}>
        <p className={BIG}>{eur(m.violationNet)}</p>
        <p className={`text-sm tabular-nums${tone.violations === "calm" ? " text-success" : ""}`}>
          {noViol
            ? t(locale, "fuelSumNoViol")
            : tFormat(locale, "fuelSumViolLine", { fills: int(m.violationFills), liters: liters(m.violationLiters), people: int(summary.counts.peopleWithViolations) })}
        </p>
        {/* Без цены заправка вошла в сумму нулём: число рядом, чтобы ноль не выглядел точным. */}
        {m.violationUnpricedFills > 0 && (
          <p className="text-xs leading-snug tabular-nums text-warning">{tFormat(locale, "fuelSumViolUnpriced", { n: int(m.violationUnpricedFills) })}</p>
        )}
        <p className="text-xs leading-snug text-muted-foreground">{t(locale, "fuelSumViolHint")}</p>
      </Tile>
      <Tile label={t(locale, "fuelSumOver")} tone={tone.overspend === "warm" ? "text-warning" : ""}>
        {/* Оценка — всегда с «≈», нет оценки — прочерк; к точной сумме нарушений не добавляется. */}
        <p className={BIG}>{over.estimateEur !== null ? `≈ ${eur(over.estimateEur)}` : DASH}</p>
        <p className={`text-sm tabular-nums${tone.overspend === "calm" ? " text-success" : ""}`}>
          {hasOver ? tFormat(locale, "fuelSumOverLine", { liters: liters(over.liters), vehicles: int(over.vehicles) }) : t(locale, "fuelSumOverNone")}
        </p>
        <p className="text-xs leading-snug text-muted-foreground">{t(locale, "fuelSumOverHint")}</p>
        {hasOver && over.estimateEur === null && <p className="text-xs leading-snug text-warning">{t(locale, "fuelSumOverNoPrice")}</p>}
        {over.estimateEur !== null && over.unpricedFindings > 0 && (
          <p className="text-xs leading-snug tabular-nums text-warning">{tFormat(locale, "fuelSumOverUnpriced", { n: int(over.unpricedFindings) })}</p>
        )}
      </Tile>
    </div>
  );
}

// ── 2. Месяцы рядом ──────────────────────────────────────────────────────────

function MonthsTable({
  model, locale, eur, int,
}: { model: SummaryScreenModel; locale: Locale; eur: (n: number) => string; int: (n: number) => string }) {
  const med = (n: number | null, estimated: boolean) => (n === null ? DASH : `${estimated ? "≈ " : ""}${formatNumber(n, locale, 1)}`);
  const whole = (n: number) => formatNumber(n, locale, 0);
  const unitKey = model.summary.fleet.product === "electric" ? "fuelKwhPer100" : "fuelPer100";
  // `short` — телефон: единица в подписи строки, число без «€» и без копеек; `full` — от `sm`.
  const rows: {
    key: string; label: string; shortLabel: string;
    value: (s: MonthSummarySnapshot) => number | null;
    show: (s: MonthSummarySnapshot) => string;
    short: (s: MonthSummarySnapshot) => string;
    digits: number;
  }[] = [
    { key: "spent", label: t(locale, "fuelSumSpent"), shortLabel: t(locale, "fuelSumRowSpentShort"), value: (s) => s.money.spentNet, show: (s) => eur(s.money.spentNet), short: (s) => whole(s.money.spentNet), digits: 2 },
    { key: "viol", label: t(locale, "fuelSumViol"), shortLabel: t(locale, "fuelSumRowViolShort"), value: (s) => s.money.violationNet, show: (s) => eur(s.money.violationNet), short: (s) => whole(s.money.violationNet), digits: 2 },
    { key: "count", label: t(locale, "fuelSumRowCount"), shortLabel: t(locale, "fuelSumRowCount"), value: (s) => s.counts.violations, show: (s) => int(s.counts.violations), short: (s) => int(s.counts.violations), digits: 0 },
    { key: "people", label: t(locale, "fuelSumRowPeople"), shortLabel: t(locale, "fuelSumRowPeopleShort"), value: (s) => s.counts.peopleWithViolations, show: (s) => int(s.counts.peopleWithViolations), short: (s) => int(s.counts.peopleWithViolations), digits: 0 },
    { key: "median", label: t(locale, "fuelSumRowMedian"), shortLabel: t(locale, unitKey), value: (s) => s.fleet.median, show: (s) => med(s.fleet.median, s.fleet.estimated), short: (s) => med(s.fleet.median, s.fleet.estimated), digits: 1 },
  ];
  // Слева направо — от старого к новому; разница — к прошлому месяцу, и только если снимки у обоих.
  // На телефоне колонки разницы нет: три месяца целиком влезают в 358 px без прокрутки.
  const cols = [...model.columns].reverse();
  const current = model.columns[0].column;
  const prev = model.columns[1];
  const prevSnap = prev?.column.kind === "snapshot" ? prev.column.summary : null;
  const curSnap = current.kind === "snapshot" ? current.summary : null;
  const cell = "px-1.5 py-2 text-right tabular-nums sm:px-3 sm:py-2.5";
  const diffCell = `hidden sm:table-cell ${cell}`;
  return (
    <section aria-label={t(locale, "fuelSumMonthsTitle")} className={`${CARD} space-y-2`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 className={TITLE}>{t(locale, "fuelSumMonthsTitle")}</h3>
        <p className="text-xs text-muted-foreground">{t(locale, "fuelSumMonthsHint")}</p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-[13px] sm:min-w-[34rem] sm:text-sm">
          <thead>
            <tr className="text-xs text-muted-foreground">
              <th scope="col" className="px-1.5 py-2 text-left font-medium sm:px-3">{t(locale, "fuelSumMetric")}</th>
              {cols.map((c, i) => {
                const isCurrent = i === cols.length - 1;
                const label = (
                  <>
                    <span className="sm:hidden">{monthShortLabel(c.month, locale)}</span>
                    <span className="hidden sm:inline">{monthLabel(c.month, locale)}</span>
                  </>
                );
                return (
                  <th key={c.month} scope="col" className={`px-1.5 py-2 text-right sm:px-3 ${isCurrent ? "rounded-t-lg bg-muted font-semibold text-foreground" : "font-medium"}`}>
                    {isCurrent ? label : <Link href={`/fuel/audit/${c.month}`} prefetch={false} className="hover:underline">{label}</Link>}
                  </th>
                );
              })}
              <th scope="col" className={`${diffCell} font-medium`}>{prev ? t(locale, "fuelSumDeltaCol") : ""}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, ri) => {
              const d = curSnap && prevSnap ? deltaOf(r.value(curSnap), r.value(prevSnap)) : null;
              return (
                <tr key={r.key} className="border-t border-border">
                  <th scope="row" className="px-1.5 py-2 text-left font-medium sm:px-3 sm:py-2.5">
                    <span className="sm:hidden">{r.shortLabel}</span>
                    <span className="hidden sm:inline">{r.label}</span>
                  </th>
                  {cols.map((c, i) => {
                    const isCurrent = i === cols.length - 1;
                    const bg = isCurrent ? `bg-muted font-semibold${ri === rows.length - 1 ? " rounded-b-lg" : ""}` : "text-muted-foreground";
                    if (c.column.kind === "snapshot") {
                      return (
                        <td key={c.month} className={`${cell} ${bg}`}>
                          <span className="sm:hidden">{r.short(c.column.summary)}</span>
                          <span className="hidden sm:inline">{r.show(c.column.summary)}</span>
                        </td>
                      );
                    }
                    // Слово колонки — в первой строке, дальше прочерки: одно слово на месяц, а не пять.
                    return <td key={c.month} className={`${cell} ${bg} ${ri === 0 ? "break-words text-[11px] leading-tight sm:text-xs" : ""}`}>{ri === 0 ? t(locale, WORD_KEY[c.column.word]) : DASH}</td>;
                  })}
                  <td className={`${diffCell} ${d === null ? "text-muted-foreground" : deltaTone(d)}`}>
                    {d === null ? DASH : d === 0 ? "0" : signed(d, formatNumber(Math.abs(d), locale, r.digits))}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// ── 3. С кем говорить ────────────────────────────────────────────────────────

/** Куда ведёт «Открыть замечания» (`PersonLine.link`, решает модель). */
function findingsHref(line: PersonLine, steps: Steps): string {
  if (line.link === "binding") return `#step-${steps.binding}`;
  if (line.link === "step") return `#step-${steps.findings}`;
  return `#${findingBlockId("decided", line.key)}`;
}

function PersonCard({
  line, locale, steps, eur, liters, int,
}: {
  line: PersonLine; locale: Locale; steps: Steps;
  eur: (n: number) => string; liters: (n: number) => string; int: (n: number) => string;
}) {
  const { title, sub } = personTitle(line, (key, vars) => (vars ? tFormat(locale, key, vars) : t(locale, key)));
  return (
    <div className="space-y-1.5 rounded-xl bg-muted/60 p-3">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <span className="min-w-0 break-words text-sm font-semibold">{title}</span>
        <span className="flex flex-wrap items-center gap-1.5">
          {line.former && <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">{t(locale, "fuelSumFormer")}</span>}
          {line.streak >= 2 && (
            <span className="rounded-full bg-warning/15 px-2 py-0.5 text-xs font-semibold tabular-nums text-warning">
              {tFormat(locale, "fuelSumStreak", { n: int(line.streak) })}
            </span>
          )}
        </span>
      </div>
      {sub && <p className="text-xs leading-snug tabular-nums text-muted-foreground">{sub}</p>}
      <p className="text-sm tabular-nums">
        {tFormat(locale, "fuelSumPersonLine", { n: int(line.violations), liters: liters(line.liters), eur: eur(line.netEur) })}
      </p>
      {/* Не больше двух комментариев, каждый в две строки: остальное — по ссылке к шагу «Находки». */}
      {line.comments.slice(0, 2).map((c, i) => (
        <p key={i} className="line-clamp-2 break-words text-sm leading-snug text-muted-foreground">{tFormat(locale, "fuelSumComment", { text: c })}</p>
      ))}
      <div>
        {/* Блок человека в шаге «Находки»; у «прочего» — шаг целиком; одни «без привязки» — шаг «Привязка». */}
        <Link
          href={findingsHref(line, steps)}
          prefetch={false}
          className={actionChipClasses()}
        >{t(locale, "fuelSumOpenFindings")}</Link>
      </div>
    </div>
  );
}

function People({
  model, locale, steps, eur, liters, int,
}: {
  model: SummaryScreenModel; locale: Locale; steps: Steps;
  eur: (n: number) => string; liters: (n: number) => string; int: (n: number) => string;
}) {
  const { shown, hidden } = model.people;
  const card = (l: PersonLine) => (
    <PersonCard key={l.key} line={l} locale={locale} steps={steps} eur={eur} liters={liters} int={int} />
  );
  return (
    <section aria-label={t(locale, "fuelSumPeopleTitle")} className={`${CARD} space-y-2`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 className={TITLE}>{t(locale, "fuelSumPeopleTitle")}</h3>
        {shown.length > 0 && <p className="text-xs text-muted-foreground">{t(locale, "fuelSumPeopleHint")}</p>}
      </div>
      {shown.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t(locale, "fuelSumNoViol")}</p>
      ) : (
        <>
          {model.prevMissingNote && <p className="text-xs leading-snug text-muted-foreground">{t(locale, "fuelSumPrevMissing")}</p>}
          <div className="space-y-2">{shown.map(card)}</div>
          {hidden.length > 0 && (
            <details className="group space-y-2">
              <summary className="inline-flex min-h-11 cursor-pointer items-center text-sm font-medium text-accent">
                {tFormat(locale, "fuelSumMore", { n: int(hidden.length) })}
              </summary>
              <div className="space-y-2">{hidden.map(card)}</div>
            </details>
          )}
        </>
      )}
    </section>
  );
}

// ── 4. Чем кончился аудит ────────────────────────────────────────────────────

function Outcome({ summary, locale, int }: { summary: MonthSummarySnapshot; locale: Locale; int: (n: number) => string }) {
  const o = summary.outcome;
  const total = o.ok + o.wrongVehicle + o.violation;
  // Слова решений — те же ключи, что у кнопок решения в шаге «Находки» на этом же экране.
  const parts = [
    { key: "ok", label: "fuelVerdictOk", n: o.ok, bar: "bg-success-vivid" },
    { key: "wrong", label: "fuelVerdictWrongVehicle", n: o.wrongVehicle, bar: "bg-accent" },
    { key: "violation", label: "fuelVerdictViolation", n: o.violation, bar: "bg-warning-vivid" },
  ];
  return (
    <section aria-label={t(locale, "fuelSumOutcomeTitle")} className={`${CARD} space-y-3`}>
      <h3 className={TITLE}>{t(locale, "fuelSumOutcomeTitle")}</h3>
      {total === 0 && <p className="text-sm text-muted-foreground">{t(locale, "fuelSumOutcomeNone")}</p>}
      {total > 0 && (
        <p className="space-y-0.5">
          <span className="block text-sm text-muted-foreground">{t(locale, "fuelSumOutcomeTotal")}</span>
          <span className="block text-3xl font-bold tabular-nums">{int(total)}</span>
        </p>
      )}
      {total > 0 && (
        <div
          role="img"
          aria-label={parts.map((p) => `${t(locale, p.label)} ${int(p.n)}`).join(", ")}
          className="flex h-3 gap-0.5 overflow-hidden rounded-full"
        >
          {parts.filter((p) => p.n > 0).map((p) => <div key={p.key} className={p.bar} style={{ flex: `${p.n} 1 0` }} />)}
        </div>
      )}
      {total > 0 && <ul className="space-y-1.5 text-sm tabular-nums">
        {parts.map((p) => (
          <li key={p.key} className="flex justify-between gap-3">
            <span className="inline-flex items-center gap-2"><span aria-hidden="true" className={`size-2.5 rounded-[3px] ${p.bar}`} />{t(locale, p.label)}</span>
            <span className="font-semibold">{int(p.n)}</span>
          </li>
        ))}
      </ul>}
      {total > 0 && o.byRule.length > 0 && (
        <div className="space-y-1.5 border-t border-border pt-3 text-sm tabular-nums">
          <p className="text-xs font-semibold text-muted-foreground">{t(locale, "fuelSumByRule")}</p>
          {o.byRule.map((r) => (
            <p key={r.key} className="flex justify-between gap-3">
              <span className="text-muted-foreground">{byRuleLabel(locale, r.key)}</span>
              <span>{int(r.n)}</span>
            </p>
          ))}
        </div>
      )}
    </section>
  );
}

// ── 5. Расход парка ──────────────────────────────────────────────────────────

function Fleet({
  model, prev, locale, int,
}: { model: SummaryScreenModel; prev: MonthSummarySnapshot | null; locale: Locale; int: (n: number) => string }) {
  const f = model.summary.fleet;
  const unitKey = f.product === "electric" ? "fuelKwhPer100" : "fuelPer100";
  const one = (n: number) => formatNumber(n, locale, 1);
  const href = analyticsHref(resolvePeriod("month", monthDate(model.summary.month)));
  const max = Math.max(0, ...f.groups.map((g) => g.median ?? 0));
  const noData = fleetNoDataText(model.summary, (key, vars) => (vars ? tFormat(locale, key, vars) : t(locale, key)), int);
  const delta = (cur: number | null, before: number | null | undefined) => {
    const d = deltaOf(cur, before ?? null);
    return d === null ? null : <span className={`ml-1.5 ${deltaTone(d)}`}>{d === 0 ? "0" : signed(d, formatNumber(Math.abs(d), locale, 1))}</span>;
  };
  return (
    <section aria-label={t(locale, "fuelSumFleetTitle")} className={`${CARD} space-y-3`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 className={TITLE}>{t(locale, "fuelSumFleetTitle")}</h3>
        <Link href={href} className={actionChipClasses()}>{t(locale, "fuelSumFleetOpen")}</Link>
      </div>
      {noData !== null ? (
        <p className="text-sm leading-snug text-muted-foreground">{noData}</p>
      ) : (
      <div className="space-y-3 text-sm tabular-nums">
        <p className="flex justify-between gap-3">
          <span className="font-medium">{t(locale, "fuelSumFleetAll")}</span>
          <span>
            <b>{f.median === null ? DASH : `${f.estimated ? "≈ " : ""}${one(f.median)}`}</b>
            {prev ? delta(f.median, prev.fleet.median) : null}
          </span>
        </p>
        {f.groups.map((g) => (
          <div key={g.key} className="space-y-1">
            <p className="flex justify-between gap-3">
              <span className="min-w-0 break-words">{tFormat(locale, "fuelSumFleetGroup", { name: `${g.make} ${g.model}`.trim(), n: int(g.size) })}</span>
              <span className="shrink-0">
                <b>{g.median === null ? DASH : `${f.estimated ? "≈ " : ""}${one(g.median)}`}</b>
                {delta(g.median, model.fleetPrev.get(g.key))}
              </span>
            </p>
            <div className="h-2 rounded-full bg-muted">
              <div className="h-2 rounded-full bg-accent" style={{ width: `${max > 0 && g.median ? Math.max(4, Math.round((g.median / max) * 100)) : 0}%` }} />
            </div>
          </div>
        ))}
      </div>
      )}
      {/* Подсказка про группы — только когда есть группы, о которых она. */}
      {noData === null && f.groups.length > 0 && (
        <p className="text-xs leading-snug text-muted-foreground">{tFormat(locale, "fuelSumFleetHint", { unit: t(locale, unitKey) })}</p>
      )}
      {f.estimated && <p className="text-xs leading-snug text-muted-foreground">{t(locale, "fuelSumFleetEstimated")}</p>}
    </section>
  );
}

// ── 6. Данные и хвосты ───────────────────────────────────────────────────────

function Data({ summary, today, locale, int }: { summary: MonthSummarySnapshot; today: string; locale: Locale; int: (n: number) => string }) {
  const d = summary.data;
  // Календарная дата без сдвига пояса: полдень UTC выводится в UTC (как `day` страницы месяца).
  const day = (iso: string) => formatDate(`${iso}T12:00:00Z`, "UTC", locale);
  const items: { key: string; tone: "warn" | "mute"; text: string }[] = [];
  // Срок возражения сверяется с «сегодня» в поясе фирмы: прошёл — «истёк», точка по-прежнему нейтральная.
  if (d.objectionDeadline) {
    items.push({ key: "obj", tone: "mute", text: objectionText(d.objectionDeadline, today, (key, vars) => (vars ? tFormat(locale, key, vars) : t(locale, key)), day).text });
  }
  if (d.noConsumption > 0) items.push({ key: "noc", tone: "warn", text: tFormat(locale, "fuelSumNoConsumption", { n: int(d.noConsumption) }) });
  if (d.kmReadings > 0) items.push({ key: "kmr", tone: "warn", text: tFormat(locale, "fuelSumKmReadings", { n: int(d.kmReadings) }) });
  if (d.kmPlanGapVehicles > 0) items.push({ key: "kmp", tone: "warn", text: tFormat(locale, "fuelSumKmPlan", { n: int(d.kmPlanGapVehicles) }) });
  if (d.manualBound > 0) items.push({ key: "man", tone: "warn", text: tFormat(locale, "fuelSumManual", { n: int(d.manualBound) }) });
  const HALF_KEY = { matches: "fuelSumHalfMatches", accepted: "fuelSumHalfAccepted", no_invoice_accepted: "fuelSumHalfNoInvoice", not_reconciled: "fuelSumHalfNotReconciled", open: "fuelSumHalfOpen" } as const;
  const HALF_TONE = { matches: "mute", accepted: "mute", no_invoice_accepted: "mute", not_reconciled: "mute", open: "warn" } as const;
  for (const h of d.halves) {
    items.push({
      key: `half${h.half}`,
      tone: HALF_TONE[h.state],
      text: tFormat(locale, HALF_KEY[h.state], { half: t(locale, h.half === 1 ? "fuelHalfFirst" : "fuelHalfSecond") }),
    });
  }
  const DOT = { warn: "bg-warning", mute: "bg-muted-foreground" } as const;
  return (
    <section aria-label={t(locale, "fuelSumDataTitle")} className={`${CARD} space-y-3`}>
      <h3 className={TITLE}>{t(locale, "fuelSumDataTitle")}</h3>
      <ul className="space-y-2 text-sm">
        {items.map((i) => (
          <li key={i.key} className="flex items-start gap-2.5">
            <span aria-hidden="true" className={`mt-1.5 size-2 shrink-0 rounded-full ${DOT[i.tone]}`} />
            <span className="min-w-0 break-words tabular-nums">{i.text}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ── Строки вместо блока и заглушка ───────────────────────────────────────────

export function SummaryNote({ children }: { children: ReactNode }) {
  return <p className="rounded-2xl bg-muted p-3 text-sm leading-snug text-muted-foreground">{children}</p>;
}

export function SummarySkeleton({ locale }: { locale: Locale }) {
  return (
    <div aria-busy="true" data-kw-loading="part" aria-label={t(locale, "fuelSumLoading")} className="space-y-3">
      <div className="h-6 w-40 animate-pulse rounded-lg bg-muted" />
      <div className="grid gap-3 md:grid-cols-3">
        {[0, 1, 2].map((i) => <div key={i} className="h-28 animate-pulse rounded-2xl bg-card shadow-sm" />)}
      </div>
      <div className="h-40 animate-pulse rounded-2xl bg-card shadow-sm" />
    </div>
  );
}
