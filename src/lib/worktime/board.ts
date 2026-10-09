// src/lib/worktime/board.ts — чистые правила экрана месяца «Рабочего времени»:
// фильтры (?f=), колонки-дни, текст клетки, вердикт и статус строки.
//
// Без React и без словаря: те же правила читают таблица на ПК, список на
// телефоне и (T10) страница сотрудника. Ключи словаря возвращаются строками —
// переводит компонент.
import { monthBounds, type MonthDay } from "@/lib/fleet-usage/calendar";
import { addDays } from "@/lib/tourenplanung/week";
import type { Finding } from "./checks";
import { formatCents, sortFindings } from "./finding-text";
import { formatMinutes } from "./parse";
import type { DayRecord } from "./types";
import type { EmployeeRowView, RowMoney, WorktimeMonthView } from "./view";

export const WORKTIME_FILTERS = ["all", "no_hours", "findings", "unconfirmed", "tracking_off"] as const;
export type WorktimeFilter = (typeof WORKTIME_FILTERS)[number];

export const FILTER_LABEL_KEY: Record<WorktimeFilter, string> = {
  all: "all",
  no_hours: "wtFilterNoHours",
  findings: "wtFilterFindings",
  unconfirmed: "wtUnconfirmed",
  tracking_off: "wtFilterTrackingOff",
};

/** `?f=` из адреса; мусор и пусто — «все». */
export function resolveFilter(param: string | string[] | null | undefined): WorktimeFilter {
  const v = Array.isArray(param) ? param[0] : param;
  return (WORKTIME_FILTERS as readonly string[]).includes(v ?? "") ? (v as WorktimeFilter) : "all";
}

/** Адрес экрана месяца. Фильтр «все» в адрес не пишется. */
export function monthHref(month: string, filter: WorktimeFilter = "all"): string {
  return filter === "all" ? `/worktime?month=${month}` : `/worktime?month=${month}&f=${filter}`;
}

/** Страница сотрудника за месяц; с датой — сразу к строке дня (`#d-YYYY-MM-DD`). */
export function employeeHref(employeeId: string, month: string, date?: string): string {
  return `/worktime/${employeeId}?month=${month}${date ? `#d-${date}` : ""}`;
}

/**
 * Замечания строки, которые стоит показывать: у «нет записей» их нет (M-PAYDATE и
 * M-MINIJOB без единого дня ничего не говорят — статус «нет записей» уже сказал всё).
 */
export function visibleFindings(row: EmployeeRowView): Finding[] {
  return row.status === "no_records" ? [] : sortFindings(row.findings);
}

/**
 * Замечания строки для клетки вердикта таблицы: M-MILO повторяет сам вердикт
 * («недоплата N €») — в счётчике и в окне замечаний его нет.
 */
export function boardFindings(row: EmployeeRowView): Finding[] {
  return visibleFindings(row).filter((f) => f.code !== "M-MILO");
}

/** Счётчик «● N» у вердикта: сколько замечаний и цвет по самому тяжёлому (E → I). Нет замечаний — null. */
export function findingsBadge(findings: readonly Finding[]): { n: number; tone: Tone } | null {
  if (!findings.length) return null;
  const tone: Tone = findings.some((f) => f.severity === "E")
    ? "bad"
    : findings.some((f) => f.severity === "W")
      ? "warn"
      : "muted";
  return { n: findings.length, tone };
}

/**
 * Строка требует внимания: точка в колонке «Статус» красная или жёлтая (rowDot). Тот же
 * признак у фильтра «С замечаниями» и у списка на телефоне — счётчик совпадает с точками.
 */
export function hasIssues(row: EmployeeRowView): boolean {
  const dot = rowDot(row);
  return dot === "red" || dot === "yellow";
}

export function filterRows(view: WorktimeMonthView, filter: WorktimeFilter): EmployeeRowView[] {
  switch (filter) {
    case "all":
      return view.rows;
    case "no_hours":
      return view.rows.filter((r) => r.status === "no_records");
    case "findings":
      return view.rows.filter(hasIssues);
    case "unconfirmed":
      return view.rows.filter((r) => r.status === "unconfirmed");
    case "tracking_off":
      return view.trackingOff;
  }
}

export function filterCounts(view: WorktimeMonthView): Record<WorktimeFilter, number> {
  return Object.fromEntries(WORKTIME_FILTERS.map((f) => [f, filterRows(view, f).length])) as Record<WorktimeFilter, number>;
}

/** В месяце есть люди, но ни у кого ни одной записи. */
export function monthWithoutRecords(view: WorktimeMonthView): boolean {
  return view.rows.length > 0 && view.rows.every((r) => r.status === "no_records");
}

export type ColumnKind = "work" | "off" | "holiday";

export interface BoardColumn {
  day: string;
  kind: ColumnKind;
  holiday?: MonthDay["holiday"];
}

/**
 * Колонки таблицы — ВСЕ дни месяца: работают и в воскресенье, и ночью на субботу.
 * Календарь фирмы (fleet-usage/calendar) даёт только её рабочие дни; остальные —
 * «off» (выходной, затенён). Праздник земли — «holiday». 24.12 и 31.12 («B» у листа
 * автопарка) здесь — обычные рабочие дни: шаблон их заполняет (решение 6).
 */
export function boardColumns(month: string, calendar: readonly MonthDay[]): BoardColumn[] {
  const byDay = new Map(calendar.map((c) => [c.day, c]));
  const { first, last } = monthBounds(month);
  const out: BoardColumn[] = [];
  for (let d = first; d <= last; d = addDays(d, 1)) {
    const c = byDay.get(d);
    if (!c) out.push({ day: d, kind: "off" });
    else if (c.kind === "F") out.push({ day: d, kind: "holiday", holiday: c.holiday });
    else out.push({ day: d, kind: "work" });
  }
  return out;
}

/**
 * Колонки ДОСКИ (решение владельца 09.10): выходные и праздники земли фирмы на доске
 * не нужны — их убираем. Кроме дня, где у кого-то есть отработанные часы: воскресная
 * смена или работа в праздник считается в Mindestlohn и не должна пропасть с глаз.
 * Пометки «WE» / «F» / «FREI» без часов колонку не держат. Выгрузка (`sheet.ts`) и
 * экран сотрудника по-прежнему идут по всем дням — там и вносят работу в выходной.
 */
export function visibleBoardColumns(
  columns: readonly BoardColumn[],
  rows: readonly Pick<EmployeeRowView, "days">[],
): BoardColumn[] {
  return columns.filter(
    (c) => c.kind === "work" || rows.some((r) => (r.days[c.day]?.minutes ?? 0) > 0),
  );
}

/**
 * Дни на странице сотрудника (09.10): как на доске — без выходных и праздников, но
 * на виду и день с замечанием (иначе замечание висело бы на спрятанной строке).
 * `showAll` — кнопка «Показать выходные и праздники»: внести воскресную смену.
 */
export function employeeDayColumns(
  columns: readonly BoardColumn[],
  row: Pick<EmployeeRowView, "days">,
  findingDays: ReadonlySet<string>,
  showAll: boolean,
): { visible: BoardColumn[]; hiddenOff: number } {
  const visible = showAll
    ? [...columns]
    : columns.filter((c) => c.kind === "work" || (row.days[c.day]?.minutes ?? 0) > 0 || findingDays.has(c.day));
  const off = (list: readonly BoardColumn[]) => list.filter((c) => c.kind !== "work").length;
  return { visible, hiddenOff: off(columns) - off(visible) };
}

export interface CellView {
  /** Что написано в клетке: часы, код или «·» (скрыто маской). */
  text: string;
  /** Код дня рядом с часами (SA, SU, K, F с временем). */
  code: string | null;
  /** День из шаблона, ещё не подтверждён. */
  unconfirmed: boolean;
  edited: boolean;
  masked: boolean;
}

/** Клетка: часы, если есть время; иначе код буквой; `X` (маска провайдера) — «·». */
export function cellView(d: DayRecord | undefined): CellView | null {
  if (!d) return null;
  const masked = d.code === "X";
  const hours = d.minutes !== null && d.minutes > 0 ? formatMinutes(d.minutes) : null;
  const code = masked ? "·" : d.code;
  return {
    text: hours ?? code ?? "",
    code: hours ? code : null,
    unconfirmed: !d.confirmed,
    edited: d.edited,
    masked,
  };
}

export type Tone = "ok" | "bad" | "warn" | "muted";

export interface Say {
  key: string;
  params?: Record<string, string | number>;
  tone: Tone;
}

/**
 * Вердикт строки словами (§ 6.4). Маска — раньше всего: у провайдера «нет часов по
 * договору» было бы неправдой. Провал остаётся провалом и без часов по договору.
 */
export function verdictSay(money: RowMoney, locale: string): Say {
  if (money.reason === "masked") return { key: "wtVerdictMasked", tone: "muted" };
  switch (money.verdict) {
    case "pass":
      return { key: "wtVerdictPass", tone: "ok" };
    case "fail":
      return { key: "wtVerdictFail", params: { amount: formatCents(money.shortfallCents, locale) }, tone: "bad" };
    case "rate_low":
      return { key: "wtVerdictRateLow", tone: "bad" };
    case "rate_ok_hours_unknown":
      return { key: "wtVerdictRateOk", tone: "warn" };
    case "none":
      if (money.reason === "no_rate") return { key: "wtVerdictNoRate", tone: "muted" };
      if (money.reason === "no_contract_hours") return { key: "wtVerdictNoContractHours", tone: "muted" };
      if (money.reason === "absence_hours_missing") return { key: "wtVerdictAbsenceHoursMissing", tone: "muted" };
      return { key: "wtVerdictNoPay", tone: "muted" };
  }
}

/**
 * Вердикта нет только потому, что не внесены ставка, оклад или брутто (wtVerdictNoPay).
 * Брутто необязателен: в клетке доски этот текст не показываем (только плашка замечаний),
 * во всплывающем окне и на странице месяца сотрудника он остаётся.
 */
export function verdictHiddenOnBoard(money: RowMoney): boolean {
  return verdictSay(money, "de").key === "wtVerdictNoPay";
}

export type RowDot = "red" | "yellow" | "green";

/**
 * Точка в колонке «Статус» доски (решение владельца 08.10): одна точка на строку.
 * - красная — минималка не соблюдена (fail / rate_low) или есть нарушение «E»;
 * - жёлтая — есть предупреждение «W», шаблон не подтверждён или вердикта нет по причине,
 *   которую надо исправить (нет ставки / часов по договору / часов отсутствия, не внесены
 *   ставка, оклад или брутто), а также «ставка в порядке, часы неизвестны»;
 * - зелёная — минималка соблюдена и нет ни E, ни W;
 * - null (пустая клетка) — «нет записей».
 * Маска провайдера: деньги скрыты, поэтому точка — только по замечаниям и подтверждению;
 * зелёной из денег не бывает, а без замечаний и с подтверждённым шаблоном — пусто.
 */
export function rowDot(row: EmployeeRowView): RowDot | null {
  if (row.status === "no_records") return null;
  const findings = boardFindings(row);
  const hasE = findings.some((f) => f.severity === "E");
  const hasW = findings.some((f) => f.severity === "W");
  const unconfirmed = row.status === "unconfirmed";
  if (row.money.reason === "masked") {
    if (hasE) return "red";
    return hasW || unconfirmed ? "yellow" : null;
  }
  const { verdict } = row.money;
  if (hasE || verdict === "fail" || verdict === "rate_low") return "red";
  if (hasW || unconfirmed || verdict !== "pass") return "yellow";
  return "green";
}

export const DOT_CLASS: Record<RowDot, string> = {
  red: "bg-danger",
  yellow: "bg-warning",
  green: "bg-success",
};

/** Минимум к оплате строки: за работу + за оплачиваемое отсутствие. null — не посчитать. */
export function minimumCents(money: RowMoney): number | null {
  if (money.reason === "masked" || money.minimumCents === null) return null;
  return money.minimumCents + (money.absenceMinimumCents ?? 0);
}

/**
 * Минимум посчитан не целиком: оплачиваемые дни отсутствия есть, а часов по договору нет
 * (absenceMinutes null) — в сумме только работа, показываем «≥».
 */
export function minimumPartial(row: EmployeeRowView): boolean {
  return row.absenceMinutes === null && minimumCents(row.money) !== null;
}

/**
 * Что показать в строке «изменён после выгрузки» (§ 3.8): «к оплате» было → стало, если
 * оно есть в обоих отпечатках; иначе отработанное. У провайдера (маска) — только
 * отработанное: остальное в его отпечатке не значит ничего. `key` — подпись с единицей
 * («к оплате: …» или «отработано: …»), чтобы было видно, что именно сравнивается.
 */
export function exportDeltaMinutes(
  delta: NonNullable<EmployeeRowView["exportDelta"]>,
  masked: boolean,
): { before: number; after: number; key: "wtExportDeltaPaid" | "wtExportDeltaWorked" } {
  if (!masked && delta.before.paid !== null && delta.after.paid !== null) {
    return { before: delta.before.paid, after: delta.after.paid, key: "wtExportDeltaPaid" };
  }
  return { before: delta.before.worked, after: delta.after.worked, key: "wtExportDeltaWorked" };
}

/** Почему точка такого цвета — коротко, для списка на телефоне. */
export type StatusReason =
  | "no_records"
  | "ok"
  | "masked"
  | "fail"
  | "rate_low"
  | "violation"
  | "unconfirmed"
  | "findings"
  | "no_pay"
  | "no_contract_hours"
  | "absence_hours_missing"
  | "no_rate"
  | "needs_gross";

/** Сколько замечаний строки — без сведений «И» (прогноз M-AVG6 не замечание). */
export function issueCount(row: EmployeeRowView): number {
  return boardFindings(row).filter((f) => f.severity !== "I").length;
}

/**
 * Точка строки и главная причина её цвета (решение 08.10): список на телефоне говорит то же,
 * что точка на ПК. Красная — недоплата, низкая ставка или нарушение «E»; жёлтая — шаблон не
 * подтверждён, предупреждения «W», нет ставки / брутто / часов по договору; зелёная — в порядке.
 */
export function rowStatus(row: EmployeeRowView): { dot: RowDot | null; reason: StatusReason } {
  const dot = rowDot(row);
  if (row.status === "no_records") return { dot, reason: "no_records" };
  const { verdict, reason } = row.money;
  if (dot === "red") {
    if (reason !== "masked" && verdict === "fail") return { dot, reason: "fail" };
    if (reason !== "masked" && verdict === "rate_low") return { dot, reason: "rate_low" };
    return { dot, reason: "violation" };
  }
  if (dot === "yellow") {
    if (row.status === "unconfirmed") return { dot, reason: "unconfirmed" };
    if (issueCount(row) > 0) return { dot, reason: "findings" };
    if (verdict === "rate_ok_hours_unknown") return { dot, reason: "needs_gross" };
    if (reason === "no_rate") return { dot, reason: "no_rate" };
    if (reason === "no_contract_hours") return { dot, reason: "no_contract_hours" };
    if (reason === "absence_hours_missing") return { dot, reason: "absence_hours_missing" };
    return { dot, reason: "no_pay" };
  }
  return { dot, reason: row.money.reason === "masked" ? "masked" : "ok" };
}

const STATUS_KEY: Record<StatusReason, string> = {
  no_records: "wtStatusNoRecords",
  ok: "wtStatusOk",
  masked: "wtVerdictMasked",
  fail: "wtVerdictFail",
  rate_low: "wtVerdictRateLow",
  violation: "wtDotBad",
  unconfirmed: "wtUnconfirmed",
  findings: "wtStatusFindings",
  no_pay: "wtStatusNoPay",
  no_contract_hours: "wtStatusNoContractHours",
  absence_hours_missing: "wtStatusAbsenceHours",
  no_rate: "wtVerdictNoRate",
  needs_gross: "wtStatusNeedsGross",
};

const DOT_TONE: Record<RowDot, Tone> = { red: "bad", yellow: "warn", green: "ok" };

/** Статус строки одной фразой (список на телефоне) — цвет как у точки на ПК (rowDot). */
export function statusSay(row: EmployeeRowView, locale = "de"): Say {
  const { dot, reason } = rowStatus(row);
  const tone: Tone = dot ? DOT_TONE[dot] : "muted";
  const key = STATUS_KEY[reason];
  if (reason === "findings") return { key, params: { n: issueCount(row) }, tone };
  if (reason === "fail") return { key, params: { amount: formatCents(row.money.shortfallCents, locale) }, tone };
  return { key, tone };
}

export const TONE_CLASS: Record<Tone, string> = {
  ok: "text-success",
  bad: "text-danger",
  warn: "text-warning",
  muted: "text-muted-foreground",
};
