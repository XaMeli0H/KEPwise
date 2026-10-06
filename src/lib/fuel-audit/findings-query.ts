// src/lib/fuel-audit/findings-query.ts — находки аудита для экрана: ФРАЗА вместо кода правила
// и выборки под «Аудит» (§ 7, экран 2 спека).
//
// Решения 24 и 35: код правила («A1», «P», «N») живёт в данных и нигде больше. Человек
// читает название правила из словаря и предложение с числами, собранное из `details`
// находки. Поэтому в адресе экрана фильтр тоже несёт КЛЮЧ СЛОВАРЯ, а не код: ссылка на
// «две заправки подряд» не должна выглядеть как `?kind=A1` — иначе код вылезает и в
// ссылке, которой делятся, и в разговоре с поддержкой.
//
// Файл разделён надвое сознательно:
//   • чистая часть (название, фраза, порядок, вкладки, рейтинг) — под тестом, без базы;
//   • серверная — только выборки, `readAll` с `.order()`/`.range()`.
// Экран НИЧЕГО не пишет (решение 26): здесь нет ни одной записи, пересчёт — по кнопке.
import { createClient } from "@/lib/supabase/server";
import { getSessionContext } from "@/lib/auth/session";
import { ActionError } from "@/lib/actions/action-error";
import { companyLabels } from "./company-labels";
import { companyScope } from "./finding-details-server";
import { fuelHeadOf } from "./fuel-org-server";
import { readAll } from "@/lib/supabase/paged";
import { HOLIDAY_LABEL_KEY, type HolidayKey } from "@/lib/scheduling/holidays";
import { parseAuditSettings, type AuditSettings, type RuleWeights } from "./audit-settings";
import { productLabelKey, productUnitKey, resolutionLabelKey } from "./labels";
import { localToUtcIso } from "./normalize";
import { addDays, type Period } from "./period";
import type {
  FuelAuditFinding,
  FuelAuditFindingStatus,
  FuelProduct,
  FuelTransactionResolution,
  VehicleFuelType,
} from "@/types/database";

/** Строка находки в том виде, в каком её показывает экран (без `select("*")`). */
export type FindingRow = Pick<
  FuelAuditFinding,
  | "id" | "rule" | "severity" | "subject_kind" | "transaction_id" | "vehicle_id" | "card_id"
  | "period_from" | "period_to" | "details" | "status" | "note" | "status_by" | "status_at"
  | "first_seen_at" | "last_seen_at" | "resolved_gone"
>;

// ── Название правила ─────────────────────────────────────────────────────────

/**
 * Название правила для человека. Варианты одного правила разведены по `details.reason`:
 * «залито больше бака» и «бак не задан» — разные разговоры с разными людьми (водитель и
 * автопарк), и общее название сделало бы вкладку «Настройка» бессмысленной (решение 34).
 */
const RULE_NAME_KEY: Record<string, string> = {
  A1: "auditRuleTwoInRow",
  A2: "auditRuleOverTank",
  "A2:no_tank": "auditRuleNoTank",
  A3: "auditRuleSmallFill",
  A4: "auditRuleOffDay",
  A5: "auditRuleHoliday",
  A6: "auditRuleOffHours",
  A7: "auditRuleOffRoad",
  A8: "auditRuleDayOverTank",
  A9: "auditRuleUnlinked",
  A10: "auditRuleNoPrice",
  // Группа и прошлый год — разные ответы на «выше чего»: чип фильтра «выше своей
  // группы» не должен приводить машину, которую сравнили с прошлогодней собой.
  A11: "auditRuleOverGroup",
  "A11:lastYear": "auditRuleOverLastYear",
  P: "auditRuleOdometer",
  N: "auditRuleOverNorm",
  K: "auditRuleOverKm",
};

/** Правило из будущей миграции движка, о котором этот экран ещё не знает. */
const FALLBACK_NAME_KEY = "auditRuleOther";

/** Все названия разом — список чипов фильтра и проверка значения из адреса. */
export const RULE_NAME_KEYS: string[] = [
  ...new Set([...Object.values(RULE_NAME_KEY), FALLBACK_NAME_KEY]),
];

type FindingLike = { rule: string; details?: Record<string, string | number> | null };

export function ruleNameKey(f: FindingLike): string {
  const reason = typeof f.details?.reason === "string" ? f.details.reason : null;
  return (reason ? RULE_NAME_KEY[`${f.rule}:${reason}`] : undefined) ?? RULE_NAME_KEY[f.rule] ?? FALLBACK_NAME_KEY;
}

// ── Фраза с числами ──────────────────────────────────────────────────────────

/**
 * Всё, что фразе нужно от локали. Отдельным объектом, а не импортом словаря: функция
 * остаётся чистой и проверяется на границе, а страница подставляет свои `formatNumber`,
 * `formatDate` и `t` — те же, что и на остальных экранах топлива.
 */
export type FindingFormat = {
  num: (value: number, digits?: number) => string;
  /** Календарная дата «2026-09-20» (без пояса: она и так местная). */
  date: (iso: string) => string;
  /** Момент из базы (timestamptz) в поясе организации. */
  dateTime: (iso: string) => string;
  label: (key: string) => string;
};

export type FindingText = {
  key: string;
  values: Record<string, string>;
  /** Вторая строка: подробность расчёта или «и ещё N отрезков». */
  extra?: { key: string; values: Record<string, string> };
};

const PRODUCTS: readonly string[] = ["diesel", "petrol", "electric", "adblue", "other"];

function num(value: unknown, fallback = 0): number {
  // jsonb отдаёт и число, и строку («12.4»), а немецкая форма могла записать запятую.
  const n =
    typeof value === "number" ? value : typeof value === "string" ? Number(value.trim().replace(",", ".")) : Number.NaN;
  return Number.isFinite(n) ? n : fallback;
}

function str(value: unknown): string {
  return typeof value === "string" ? value : typeof value === "number" ? String(value) : "";
}

function productOf(details: Record<string, string | number>): FuelProduct | null {
  const p = str(details.product);
  return PRODUCTS.includes(p) ? (p as FuelProduct) : null;
}

/**
 * Статус машины словами. Карта повторяет `STATUS_KEY` из vehicle-status-sheet намеренно:
 * та лежит в клиентском компоненте и наружу не отдаётся, а тянуть клиентский модуль в
 * чистую функцию ради пяти строк дороже, чем их повторить.
 */
const VEHICLE_STATUS_KEY: Record<string, string> = {
  active: "active",
  at_base: "atBase",
  in_maintenance: "inMaintenance",
  out_of_service: "outOfService",
  reserved: "reserved",
};

/** «diesel, adblue» из `details.products` → «Дизель, AdBlue». */
function productList(raw: string, fmt: FindingFormat): string {
  return raw
    .split(",")
    .map((p) => p.trim())
    .filter((p) => PRODUCTS.includes(p))
    .map((p) => fmt.label(productLabelKey(p as FuelProduct)))
    .join(", ");
}

/** «no_card, no_holder» из `details.reasons` → причины словами. */
function resolutionList(raw: string, fmt: FindingFormat): string {
  return raw
    .split(",")
    .map((r) => r.trim())
    .map((r) => resolutionLabelKey(r as FuelTransactionResolution))
    .filter((key): key is string => Boolean(key))
    .map((key) => fmt.label(key))
    .join(", ");
}

/**
 * Предложение, которое человек читает вместо кода правила: что именно отклонилось,
 * словами и числами из `details` (решение 24, § 7 спека — «расход 12,4 л/100 км при норме
 * 7,0 — на 77 % выше»).
 *
 * Ни одного числа сверх того, что посчитал движок: единственное производное — процент
 * перерасхода, и он выведен из `liters` и `theoretical` той же находки. Придуманное здесь
 * число человек пересчитает на бумаге и перестанет верить всему остальному.
 */
export function findingText(
  f: { rule: string; severity: string; details: Record<string, string | number> },
  fmt: FindingFormat,
): FindingText {
  const d = f.details ?? {};
  const reason = str(d.reason);
  const product = productOf(d);
  const unit = fmt.label(productUnitKey(product ?? "diesel"));
  const per100 = fmt.label(product === "electric" ? "fuelKwhPer100" : "fuelPer100");
  const liters = fmt.num(num(d.liters), 1);
  const date = fmt.date(str(d.date));
  const time = str(d.time);

  switch (f.rule) {
    case "A1":
      return {
        key: "auditTextTwoInRow",
        values: {
          hours: fmt.num(num(d.hoursSince), 1),
          threshold: fmt.num(num(d.thresholdHours)),
          liters,
          unit,
          // `previousAt` — местное время из файла выписки («2026-09-20T17:16»), а не момент:
          // прогнать его через пояс значило бы сдвинуть час прямо в тексте находки.
          prev: `${fmt.date(str(d.previousAt).slice(0, 10))} ${str(d.previousAt).slice(11, 16)}`,
          prevLiters: fmt.num(num(d.previousLiters), 1),
        },
      };
    case "A2":
      return reason === "no_tank"
        ? {
            key: "auditTextNoTank",
            values: { products: productList(str(d.products), fmt), count: String(num(d.transactions)) },
          }
        : {
            key: "auditTextOverTank",
            values: {
              liters,
              unit,
              capacity: fmt.num(num(d.capacity), 1),
              limit: fmt.num(num(d.limit), 1),
              date,
            },
          };
    case "A3":
      return {
        key: "auditTextSmallFill",
        values: { liters, unit, threshold: fmt.num(num(d.threshold), 1), date },
      };
    case "A4":
      return { key: "auditTextOffDay", values: { date, time, liters, unit } };
    case "A5": {
      const key = HOLIDAY_LABEL_KEY[str(d.holiday) as HolidayKey];
      return {
        key: "auditTextHoliday",
        values: { date, time, liters, unit, holiday: key ? fmt.label(key) : str(d.holiday) },
      };
    }
    case "A6":
      return {
        key: "auditTextOffHours",
        values: { date, time, from: str(d.from), to: str(d.to), liters, unit },
      };
    case "A7":
      return reason === "handover"
        ? {
            key: "auditTextOffRoadHandover",
            values: { date, time, liters, unit, act: fmt.dateTime(str(d.actSubmittedAt)) },
          }
        : {
            key: "auditTextOffRoadStatus",
            values: {
              date,
              time,
              liters,
              unit,
              status: fmt.label(VEHICLE_STATUS_KEY[str(d.status)] ?? "status"),
            },
          };
    case "A8":
      return {
        key: "auditTextDayOverTank",
        values: {
          date,
          card: str(d.card),
          liters,
          unit,
          capacity: fmt.num(num(d.capacity), 1),
          count: String(num(d.count)),
        },
      };
    case "A9":
      return {
        key: "auditTextUnlinked",
        values: {
          card: str(d.card),
          count: String(num(d.count)),
          liters,
          unit,
          reasons: resolutionList(str(d.reasons), fmt),
        },
      };
    case "A10":
      return { key: "auditTextNoPrice", values: { date, liters, unit } };
    case "P": {
      // Границы интервала — моменты точек одометра (timestamptz), а не календарные даты.
      const values = {
        from: fmt.dateTime(str(d.from)),
        to: fmt.dateTime(str(d.to)),
        km: fmt.num(num(d.km)),
        days: fmt.num(num(d.days)),
      };
      const more = num(d.intervals) - 1;
      // «И ещё N таких отрезков»: находка одна на половину счёта (решение 27), но молчать
      // о числе значило бы показать один случай там, где их десяток.
      const extra = more > 0 ? { key: "auditTextMoreIntervals", values: { n: String(more) } } : undefined;
      return reason === "not_growing"
        ? { key: "auditTextOdoNotGrowing", values, extra }
        : {
            key: "auditTextOdoCorridor",
            values: {
              ...values,
              consumption: fmt.num(num(d.consumption), 1),
              per100,
              min: fmt.num(num(d.min), 1),
              max: fmt.num(num(d.max), 1),
            },
            extra,
          };
    }
    case "N": {
      const theoretical = num(d.theoretical);
      const actual = num(d.liters);
      const norm = num(d.norm);
      const consumption = num(d.consumption);
      // Расход посчитан по части периода или по пропорции — «≈» обязательно: без него
      // число выглядит точнее, чем оно есть (details.estimated из движка).
      const prefix = num(d.estimated) === 1 ? "≈ " : "";
      const over =
        theoretical > 0 ? (actual / theoretical - 1) * 100 : norm > 0 ? (consumption / norm - 1) * 100 : null;
      const detail = {
        key: "auditTextOverNormDetail",
        values: {
          liters: fmt.num(actual, 1),
          unit,
          km: fmt.num(num(d.km)),
          tolerance: fmt.num(num(d.tolerancePercent)),
          limit: fmt.num(num(d.limit), 1),
        },
      };
      const base = { consumption: `${prefix}${fmt.num(consumption, 1)}`, per100, norm: fmt.num(norm, 1) };
      return over === null
        ? { key: "auditTextOverNormPlain", values: base, extra: detail }
        : { key: "auditTextOverNorm", values: { ...base, percent: fmt.num(Math.round(over)) }, extra: detail };
    }
    case "A11": {
      // Тот же знак «примерно», что у N: расход, посчитанный по части периода,
      // не должен выглядеть точнее, чем он есть.
      const consumption = `${num(d.estimated) === 1 ? "≈ " : ""}${fmt.num(num(d.consumption), 1)}`;
      if (reason === "lastYear") {
        const lastYear = num(d.lastYear);
        const over = lastYear > 0 ? Math.round((num(d.consumption) / lastYear - 1) * 100) : 0;
        return {
          key: "auditTextOverLastYear",
          values: { consumption, per100, lastYear: fmt.num(lastYear, 1), percent: fmt.num(over) },
          // Вторая строка объясняет, ПОЧЕМУ сравнили с прошлым годом, а не с
          // группой: иначе «выше прошлого года» выглядит выбором, а не нехваткой
          // похожих машин (решение 53).
          extra: {
            key: "auditTextOverLastYearWhy",
            values: { min: String(num(d.minSize)), limit: fmt.num(num(d.limit), 1), per100 },
          },
        };
      }
      return {
        key: "auditTextOverGroup",
        values: {
          consumption,
          per100,
          bound: fmt.num(num(d.bound), 1),
          median: fmt.num(num(d.median), 1),
          count: String(num(d.count)),
        },
      };
    }
    case "K": {
      const days = String(num(d.days));
      const drivers = String(num(d.drivers));
      const skipped = num(d.skipped);
      return {
        key: "auditTextOverKm",
        values: {
          km: fmt.num(num(d.km)),
          expected: fmt.num(num(d.expectedKm)),
          percent: fmt.num(num(d.percent)),
        },
        // Про пропущенные дни говорим только когда они есть: «0 дней без нормы» —
        // шум, а не объяснение. Ожидание считалось по МЕНЬШЕМУ числу дней, и
        // человек имеет право это видеть.
        extra:
          skipped > 0
            ? { key: "auditTextOverKmSkipped", values: { days, drivers, skipped: String(skipped) } }
            : { key: "auditTextOverKmDays", values: { days, drivers } },
      };
    }
    default:
      return { key: "auditTextOther", values: {} };
  }
}

// ── Вкладки, фильтр, порядок ─────────────────────────────────────────────────

export type AuditTab = "open" | "checked" | "explained" | "gone" | "setup";
export const AUDIT_TABS: AuditTab[] = ["open", "checked", "explained", "setup", "gone"];

export function parseTab(raw: string | null | undefined): AuditTab {
  return AUDIT_TABS.includes(raw as AuditTab) ? (raw as AuditTab) : "open";
}

/**
 * Настроечная находка — та, что говорит «данных не хватает», а не «человек сделал не то»:
 * бак не задан, цены нет. Движок помечает их важностью `info`, и по ней их и отделяем
 * (решение 34): в общем списке они хоронят настоящие отклонения числом.
 */
export function isSetupFinding(f: { severity: string }): boolean {
  return f.severity === "info";
}

export function matchesTab(
  f: { status: FuelAuditFindingStatus; severity: string; resolved_gone: boolean },
  tab: AuditTab,
): boolean {
  // Ушедшая находка живёт только на своей вкладке, даже разобранная: «правило больше не
  // срабатывает» — это другой разговор, чем «разбери это».
  if (f.resolved_gone) return tab === "gone";
  if (isSetupFinding(f)) return tab === "setup";
  return f.status === tab;
}

/**
 * Куда ведёт «Водитель — по журналу передач» на карточке находки: карточка этой карты,
 * где лежит журнал передач (`fuel_card_handovers`) и ссылка на исправление одним кликом.
 * Решение владельца: править держателя можно только там — второго источника правды о том,
 * кто был за рулём, заводить не будем (никакой ручной подмены водителя на самой заправке).
 *
 * Только у находок с картой (правила по транзакции и по карте за день/период — A1…A10):
 * находки за машину и период (P, N, K, A11) карты не несут, и ссылка там была бы обманом —
 * нечего чинить в журнале передач.
 */
export function cardHandoverHref(f: { card_id: string | null }): string | null {
  return f.card_id ? `/cards/registry/${f.card_id}` : null;
}

/** Значение фильтра из адреса — ключ названия правила, а не код (решение 35). */
export function parseKind(raw: string | null | undefined): string | null {
  return typeof raw === "string" && RULE_NAME_KEYS.includes(raw) ? raw : null;
}

const SEVERITY_ORDER: Record<string, number> = { hard: 0, soft: 1, info: 2 };

/** Дата находки: у периодных — конец периода, у остальных — когда её увидели. */
function findingDate(f: FindingRow): string {
  return f.period_to ?? f.period_from ?? f.last_seen_at;
}

/**
 * Порядок списка: важность (hard → soft → info), внутри — свежие сверху. Третий ключ —
 * `id`: два прогона на одних данных обязаны дать один и тот же список, иначе строки
 * прыгают между обновлениями страницы.
 */
export function sortFindings(rows: readonly FindingRow[]): FindingRow[] {
  return [...rows].sort(
    (a, b) =>
      (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9) ||
      findingDate(b).localeCompare(findingDate(a)) ||
      a.id.localeCompare(b.id),
  );
}

export type AuditKpi = { fresh: number; hard: number; reviewed: number; setup: number; gone: number };

/**
 * KPI первого экрана: сколько разбирать (новых), сколько из них жёстких и сколько уже
 * разобрано. Настроечные находки в «новых» не считаются — иначе счётчик показывал бы
 * работу, которой у человека нет (решение 34).
 */
export function auditKpi(rows: readonly FindingRow[]): AuditKpi {
  const kpi: AuditKpi = { fresh: 0, hard: 0, reviewed: 0, setup: 0, gone: 0 };
  for (const f of rows) {
    if (f.resolved_gone) {
      kpi.gone += 1;
      continue;
    }
    if (isSetupFinding(f)) {
      kpi.setup += 1;
      continue;
    }
    if (f.status === "open") {
      kpi.fresh += 1;
      if (f.severity === "hard") kpi.hard += 1;
    } else {
      kpi.reviewed += 1;
    }
  }
  return kpi;
}

// ── Рейтинг за период (§ 5.6) ────────────────────────────────────────────────

export type RatingEntry = { id: string; score: number; hard: number };
export type Rating = { vehicles: RatingEntry[]; cards: RatingEntry[] };

/** Топ-5: список длиннее на телефоне не читают, а рейтинг нужен, чтобы выбрать, с кого начать. */
export const RATING_TOP = 5;

/** Ключ «объект + правило» для бонуса повторяемости. */
export function repeatKey(kind: "veh" | "card", id: string, rule: string): string {
  return `${kind}:${id}|${rule}`;
}

/**
 * Рейтинг объектов за период: сумма весов находок со статусом «открыто» и «проверено»
 * (объяснённые не считаются — причина известна) плюс по единице за правило, которое
 * сработало по тому же объекту и в предыдущем периоде. Повтор — это и есть разница между
 * случайностью и привычкой.
 */
export function buildRating(
  rows: readonly FindingRow[],
  weights: RuleWeights,
  repeats: ReadonlySet<string>,
): Rating {
  const acc = { veh: new Map<string, RatingEntry>(), card: new Map<string, RatingEntry>() };
  const weightOf = (severity: string) =>
    severity === "hard" ? weights.hard : severity === "soft" ? weights.soft : weights.info;

  for (const f of rows) {
    if (f.resolved_gone) continue;
    if (f.status === "explained") continue;
    for (const [kind, id] of [["veh", f.vehicle_id] as const, ["card", f.card_id] as const]) {
      if (!id) continue;
      const map = acc[kind];
      const entry = map.get(id) ?? { id, score: 0, hard: 0 };
      entry.score += weightOf(f.severity) + (repeats.has(repeatKey(kind, id, f.rule)) ? 1 : 0);
      if (f.severity === "hard") entry.hard += 1;
      map.set(id, entry);
    }
  }

  const top = (map: Map<string, RatingEntry>) =>
    [...map.values()]
      .filter((e) => e.score > 0)
      .sort((a, b) => b.score - a.score || b.hard - a.hard || a.id.localeCompare(b.id))
      .slice(0, RATING_TOP);
  return { vehicles: top(acc.veh), cards: top(acc.card) };
}

// ── Адрес экрана ─────────────────────────────────────────────────────────────

/**
 * Адрес аудита с периодом, вкладкой и фильтром. Период живёт в адресе так же, как на
 * «Заправках»: вкладка не должна молча увозить человека на текущую половину месяца.
 */
export function auditHref(period: Period, tab: AuditTab = "open", kind: string | null = null): string {
  const params = new URLSearchParams({ preset: period.preset, anchor: period.from });
  if (period.preset === "custom") {
    params.set("from", period.from);
    params.set("to", period.to);
  }
  if (tab !== "open") params.set("tab", tab);
  if (kind) params.set("kind", kind);
  return `/fuel/audit?${params}`;
}

// ── Серверные выборки ────────────────────────────────────────────────────────
//
// С 230 находки и настройки аудита ОДНИ НА ФИРМУ и лежат под головной организацией.
// Каждая выборка принимает id любой локации и сама приводит его к голове (`fuelHeadOf`):
// экран зовёт их с id текущей локации, и сигнатуры менять незачем. Чтение — сессией
// человека: RLS топлива (`fuel_read_company_ids`) пускает в голову того, у кого право
// «Топливо» хотя бы в одной локации компании.

const FINDING_COLUMNS =
  "id, rule, severity, subject_kind, transaction_id, vehicle_id, card_id, period_from, period_to, " +
  "details, status, note, status_by, status_at, first_seen_at, last_seen_at, resolved_gone";

function failed(what: string, error: { message: string } | null): void {
  if (error) throw new Error(`fuel-audit findings ${what}: ${error.message}`);
}

/**
 * Находки, ПЕРЕСЕКАЮЩИЕСЯ с периодом экрана. Именно пересечение, а не вложение: правило
 * «за день по карте» привязано к одному дню, периодные — к половине счёта (решение 27), и
 * пресет «месяц» обязан показать и те и другие.
 */
export async function getFindings(orgId: string, period: Period): Promise<FindingRow[]> {
  const [supabase, head] = await Promise.all([createClient(), fuelHeadOf(orgId)]);
  const { data, error } = await readAll<FindingRow>((from, to) =>
    supabase
      .from("fuel_audit_findings")
      .select(FINDING_COLUMNS)
      .eq("organization_id", head)
      .lte("period_from", period.to)
      .gte("period_to", period.from)
      .order("id")
      .range(from, to)
      .overrideTypes<FindingRow[], { merge: false }>(),
  );
  failed("list", error);
  return data;
}

/**
 * Пары «объект + правило» предыдущего периода — бонус повторяемости рейтинга. Колонок
 * три: рейтингу не нужно ничего, кроме факта «уже было».
 */
export async function getRepeatKeys(orgId: string, previous: Period): Promise<Set<string>> {
  const [supabase, head] = await Promise.all([createClient(), fuelHeadOf(orgId)]);
  const { data, error } = await readAll<Pick<FindingRow, "rule" | "vehicle_id" | "card_id">>((from, to) =>
    supabase
      .from("fuel_audit_findings")
      .select("rule, vehicle_id, card_id")
      .eq("organization_id", head)
      .eq("resolved_gone", false)
      .lte("period_from", previous.to)
      .gte("period_to", previous.from)
      .order("id")
      .range(from, to),
  );
  failed("previous", error);
  const keys = new Set<string>();
  for (const row of data) {
    if (row.vehicle_id) keys.add(repeatKey("veh", row.vehicle_id, row.rule));
    if (row.card_id) keys.add(repeatKey("card", row.card_id, row.rule));
  }
  return keys;
}

export type VehicleLabel = { fleet_number: string; plate_number: string };
/**
 * Подпись карты — её НОМЕР, и только он: метка «KURIER 2» убрана из продукта решением
 * владельца 21.09 (номер она дублировала, смысла не несла и мешала читать строку).
 * Номер оставлен потому, что именно он напечатан в счёте провайдера — по нему человек
 * сводит экран с бумагой.
 */
export type CardLabel = { card_number: string };
export type SubjectLabels = { vehicles: Map<string, VehicleLabel>; cards: Map<string, CardLabel> };

/**
 * Подписи объектов находок одним запросом на список, а не запросом на карточку: находок
 * за половину месяца бывают сотни, и «машина» в каждой строке стоила бы сотни обращений.
 */
export async function getSubjectLabels(
  orgId: string,
  vehicleIds: readonly string[],
  cardIds: readonly string[],
): Promise<SubjectLabels> {
  const supabase = await createClient();
  const vehicles = [...new Set(vehicleIds)];
  const cards = [...new Set(cardIds)];
  const [vehicleRows, cardRows] = await Promise.all([
    vehicles.length
      ? supabase.from("vehicles").select("id, fleet_number, plate_number").eq("organization_id", orgId).in("id", vehicles)
      : Promise.resolve({ data: [] as (VehicleLabel & { id: string })[], error: null }),
    cards.length
      ? supabase.from("fuel_cards").select("id, card_number").eq("organization_id", orgId).in("id", cards)
      : Promise.resolve({ data: [] as (CardLabel & { id: string })[], error: null }),
  ]);
  failed("vehicles", vehicleRows.error);
  failed("cards", cardRows.error);
  const out: SubjectLabels = {
    vehicles: new Map((vehicleRows.data ?? []).map((v) => [v.id, { fleet_number: v.fleet_number, plate_number: v.plate_number }])),
    cards: new Map((cardRows.data ?? []).map((c) => [c.id, { card_number: c.card_number }])),
  };
  // Машина и карта из ДРУГОЙ локации компании: находки с 230 общие на фирму, а машина и
  // карта стоят в депо — RLS их отсюда не отдаёт, и находка стояла бы без подписи.
  // Дочитываем функцией компании (`fuel_company_labels`, право «Топливо» на компанию)
  // только то, чего не хватило.
  const rest = await companyLabels(supabase, orgId, {
    vehicles: vehicles.filter((id) => !out.vehicles.has(id)),
    cards: cards.filter((id) => !out.cards.has(id)),
  });
  for (const [id, v] of rest.vehicles) out.vehicles.set(id, { fleet_number: v.fleet_number, plate_number: v.plate_number });
  for (const [id, c] of rest.cards) out.cards.set(id, { card_number: c.card_number });
  return out;
}

/**
 * Пороги организации и был ли хоть один сохранённый набор. Строки может не быть вовсе
 * (решение 20) — тогда действуют умолчания кода, и экран обязан сказать об этом прямо,
 * а не выдавать умолчания за настроенное.
 */
export async function getAuditSettings(orgId: string): Promise<{ settings: AuditSettings; saved: boolean }> {
  // Пороги одни на фирму (решение владельца 3): строка головы, из какой локации ни смотри.
  const [supabase, head] = await Promise.all([createClient(), fuelHeadOf(orgId)]);
  const { data, error } = await supabase.from("fuel_audit_settings").select("*").eq("organization_id", head).maybeSingle();
  failed("settings", error);
  return { settings: parseAuditSettings(data), saved: Boolean(data) };
}

export type ConsumptionGaps = {
  /** Живых машин в парке — знаменатель всех трёх чисел ниже. */
  vehicles: number;
  noSecondPoint: number;
  noNorm: number;
  noTank: number;
};

/**
 * Окно чтения точек одометра — период плюс запас, как у пересчёта находок
 * (`WINDOW_MARGIN_DAYS` в findings-server.ts): обход месячный, и соседняя точка с любой
 * стороны в такое окно попадает всегда. Читать всю историю нельзя — телематика пишет
 * десятки точек в месяц на машину.
 */
const GAP_WINDOW_DAYS = 62;

type GapVehicle = {
  id: string;
  fuel_type: VehicleFuelType;
  tank_liters: number | string | null;
  battery_kwh: number | string | null;
  avg_fuel_consumption: number | string | null;
  avg_kwh_consumption: number | string | null;
};

/**
 * «Почему расхода ещё нет» (решение 37): числа, которые объясняют молчание правил. Первый
 * месяц без этих чисел читается как «отклонений нет», хотя считать ещё нечем — и человек
 * узнаёт правду через полгода.
 *
 * Считаем только по ЖИВЫМ машинам: архивная без нормы — это не работа, а история.
 * AdBlue сюда не входит намеренно: блок отвечает за расход основного топлива, а не за
 * полноту карточки машины.
 *
 * ПО ВСЕЙ КОМПАНИИ (230): аудит один на фирму и считает машины всех локаций, поэтому и
 * «почему молчит» обязано считать их же — иначе готовность периода сверяла бы заправки
 * фирмы с парком одного депо. Машины и одометр депо RLS человеку другой локации не отдаёт,
 * поэтому чтение — служебным клиентом `companyScope`: гард «Топливо» первой строкой,
 * каждый запрос ограничен локациями компании ТЕКУЩЕЙ сессии. Чужой `orgId` — отказ.
 */
export async function getConsumptionGaps(orgId: string, tz: string, period: Period): Promise<ConsumptionGaps> {
  const scope = await companyScope(await getSessionContext());
  if (!scope.orgIds.includes(orgId)) throw new ActionError("Forbidden");
  const fromAt = localToUtcIso(`${addDays(period.from, -GAP_WINDOW_DAYS)}T00:00`, tz);
  const toAt = localToUtcIso(`${addDays(period.to, 1)}T00:00`, tz);

  const [vehicles, points] = await Promise.all([
    readAll<GapVehicle>((from, to) =>
      scope.db
        .from("vehicles")
        .select("id, fuel_type, tank_liters, battery_kwh, avg_fuel_consumption, avg_kwh_consumption")
        .in("organization_id", scope.orgIds)
        .eq("is_archived", false)
        .order("id")
        .range(from, to),
    ),
    readAll<{ vehicle_id: string }>((from, to) =>
      scope.db
        .from("vehicle_odometer_entries")
        .select("vehicle_id")
        .in("organization_id", scope.orgIds)
        .is("voided_at", null)
        .gte("recorded_at", fromAt)
        .lt("recorded_at", toAt)
        .order("vehicle_id")
        .order("recorded_at")
        .order("id")
        .range(from, to),
    ),
  ]);
  failed("gap vehicles", vehicles.error);
  failed("gap odometer", points.error);

  const counts = new Map<string, number>();
  for (const p of points.data) counts.set(p.vehicle_id, (counts.get(p.vehicle_id) ?? 0) + 1);

  const rows = vehicles.data;
  const gaps: ConsumptionGaps = { vehicles: rows.length, noSecondPoint: 0, noNorm: 0, noTank: 0 };
  for (const v of rows) {
    // Одна точка расхода не даёт: интервал считается между двумя (consumption.ts).
    if ((counts.get(v.id) ?? 0) < 2) gaps.noSecondPoint += 1;
    const electric = v.fuel_type === "electric";
    if ((electric ? v.avg_kwh_consumption : v.avg_fuel_consumption) == null) gaps.noNorm += 1;
    if ((electric ? v.battery_kwh : v.tank_liters) == null) gaps.noTank += 1;
  }
  return gaps;
}
