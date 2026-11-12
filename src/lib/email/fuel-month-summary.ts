// Письмо руководству фирмы об итоге закрытого месяца аудита топлива (спек 2026-11-11).
// Чистая сборка темы и html без I/O: адресатов, отправку и повтор решает действие закрытия.
// Язык письма — язык получателя; числа, деньги и даты — через хелперы i18n в поясе фирмы.
//
// Правила точности те же, что на экране: оценка перерасхода всегда с «≈» и отдельной строкой,
// с точной суммой нарушений не складывается; нет оценки — прочерк. Нарушений нет — одна фраза
// словами, без нулей и без блока людей. Комментарии аудитора в письмо не идут (они на экране и в
// полном отчёте PDF — о нём строка внизу, когда он действительно приложен).
// Подписи рядом с числами — формой с двоеточием («Нарушений: 4»), чтобы читались при 1, 2 и 5.
//
// Вид — вариант А, утверждённый владельцем 12.11: светлая шапка, три цифры в одной строке, люди списком.
// Письмо — не веб-страница: таблицы и инлайн-стили, без картинок; единственный <style> — медиа-запрос для телефона.
// Три плитки — настоящая строка таблицы (по ячейке на плитку, зазоры — отступы ячеек): почтовые клиенты
// переписывают calc(), отрицательные поля и пробелы между inline-block (12.11: в ukr.net и Gmail третья плитка
// падала вниз), а таблицу не трогают. На телефоне (max-width 480) ячейки становятся блоками и встают друг под
// друга; клиент без <style> оставляет три узкие колонки — суммы в них переносятся, а не вылезают.
// Жирное — и через font-weight, и тегом <b>: Gmail подставляет свой Roboto без жирного начертания.
import { formatDate, formatDateTime, formatNumber } from "@/lib/i18n/datetime";
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import { fleetNoDataText, hasNoFills, personTitle, tileTones, type PersonLine, type SummaryScreenModel } from "@/lib/fuel-audit/month-summary-screen";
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
  /**
   * PDF приложен И в нём есть полный отчёт (блоки «Замечания и решения» и «Журнал месяца»):
   * тогда внизу одна строка о нём. Без PDF или с PDF без этих блоков строки нет.
   */
  fullReport?: boolean;
};

/** Поля события «открыт снова», из которых причина называется словами. */
export type ReopenCause = Pick<FuelAuditMonthEvent, "kind" | "reason" | "reason_code" | "details" | "created_at">;

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

// Без Roboto: Gmail подгружает свой Roboto без жирного начертания, и жирный пропадал во всём письме.
const FONT = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif";
const INK = "color:#111827";
const MUTED = "color:#667085";
const WARN = "color:#b45309";
const WARM = "color:#92400e";
const ACCENT = "#2563eb";
const DASH = "—";
/** Колонок в ряду плиток: при одной-двух плитках ширина плитки та же, остальное — пустые ячейки. */
const TILE_COLS = 3;
/** Ширина экрана, до которой плитки встают друг под друга (нужен клиент с поддержкой <style>). */
const PHONE_MAX = 480;
const PHONE_CSS = `<style>@media (max-width:${PHONE_MAX}px){.kw-tile{display:block!important;width:100%!important;padding:0 0 6px 0!important}.kw-fill{display:none!important}}</style>`;

export function fuelMonthSummaryEmail(input: FuelMonthMailInput): { subject: string; html: string } {
  const { locale: L, model, replaces } = input;
  const { summary } = model;
  const m = summary.money;
  const over = m.overNorm;
  const eur = (n: number) => `${formatNumber(n, L, 2)} €`;
  const num = (n: number, d = 0) => formatNumber(n, L, d);
  const hasViolations = summary.counts.violations > 0;
  const noFills = hasNoFills(summary);
  const hasOver = over.liters > 0 || over.vehicles > 0;

  const subjectBase = tFormat(L, "fuelSumMailSubject", { month: input.monthLabel, company: input.companyName });
  const subject = replaces
    ? `${t(L, "fuelSumMailUpdatedPrefix")}: ${input.monthLabel} — ${input.companyName}`
    : subjectBase;

  // Строки текста: цвет задан в каждой, чтобы тёмная тема клиента не дала тёмное на тёмном.
  const p = (style: string, text: string) => `<p style="margin:0;${INK};${style}">${text}</p>`;
  const label = (text: string, style = MUTED) => p(`font-size:12px;line-height:1.4;${style}`, esc(text));
  // Сумма без nowrap: в узкой ячейке (клиент без <style>, телефон 320) она переносится, а не лезёт на соседнюю плитку.
  const big = (text: string, style = INK) => p(`font-size:18px;line-height:1.3;font-weight:700;overflow-wrap:anywhere;word-break:break-word;${style}`, `<b>${esc(text)}</b>`);
  const small = (text: string, style = MUTED) => p(`font-size:11px;line-height:1.4;padding-top:2px;${style}`, esc(text));
  /** Полоса карточки на всю ширину: отступы по бокам задаёт сама полоса. */
  const band = (padding: string, inner: string, name = "") =>
    `<tr><td${name ? ` data-row="${name}"` : ""} style="padding:${padding};${FONT};${INK}">${inner}</td></tr>`;

  const rows: string[] = [];

  // Шапка: название продукта и раздел; ниже значок, слово «итог», месяц и фирма.
  rows.push(
    `<tr><td data-row="brand" style="padding:20px 22px 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>`
    + `<td style="${FONT};font-size:15px;font-weight:700;color:${ACCENT}"><b>KEPwise</b></td>`
    + `<td align="right" style="${FONT};font-size:12px;${MUTED}">${esc(t(L, "fileNameFuelAudit"))}</td>`
    + `</tr></table></td></tr>`,
    `<tr><td data-row="header" style="padding:16px 22px 0"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>`
    + `<td width="48" height="48" align="center" valign="middle" bgcolor="#eff6ff" style="width:48px;height:48px;background:#eff6ff;border-radius:12px;font-size:24px;line-height:48px">⛽</td>`
    + `<td style="padding-left:12px;${FONT}">`
    + label(t(L, replaces ? "fuelSumMailUpdatedPrefix" : "fuelSumTitle"))
    + p("font-size:22px;line-height:1.2;font-weight:700", `<b>${esc(input.monthLabel)}</b>`)
    + p(`font-size:13px;line-height:1.4;word-break:break-word;${MUTED}`, esc(input.companyName))
    + `</td></tr></table></td></tr>`,
  );

  // Повторное закрытие: что заменяет.
  if (replaces) {
    const was = (lbl: string, a: string, b: string) =>
      p(`font-size:12px;line-height:1.4;padding-top:2px;${WARM}`, esc(tFormat(L, "fuelSumMailReplacesWas", { label: lbl, was: a, now: b })));
    rows.push(band("14px 22px 0",
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="#fff7e6" style="background:#fff7e6;border-radius:12px;padding:12px">`
      + `<div data-row="replaces">`
      + p(`font-size:14px;line-height:1.4;font-weight:600;${WARM}`, `<b>${esc(tFormat(L, "fuelSumMailReplaces", { date: formatDate(replaces.signedAt, input.timezone, L) }))}</b>`)
      + (replaces.reopen ? p(`font-size:12px;line-height:1.4;padding-top:2px;${WARM};word-break:break-word`, esc(tFormat(L, "fuelSumMailReason", { reason: reopenReasonText(L, replaces.reopen).trim() }))) : "")
      + was(t(L, "fuelSumSpent"), eur(replaces.spentNet), eur(m.spentNet))
      + was(t(L, "fuelSumRowCount"), num(replaces.violations), num(summary.counts.violations))
      + `</div></td></tr></table>`));
  }

  // Примечание аудитора: полоса акцентного цвета слева; экранируем, затем переводы строк в <br>.
  if (model.note.trim()) {
    rows.push(band("14px 22px 0",
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>`
      + `<td width="3" bgcolor="${ACCENT}" style="width:3px;background:${ACCENT};font-size:1px;line-height:1px">&nbsp;</td>`
      + `<td style="padding:2px 0 2px 12px;${FONT}"><div data-row="note">`
      + label(t(L, "fuelSumNoteLabel"))
      + p("font-size:14px;line-height:1.45;word-break:break-word", esc(model.note.trim()).replace(/\r?\n/g, "<br>"))
      + `</div></td></tr></table>`));
  }

  // Деньги. Месяц без заправок — одна строка: «0,00 €» и «нарушений нет» читались бы как «проверено, чисто».
  if (noFills) {
    rows.push(band("16px 22px 0", p("font-size:15px;line-height:1.5", esc(t(L, "fuelSumNoFills"))), "nofills"));
  } else {
    // Плитки: «Потрачено», при нарушениях — «Ушло на нарушения», оценка перерасхода отдельной плиткой, всегда с «≈».
    const tiles: { name: string; bg: string; inner: string }[] = [];
    tiles.push({ name: "spent", bg: "#f4f5f7", inner: [
      label(t(L, "fuelSumSpent")),
      big(eur(m.spentNet)),
      m.unpricedFills > 0 ? small(tFormat(L, "fuelSumUnpriced", { n: num(m.unpricedFills) }), WARN) : "",
    ].join("") });

    // Три плитки всегда, как на экране и в PDF. Тон двух последних — из общего `tileTones`: спокойная плитка выглядит
    // как «Потрачено» (нейтральный фон, подпись и сумма обычными цветами), строка состояния зелёная.
    // Зелёный — токен экрана (#047857): на фоне плитки #f4f5f7 контраст 5,03:1, на белом 5,48:1 (норма 4,5:1).
    const tone = tileTones(summary);
    const viol = tone.violations === "warm";
    const overWarm = tone.overspend === "warm";
    const OK = "color:#047857";
    tiles.push({ name: "viol", bg: viol ? "#fff7e6" : "#f4f5f7", inner: [
      label(t(L, "fuelSumViol"), viol ? WARM : MUTED),
      big(eur(m.violationNet), viol ? WARN : INK),
      small(viol
        ? `${t(L, "fuelSumRowCount")}: ${num(summary.counts.violations)} · ${t(L, "fuelSumRowPeople")}: ${num(summary.counts.peopleWithViolations)}`
        : t(L, "fuelSumNoViol"), viol ? WARM : OK),
      m.violationUnpricedFills > 0 ? small(tFormat(L, "fuelSumViolUnpriced", { n: num(m.violationUnpricedFills) }), WARN) : "",
    ].join("") });

    // Оценка перерасхода — отдельная плитка, всегда с «≈»; нет оценки — прочерк.
    tiles.push({ name: "over", bg: overWarm ? "#fff7e6" : "#f4f5f7", inner: [
      label(t(L, "fuelSumOver"), overWarm ? WARM : MUTED),
      big(over.estimateEur !== null ? `≈ ${eur(over.estimateEur)}` : DASH, overWarm ? WARN : INK),
      small(hasOver ? tFormat(L, "fuelSumOverLine", { liters: num(over.liters, 1), vehicles: num(over.vehicles) }) : t(L, "fuelSumOverNone"), overWarm ? WARM : OK),
      hasOver && over.estimateEur === null ? small(t(L, "fuelSumOverNoPrice"), WARN) : "",
      // Как на экране: часть находок без цены в оценку не вошла.
      over.estimateEur !== null && over.unpricedFindings > 0 ? small(tFormat(L, "fuelSumOverUnpriced", { n: num(over.unpricedFindings) }), WARN) : "",
    ].join("") });
    rows.push(band("13px 22px 0", tilesRow(tiles), "figures"));
  }

  // Расход парка: одна тонкая строка; медианы нет — вместо одинокого прочерка строка, почему.
  const fleet = summary.fleet;
  const unit = t(L, fleet.product === "electric" ? "fuelKwhPer100" : "fuelPer100");
  const noData = fleetNoDataText(summary, (key, vars) => (vars ? tFormat(L, key, vars) : t(L, key)), num);
  rows.push(band("12px 22px 0",
    `<div data-row="fleet" style="font-size:13px;line-height:1.4;${MUTED}">${esc(t(L, "fuelSumRowMedian"))}: `
    + (noData !== null ? esc(noData) : `<b style="${INK}">${esc(`${fleet.estimated ? "≈ " : ""}${num(fleet.median as number, 1)} ${unit}`)}</b>`)
    + `</div>`));

  // Чем кончился аудит: те же строки и ключи, что в PDF. Разбивка по видам замечаний письму не нужна — она в PDF и на экране.
  rows.push(band("18px 22px 0", outcomeBlock(summary.outcome, L, num)));

  // С кем говорить: список с тонкими разделителями.
  if (!noFills && hasViolations && input.people.length > 0) {
    rows.push(
      band("18px 22px 6px", p("font-size:15px;line-height:1.3;font-weight:700", `<b>${esc(t(L, "fuelSumMailTalkTo"))}</b>`)),
      band("0 22px",
        `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid #e5e7eb">`
        + input.people.map((l) => personBlock(l, L, eur, num)).join("")
        + `</table>`
        + (input.moreCount > 0 ? p(`font-size:12px;line-height:1.4;padding-top:8px;${MUTED}`, esc(tFormat(L, "fuelSumMailMore", { n: num(input.moreCount) }))) : "")),
    );
  }

  // Кнопка: ссылка внутри ячейки с фоном (держится и в Outlook), на всю ширину, крупная зона нажатия.
  rows.push(band("18px 22px 0",
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>`
    + `<td align="center" bgcolor="${ACCENT}" style="background:${ACCENT};border-radius:12px"><a href="${esc(input.url)}" style="display:block;padding:14px 22px;${FONT};font-size:16px;font-weight:600;color:#ffffff;text-decoration:none"><b>${esc(t(L, "fuelSumMailOpen"))}</b></a></td>`
    + `</tr></table>`));

  // Подпись закрытия и оговорка о моменте.
  const who = model.signedBy ?? t(L, "fuelFormerEmployee");
  const when = formatDateTime(model.signedAt, input.timezone, L);
  rows.push(band("14px 22px 20px",
    p("font-size:12px;line-height:1.45;" + MUTED, esc(tFormat(L, model.collected ? "fuelSumCollectedBy" : "fuelSumClosedBy", { who, date: when })))
    + p("font-size:12px;line-height:1.45;padding-top:4px;" + MUTED, esc(t(L, "fuelSumMailValid")))
    + (input.fullReport ? `<div data-row="fullreport">${p("font-size:12px;line-height:1.45;padding-top:4px;" + MUTED, esc(t(L, "fuelSumMailFullReport")))}</div>` : ""),
    "footer"));

  // Внешний фон и белая карточка до 560 px. Для Outlook ширина карточки задана «призрачной» таблицей.
  const html = PHONE_CSS
    + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f3f4f6" style="background:#f3f4f6"><tr><td align="center" style="padding:12px">`
    + `<!--[if mso]><table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->`
    + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="max-width:560px;background:#ffffff;border-radius:14px;${FONT};font-size:14px;line-height:1.5;${INK}">`
    + rows.join("\n")
    + `</table>`
    + `<!--[if mso]></td></tr></table><![endif]-->`
    + `</td></tr></table>`;
  return { subject, html };
}

/**
 * Плитки в один ряд — строка таблицы: по ячейке на плитку, ширина в процентах поровну, зазор 6 px — отступы ячеек
 * (крайние ячейки без внешнего отступа, чтобы плитки стояли вровень с остальным текстом карточки). Колонок всегда
 * три: при одной-двух плитках остальное — пустые ячейки, плитка не растягивается и стоит слева. На телефоне
 * `PHONE_CSS` делает ячейки блоками (`.kw-tile`), пустые прячет (`.kw-fill`). Outlook на Windows рисует таблицу
 * как есть, скругления у плиток нет.
 */
function tilesRow(tiles: { name: string; bg: string; inner: string }[]): string {
  const padding = ["0 4px 0 0", "0 2px", "0 0 0 4px"];
  const cells = Array.from({ length: TILE_COLS }, (_, i) => {
    const tile = tiles[i];
    const base = `width="33%" valign="top" style="width:33%;padding:${padding[i]}`;
    if (!tile) return `<td class="kw-fill" ${base};font-size:1px;line-height:1px">&nbsp;</td>`;
    return `<td class="kw-tile" ${base}"><div data-row="${tile.name}">`
      + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${tile.bg}" style="background:${tile.bg};border-radius:12px"><tr><td valign="top" style="padding:10px;${FONT};${INK}">${tile.inner}</td></tr></table>`
      + `</div></td>`;
  });
  return `<table role="presentation" data-row="tiles" width="100%" cellpadding="0" cellspacing="0" border="0" style="table-layout:fixed"><tr>${cells.join("")}</tr></table>`;
}

/** «Чем кончился аудит»: всего, три решения; нет находок с решением — одна строка. Без вложенных div: плоская таблица. */
function outcomeBlock(o: SummaryScreenModel["summary"]["outcome"], L: Locale, num: (n: number) => string): string {
  const total = o.ok + o.wrongVehicle + o.violation;
  const title = `<p style="margin:0;${INK};font-size:15px;line-height:1.3;font-weight:700;padding-bottom:6px"><b>${esc(t(L, "fuelSumOutcomeTitle"))}</b></p>`;
  const pair = (text: string, n: number, bold = false) =>
    `<tr><td style="padding:6px 0;border-top:1px solid #e5e7eb;${FONT};font-size:13px;line-height:1.4;${INK}${bold ? ";font-weight:600" : ""}">${bold ? "<b>" : ""}${esc(text)}${bold ? "</b>" : ""}</td>`
    + `<td align="right" style="padding:6px 0 6px 12px;border-top:1px solid #e5e7eb;${FONT};font-size:13px;line-height:1.4;${INK};font-weight:700"><b>${esc(num(n))}</b></td></tr>`;
  const body = total === 0
    ? `<p style="margin:0;${INK};font-size:13px;line-height:1.4;${MUTED}">${esc(t(L, "fuelSumOutcomeNone"))}</p>`
    : `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">`
      + pair(t(L, "fuelSumOutcomeTotal"), total, true)
      + pair(t(L, "fuelVerdictOk"), o.ok)
      + pair(t(L, "fuelVerdictWrongVehicle"), o.wrongVehicle)
      + pair(t(L, "fuelVerdictViolation"), o.violation)
      + `</table>`;
  return `<div data-row="outcome">${title}${body}</div>`;
}

/** Строка человека: имя (или карты и госномера вместо стёрого), значок серии, метки, цифры. Как на экране. */
function personBlock(line: PersonLine, L: Locale, eur: (n: number) => string, num: (n: number, d?: number) => string): string {
  const { title, sub } = personTitle(line, (key, vars) => (vars ? tFormat(L, key, vars) : t(L, key)));
  const streak = line.streak >= 2
    ? ` <span data-row="streak" style="display:inline-block;padding:2px 8px;border-radius:999px;background:#fee2e2;color:#b91c1c;font-size:11px;line-height:1.4;font-weight:600;white-space:nowrap">${esc(tFormat(L, "fuelSumStreak", { n: num(line.streak) }))}</span>`
    : "";
  const former = line.former ? `<span style="font-size:12px;${MUTED}"> · ${esc(t(L, "fuelSumFormer"))}</span>` : "";
  return `<tr><td style="padding:10px 0;border-bottom:1px solid #e5e7eb;${FONT};${INK}"><div data-row="person">`
    + `<p style="margin:0;${INK};font-size:15px;line-height:1.4;font-weight:600;word-break:break-word"><b>${esc(title)}</b>${streak}${former}</p>`
    + (sub ? `<p style="margin:0;font-size:12px;line-height:1.4;padding-top:2px;${MUTED};word-break:break-word">${esc(sub)}</p>` : "")
    + `<p style="margin:0;${INK};font-size:13px;line-height:1.4;padding-top:2px">${esc(tFormat(L, "fuelSumPersonLine", { n: num(line.violations), liters: num(line.liters, 1), eur: "\u0000" })).replace("\u0000", () => `<b>${esc(eur(line.netEur))}</b>`)}</p>`
    + `</div></td></tr>`;
}
