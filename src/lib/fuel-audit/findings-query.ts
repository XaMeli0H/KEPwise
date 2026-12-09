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
//   • чистая часть (название, фраза, порядок, группы экрана месяца) — под тестом, без базы;
//   • серверная — только выборки, `readAll` с `.order()`/`.range()`.
// Экран НИЧЕГО не пишет (решение 26): здесь нет ни одной записи.
import { createClient } from "@/lib/supabase/server";
import { getSessionContext } from "@/lib/auth/session";
import { ActionError } from "@/lib/actions/action-error";
import { companyLabels } from "./company-labels";
import { companyScope } from "./finding-details-server";
import { fuelHeadOf } from "./fuel-org-server";
import { readAll } from "@/lib/supabase/paged";
import { HOLIDAY_LABEL_KEY, type HolidayKey } from "@/lib/scheduling/holidays";
import { parseAuditSettings, type AuditSettings } from "./audit-settings";
import { productLabelKey, productUnitKey, resolutionLabelKey } from "./labels";
import { sourceLabelKey } from "./odometer-journal";
import { localToUtcIso } from "./normalize";
import { isLateSoft, normalizeStatus } from "./month";
import { addDays, type Period } from "./period";
import { a9KindOfFinding } from "./a9-kind";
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
  // Повод «рядом акт» — не «машина стояла»: машина в работе, вопрос к передаче (№628).
  "A7:handover": "auditRuleNearHandover",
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
  // Три вида одной находки о пробеге (month-km.ts, `KmKind`): «перепробег» — вопрос к
  // водителю, «план неполный» — к закреплению и плану, «проверь показания» — к одометру.
  // Под общим названием все три читались бы как обвинение.
  "K:plan_gaps": "auditRuleKmPlanGaps",
  "K:readings": "auditRuleKmReadings",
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
  /** Дни плана по норме без тура (286): «из них по норме без тура: N × 200 км». */
  flex?: { key: string; values: Record<string, string> };
};

export type TextPart = {
  key: string;
  values: Record<string, string>;
  /** Часть — ссылка. Рисовать через `DashLink`: вход в другую локацию он ставит обычной `<a>`. */
  link?: { href: string };
};

/** Куда ведёт «норму меняют…» у этой находки (см. `flexNormLink`): адрес и название чужой локации. */
export type FlexWhere = { href: string | null; place: string | null };

/**
 * Части второй строки карточки по порядку: подробность расчёта, дни по норме, «где меняют
 * норму». Последнее — только тому, кто норму поменяет (`canEditFlexNorm`: право «изменять» в
 * планировании или кадрах), и только когда дни по норме есть: подсказка без повода — шум.
 * Норма принадлежит локации машины: `flexWhere` даёт ссылку на её «Туры» и, если машина не в
 * текущей локации, название этой локации в тексте. Выгрузка зовёт с `canEditFlexNorm: false`.
 */
export function secondLine(text: FindingText, opts: { canEditFlexNorm: boolean; flexWhere?: FlexWhere }): TextPart[] {
  const parts: TextPart[] = [];
  if (text.extra) parts.push(text.extra);
  if (text.flex) {
    parts.push(text.flex);
    if (opts.canEditFlexNorm) {
      const where = opts.flexWhere;
      const part: TextPart = where?.place
        ? { key: "auditKmFlexWhereAt", values: { name: where.place } }
        : { key: "auditKmFlexWhere", values: {} };
      if (where?.href) part.link = { href: where.href };
      parts.push(part);
    }
  }
  return parts;
}

/** Только конечное положительное число: `details` — внешний JSON, нулю и мусору строки не даём. */
function positive(value: unknown): number | null {
  const n = num(value, Number.NaN);
  return Number.isFinite(n) && n > 0 ? n : null;
}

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
    case "A9": {
      const kind = a9KindOfFinding(d);
      if (kind === "journal") {
        return {
          key: d.since ? "auditTextUnlinkedJournal" : "auditTextUnlinkedJournalNoDate",
          values: { card: str(d.card), count: String(num(d.count)), liters, unit, since: d.since ? fmt.date(str(d.since)) : "" },
        };
      }
      if (kind === "flex") {
        return { key: "auditTextUnlinkedFlex", values: { card: str(d.card), count: String(num(d.count)), liters, unit } };
      }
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
    }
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
      if (reason === "barely_growing") return { key: "auditTextOdoBarelyGrowing", values, extra };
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
      // Месячная находка (с 12.10) несёт дни двух показаний, между которыми считали:
      // число проверяется по журналу пробега. У прежних половинных их нет.
      const fromDay = str(d.fromDay);
      const toDay = str(d.toDay);
      if (fromDay && toDay) {
        const km = fmt.num(num(d.km));
        const expected = fmt.num(num(d.expectedKm));
        const readings = { from: fmt.date(fromDay), to: fmt.date(toDay), fromKm: fmt.num(num(d.fromKm)), toKm: fmt.num(num(d.toKm)), days, drivers };
        // С 11.11 находка несёт источники показаний и рабочие дни отрезка: по строке видно,
        // от чего считали («передача: 227 000 км» — подпись источника та же, что в журнале
        // пробега) и на сколько дней есть план. У
        // находок, записанных раньше, этих полей нет — им остаётся прежняя строка.
        const fromSource = str(d.fromSource);
        const toSource = str(d.toSource);
        const workdays = num(d.workdays, Number.NaN);
        const explained = Boolean(fromSource && toSource) && Number.isFinite(workdays);
        const extra = explained
          ? {
              key: "auditTextKmSpanSources",
              values: { ...readings, fromSource: fmt.label(sourceLabelKey(fromSource)), toSource: fmt.label(sourceLabelKey(toSource)), workdays: String(workdays) },
            }
          : { key: "auditTextOverKmSpan", values: readings };
        // Дни плана, посчитанные по норме курьера без тура (286): движок пишет их только
        // когда они были, у прежних находок полей нет — строка тогда не появляется.
        const flexDays = positive(d.flexDays);
        const flexNorm = positive(d.flexNorm);
        const flex = flexDays !== null && flexNorm !== null
          ? { key: "auditTextKmFlexDays", values: { days: fmt.num(flexDays), norm: fmt.num(flexNorm) } }
          : undefined;
        const reason = str(d.reason);
        if (reason === "plan_gaps" && explained) {
          return {
            key: "auditTextKmPlanGaps",
            values: { km, expected, days, workdays: String(workdays), missing: String(Math.max(0, workdays - num(d.days))) },
            extra,
            ...(flex && { flex }),
          };
        }
        if (reason === "readings") return { key: "auditTextKmReadings", values: { km, expected }, extra, ...(flex && { flex }) };
        return { key: "auditTextOverKm", values: { km, expected, percent: fmt.num(num(d.percent)) }, extra, ...(flex && { flex }) };
      }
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

// ── Фильтр, порядок, группы месяца ─────────────────────────────────────────────────

/**
 * Настроечная находка — та, что говорит «данных не хватает», а не «человек сделал не то»:
 * бак не задан, цены нет. Движок помечает их важностью `info`, и по ней их и отделяем
 * (решение 34): в общем списке они хоронят настоящие отклонения числом.
 */
export function isSetupFinding(f: { severity: string }): boolean {
  return f.severity === "info";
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

/** Литры находки (`details.liters`); у находки без литров — null. */
function findingLiters(f: FindingRow): number | null {
  const raw = f.details?.liters;
  if (raw === undefined || raw === null || raw === "") return null;
  const n = num(raw, Number.NaN);
  return Number.isFinite(n) ? n : null;
}

/**
 * Порядок находок на экране месяца (спек 2026-10-11, § 4.3): сначала жёсткие, внутри — по
 * литрам по убыванию, находки без литров — после; затем мягкие тем же порядком. Суммы в
 * `details` нет, литры — её честная замена. Последний ключ — `id`: список не должен прыгать
 * между обновлениями страницы.
 */
export function sortForMonth(rows: readonly FindingRow[]): FindingRow[] {
  return [...rows].sort((a, b) => {
    const bySeverity = (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9);
    if (bySeverity !== 0) return bySeverity;
    const la = findingLiters(a);
    const lb = findingLiters(b);
    if (la !== lb) {
      if (la === null) return 1;
      if (lb === null) return -1;
      return lb - la;
    }
    return a.id.localeCompare(b.id);
  });
}

/**
 * Находка без решения. Любое другое значение — решение, в том числе старые `checked` и
 * `explained`: они читаются как «в порядке» (`normalizeStatus` в month.ts).
 */
function isOpenStatus(status: FuelAuditFindingStatus): boolean {
  return normalizeStatus(status) === "open";
}

export type MonthFindingGroups = {
  /** Шаг 2: открытые «заправки без привязки» — единицы счётчика. */
  binding: FindingRow[];
  /** Шаг 2: по группе вынесено решение. */
  bindingDecided: FindingRow[];
  /** Шаг 4: без решения — единицы счётчика. */
  open: FindingRow[];
  /** Шаг 4: с решением. */
  decided: FindingRow[];
  /** Мягкие, которые система открыла после закрытия месяца: в счётчик не идут. */
  late: FindingRow[];
  /** Шаг 2, отдельным блоком: спокойная A9 без решения — до начала журнала карты и FLEX
   *  (№601, №602, №642). Не нарушение и не единица шага, но заправки те же — привязывают там же. */
  bindingCalm: FindingRow[];
  /** «Не хватает данных»: пробелы настройки (цены, баки), в счётчик не идут. */
  setup: FindingRow[];
  /** Правило больше не срабатывает: нужны только ради строки отмены «Машина указана». */
  gone: FindingRow[];
};

/**
 * Находки месяца по группам экрана (спек § 3.5, § 4.3). «Мягкая после закрытия» — та же
 * функция `isLateSoft`, что считает «осталось N»: экран и счётчик обязаны делить одинаково,
 * иначе «осталось 0» стояло бы над списком открытых. `lastCloseAt` — `lateSoftCutoff(marks)`:
 * момент закрытия, пока месяц закрыт сейчас; в открытом снова месяце — null.
 */
export function splitForMonth(rows: readonly FindingRow[], lastCloseAt: string | null): MonthFindingGroups {
  const g: MonthFindingGroups = { binding: [], bindingDecided: [], bindingCalm: [], open: [], decided: [], late: [], setup: [], gone: [] };
  for (const f of rows) {
    if (f.resolved_gone) {
      g.gone.push(f);
    } else if (f.rule === "A9" && !isSetupFinding(f)) {
      (isOpenStatus(f.status) ? g.binding : g.bindingDecided).push(f);
    } else if (f.rule === "A9") {
      // «До начала журнала» и FLEX — спокойная строка (№601, №602): не единица шага, а
      // отдельный блок шага «Привязка» (№642) — всё про привязку в одном месте; решённая —
      // к решённым привязки, там и её отмена.
      (isOpenStatus(f.status) ? g.bindingCalm : g.bindingDecided).push(f);
    } else if (!isOpenStatus(f.status)) {
      // Решение по настроечной находке — тоже решение: его показываем с подписью.
      g.decided.push(f);
    } else if (isSetupFinding(f)) {
      g.setup.push(f);
    } else if (isLateSoft(f, lastCloseAt)) {
      g.late.push(f);
    } else {
      g.open.push(f);
    }
  }
  return g;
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
  return getFindingsWith(supabase, head, period);
}

/**
 * То же чтение готовым клиентом и уже по ГОЛОВЕ компании — для засева демо, где сессии нет
 * (служебный клиент, `month-summary-seed-server.ts`). Гарда здесь нет: экран зовёт `getFindings`.
 */
export async function getFindingsWith(
  supabase: Awaited<ReturnType<typeof createClient>>,
  head: string,
  period: Period,
): Promise<FindingRow[]> {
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

export type VehicleLabel = { plate_number: string };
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
      ? supabase.from("vehicles").select("id, plate_number").eq("organization_id", orgId).in("id", vehicles)
      : Promise.resolve({ data: [] as (VehicleLabel & { id: string })[], error: null }),
    cards.length
      ? supabase.from("fuel_cards").select("id, card_number").eq("organization_id", orgId).in("id", cards)
      : Promise.resolve({ data: [] as (CardLabel & { id: string })[], error: null }),
  ]);
  failed("vehicles", vehicleRows.error);
  failed("cards", cardRows.error);
  const out: SubjectLabels = {
    vehicles: new Map((vehicleRows.data ?? []).map((v) => [v.id, { plate_number: v.plate_number }])),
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
  for (const [id, v] of rest.vehicles) out.vehicles.set(id, { plate_number: v.plate_number });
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
