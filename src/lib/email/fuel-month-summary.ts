// Письмо руководству фирмы об итоге закрытого месяца аудита топлива (спек 2026-11-11).
// Чистая сборка темы и html без I/O: адресатов, отправку и повтор решает действие закрытия.
// Язык письма — язык получателя; числа, деньги и даты — через хелперы i18n в поясе фирмы.
//
// Правила точности те же, что на экране: оценка перерасхода всегда с «≈» и отдельной строкой,
// с точной суммой нарушений не складывается; нет оценки — прочерк. Нарушений нет — одна фраза
// словами, без нулей и без блока людей. Комментарии аудитора в письмо не идут (они на экране).
// Подписи рядом с числами — формой с двоеточием («Нарушений: 4»), чтобы читались при 1, 2 и 5.
import { formatDate, formatDateTime, formatNumber } from "@/lib/i18n/datetime";
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import type { PersonLine, SummaryScreenModel } from "@/lib/fuel-audit/month-summary-screen";
import { reopenReasonText } from "@/lib/fuel-audit/month-text";
import type { FuelAuditMonthEvent } from "@/types/database";

export type FuelMonthMailInput = {
  locale: Locale;
  timezone: string;
  companyName: string;
  /** Месяц словами в именительном: «Октябрь 2026» — только как отдельная подпись. */
  monthLabel: string;
  model: Pick<SummaryScreenModel, "summary" | "note" | "signedBy" | "signedAt" | "collected">;
  /** Не больше PEOPLE_SHOWN (`model.people.shown`), имена уже подставлены. */
  people: PersonLine[];
  /** `model.people.hidden.length`: «ещё N — в KEPwise». */
  moreCount: number;
  /** siteUrl + "/fuel/audit/<month>". */
  url: string;
  /**
   * Повторное закрытие: что было в замороженном итоге до открытия. `reopen` — событие «открыт
   * снова» после того итога (причину словами даёт `reopenReasonText` на языке получателя); нет
   * его в журнале — null, и строки о причине нет.
   */
  replaces: null | { spentNet: number; violations: number; reopen: ReopenCause | null; signedAt: string };
};

/** Поля события «открыт снова», из которых причина называется словами. */
export type ReopenCause = Pick<FuelAuditMonthEvent, "kind" | "reason" | "reason_code" | "details" | "created_at">;

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

const FONT = "font-family:-apple-system,'Segoe UI',Roboto,Arial,sans-serif";
const MUTED = "color:#667085";
const WARN = "color:#b45309";
const BOX = "margin:0 0 12px;padding:12px;background:#f4f5f7;border-radius:10px";
const DASH = "—";

export function fuelMonthSummaryEmail(input: FuelMonthMailInput): { subject: string; html: string } {
  const { locale: L, model, replaces } = input;
  const { summary } = model;
  const m = summary.money;
  const over = m.overNorm;
  const eur = (n: number) => `${formatNumber(n, L, 2)} €`;
  const num = (n: number, d = 0) => formatNumber(n, L, d);
  const hasViolations = summary.counts.violations > 0;
  const hasOver = over.liters > 0 || over.vehicles > 0;

  const subjectBase = tFormat(L, "fuelSumMailSubject", { month: input.monthLabel, company: input.companyName });
  const subject = replaces
    ? `${t(L, "fuelSumMailUpdatedPrefix")}: ${input.monthLabel} — ${input.companyName}`
    : subjectBase;

  const p = (style: string, text: string) => `<p style="margin:0 0 4px;${style}">${text}</p>`;
  const label = (text: string) => p(`font-size:13px;font-weight:600;${MUTED}`, esc(text));
  const big = (text: string, style = "") => p(`font-size:24px;line-height:1.2;font-weight:700;${style}`, esc(text));
  const small = (text: string, style = MUTED) => p(`font-size:13px;line-height:1.4;${style}`, esc(text));
  const row = (name: string, inner: string) => `<div data-row="${name}" style="${BOX}">${inner}</div>`;

  const parts: string[] = [];

  // Заголовок: слово «итог», месяц и фирма — каждое отдельной строкой.
  parts.push(
    `<h1 style="margin:0 0 2px;font-size:20px;line-height:1.3">${esc(t(L, replaces ? "fuelSumMailUpdatedPrefix" : "fuelSumTitle"))}</h1>`,
    p(`font-size:15px;font-weight:600;`, esc(input.monthLabel)),
    p(`font-size:13px;margin-bottom:14px;${MUTED}`, esc(input.companyName)),
  );

  // Повторное закрытие: что заменяет.
  if (replaces) {
    const was = (lbl: string, a: string, b: string) =>
      small(tFormat(L, "fuelSumMailReplacesWas", { label: lbl, was: a, now: b }), "");
    parts.push(
      `<div data-row="replaces" style="${BOX};background:#fff7e6">`,
      p("font-size:14px;font-weight:600;", esc(tFormat(L, "fuelSumMailReplaces", { date: formatDate(replaces.signedAt, input.timezone, L) }))),
      replaces.reopen ? small(tFormat(L, "fuelSumMailReason", { reason: reopenReasonText(L, replaces.reopen).trim() }), "") : "",
      was(t(L, "fuelSumSpent"), eur(replaces.spentNet), eur(m.spentNet)),
      was(t(L, "fuelSumRowCount"), num(replaces.violations), num(summary.counts.violations)),
      `</div>`,
    );
  }

  // Примечание аудитора: экранируем, затем переводы строк в <br>.
  if (model.note.trim()) {
    parts.push(
      `<div data-row="note" style="${BOX}">`,
      label(t(L, "fuelSumNoteLabel")),
      `<p style="margin:0;font-size:14px;line-height:1.5;word-break:break-word">${esc(model.note.trim()).replace(/\r?\n/g, "<br>")}</p>`,
      `</div>`,
    );
  }

  // Деньги.
  parts.push(row("spent", [
    label(t(L, "fuelSumSpent")),
    big(eur(m.spentNet)),
    m.unpricedFills > 0 ? small(tFormat(L, "fuelSumUnpriced", { n: num(m.unpricedFills) }), WARN) : "",
  ].join("")));

  if (hasViolations) {
    parts.push(row("viol", [
      label(t(L, "fuelSumViol")),
      big(eur(m.violationNet), WARN),
      small(`${t(L, "fuelSumRowCount")}: ${num(summary.counts.violations)} · ${t(L, "fuelSumRowPeople")}: ${num(summary.counts.peopleWithViolations)}`, ""),
      m.violationUnpricedFills > 0 ? small(tFormat(L, "fuelSumViolUnpriced", { n: num(m.violationUnpricedFills) }), WARN) : "",
    ].join("")));
  } else {
    parts.push(`<p data-row="noviol" style="margin:0 0 12px;font-size:15px;line-height:1.5">${esc(t(L, "fuelSumMailNoViolations"))}</p>`);
  }

  // Оценка перерасхода — отдельная строка, всегда с «≈»; нет оценки — прочерк.
  if (hasViolations || hasOver) {
    parts.push(row("over", [
      label(t(L, "fuelSumOver")),
      big(over.estimateEur !== null ? `≈ ${eur(over.estimateEur)}` : DASH, WARN),
      small(hasOver ? tFormat(L, "fuelSumOverLine", { liters: num(over.liters, 1), vehicles: num(over.vehicles) }) : t(L, "fuelSumOverNone")),
      hasOver && over.estimateEur === null ? small(t(L, "fuelSumOverNoPrice"), WARN) : "",
      // Как на экране: часть находок без цены в оценку не вошла.
      over.estimateEur !== null && over.unpricedFindings > 0 ? small(tFormat(L, "fuelSumOverUnpriced", { n: num(over.unpricedFindings) }), WARN) : "",
    ].join("")));
  }

  // Расход парка: одна подпись («Медиана расхода парка»), без повтора «Расход парка: …».
  const fleet = summary.fleet;
  const unit = t(L, fleet.product === "electric" ? "fuelKwhPer100" : "fuelPer100");
  parts.push(row("fleet", [
    label(t(L, "fuelSumRowMedian")),
    big(fleet.median === null ? DASH : `${fleet.estimated ? "≈ " : ""}${num(fleet.median, 1)} ${unit}`),
  ].join("")));

  // С кем говорить.
  if (hasViolations && input.people.length > 0) {
    parts.push(
      `<h2 style="margin:16px 0 8px;font-size:16px">${esc(t(L, "fuelSumMailTalkTo"))}</h2>`,
      ...input.people.map((l) => personBlock(l, L, eur, num)),
    );
    if (input.moreCount > 0) {
      parts.push(p(`font-size:14px;margin:4px 0 12px;${MUTED}`, esc(tFormat(L, "fuelSumMailMore", { n: num(input.moreCount) }))));
    }
  }

  // Кнопка: ссылка внутри ячейки с фоном (держится и в Outlook), крупная зона нажатия.
  parts.push(
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:16px 0"><tr>`,
    `<td bgcolor="#1d4ed8" style="border-radius:10px"><a href="${esc(input.url)}" style="display:block;padding:14px 22px;${FONT};font-size:16px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:10px">${esc(t(L, "fuelSumMailOpen"))}</a></td>`,
    `</tr></table>`,
  );

  // Подпись закрытия и оговорка о моменте.
  const who = model.signedBy ?? t(L, "fuelFormerEmployee");
  const when = formatDateTime(model.signedAt, input.timezone, L);
  parts.push(
    small(tFormat(L, model.collected ? "fuelSumCollectedBy" : "fuelSumClosedBy", { who, date: when })),
    small(t(L, "fuelSumMailValid")),
  );

  const html = `<div style="${FONT};font-size:14px;line-height:1.5;color:#111827;max-width:560px;margin:0 auto;padding:16px">${parts.join("\n")}</div>`;
  return { subject, html };
}

/** Блок человека: имя (или карты и госномера вместо стёртого), метки, цифры. Как на экране. */
function personBlock(line: PersonLine, L: Locale, eur: (n: number) => string, num: (n: number, d?: number) => string): string {
  const cars = line.plates.join(" · ");
  const cards = line.cards.join(" · ");
  let title: string;
  let sub: string;
  if (line.kind === "person" && line.title) {
    title = line.title;
    sub = [cards, cars].filter(Boolean).join(" · ");
  } else if (line.kind === "person") {
    title = [cards, cars].filter(Boolean).join(" · ") || t(L, "fuelBlockUnassigned");
    sub = "";
  } else if (line.kind === "card") {
    title = `${t(L, "fcNumber")}: ${cards}`;
    sub = cars;
  } else if (line.kind === "vehicle") {
    title = cars || t(L, "fuelBlockUnassigned");
    sub = cards;
  } else {
    title = t(L, "fuelBlockUnassigned");
    sub = "";
  }
  if (line.vehicleGone) sub = [sub, t(L, "fuelSumVehicleGone")].filter(Boolean).join(" · ");
  const tags = [
    line.former ? t(L, "fuelSumFormer") : "",
    line.streak >= 2 ? tFormat(L, "fuelSumStreak", { n: num(line.streak) }) : "",
  ].filter(Boolean);
  return `<div data-row="person" style="${BOX}">`
    + `<p style="margin:0 0 4px;font-size:15px;font-weight:600;word-break:break-word">${esc(title)}</p>`
    + (tags.length ? `<p style="margin:0 0 4px;font-size:13px;font-weight:600;${WARN}">${esc(tags.join(" · "))}</p>` : "")
    + (sub ? `<p style="margin:0 0 4px;font-size:13px;${MUTED};word-break:break-word">${esc(sub)}</p>` : "")
    + `<p style="margin:0;font-size:14px">${esc(tFormat(L, "fuelSumPersonLine", { n: num(line.violations), liters: num(line.liters, 1), eur: eur(line.netEur) }))}</p>`
    + `</div>`;
}
