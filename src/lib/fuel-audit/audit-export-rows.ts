// src/lib/fuel-audit/audit-export-rows.ts — листы выгрузки «Аудит за период». Чистые, без БД.
//
// Кода правила («A1», «P», «N») в файле НЕТ нигде (решения 24 и 35): в колонке стоит
// название правила из словаря на языке документа, а рядом — то же предложение с числами,
// которое человек читает на экране. Собирает его `findingText`, а не эта выгрузка: файл и
// экран не имеют права разойтись в формулировке, иначе разговор с бухгалтером и разбор на
// экране окажутся про разные вещи.
//
// Имя водителя приходит сюда УЖЕ обезличенным (решение 47): находки и рейтинг — это
// оценка поведения, а файл уходит наружу и не отзывается.
import { normalizeStatus } from "./month";
import { findingText, ruleNameKey, secondLine, type FindingFormat, type FindingRow } from "./findings-query";

export type FindingExportRow = {
  finding: FindingRow;
  vehicle: { plate_number: string } | null;
  card: { card_number: string; label: string } | null;
  /** Имя или «Водитель N» — решает вызывающий по галочке. */
  driver: string;
  /** Месяц находки («2026-09»); у находки без месяца (настройка бака) — null. */
  month?: string | null;
  /** Кто и когда закрыл месяц — только у месяца, который закрыт сейчас (спек § 6). */
  monthClosedBy?: string | null;
  monthClosedAt?: string | null;
};

/** Месяц глазами выгрузки — часть `MonthView` (month-server.ts). */
export type ExportMonthView = { month: string; status: string; closedBy: string | null; closedAt: string | null };

/**
 * Месяц → кто и когда закрыл; только месяцы, закрытые СЕЙЧАС (открытые снова — без записи).
 *
 * `withNames = false` — читатель с одним правом «Отчёты» (сервисный ключ выгрузки): месяц и
 * дата закрытия остаются, ИМЯ закрывшего — пусто. Имя сотрудника фирмы открывает право
 * «Топливо»; «Отчёты» дают только находки машин и карт своих локаций, а закрыть месяц мог
 * человек другой локации.
 */
export function closedMonthColumns(
  views: readonly ExportMonthView[],
  withNames: boolean,
): Map<string, { by: string | null; at: string | null }> {
  const out = new Map<string, { by: string | null; at: string | null }>();
  for (const v of views) {
    if (v.status === "closed") out.set(v.month, { by: withNames ? v.closedBy : null, at: v.closedAt });
  }
  return out;
}

export type FindingExportLabels = {
  t: (key: string) => string;
  tf: (key: string, values: Record<string, string>) => string;
  /** Числа и даты в языке ДОКУМЕНТА: их же подставляет `findingText`. */
  fmt: FindingFormat;
};

type Sheet = { headers: string[]; rows: (string | number | null)[][] };

const SEVERITY_KEY: Record<string, string> = {
  hard: "auditSeverityHard",
  soft: "auditSeveritySoft",
  info: "auditSeverityInfo",
};

/** Решения месяца (спек § 3.6). Старые `checked` и `explained` приходят сюда уже как `ok`. */
const STATUS_KEY: Record<string, string> = {
  open: "auditTabOpen",
  ok: "auditVerdictOk",
  wrong_vehicle: "auditVerdictWrongVehicle",
  violation: "auditVerdictViolation",
};

/** «Больше не срабатывает» сильнее статуса разбора — как и на экране. */
function statusKey(f: FindingRow): string {
  return f.resolved_gone ? "auditGoneBadge" : (STATUS_KEY[normalizeStatus(f.status)] ?? "auditTabOpen");
}

function severityKey(severity: string): string {
  return SEVERITY_KEY[severity] ?? "auditSeverityInfo";
}

export function findingSheet(rows: readonly FindingExportRow[], l: FindingExportLabels): Sheet {
  return {
    headers: [
      l.t("rptPeriod"), l.t("fuelExportColSeverity"), l.t("fuelExportColRule"), l.t("fuelExportColFinding"),
      l.t("fuelExportColDetail"), l.t("vehicle"), l.t("fcNumber"), l.t("driver"),
      l.t("fuelExportColStatus"), l.t("note"), l.t("fuelExportColFirstSeen"), l.t("fuelExportColReviewedAt"),
      l.t("fuelExportColMonth"), l.t("fuelExportColMonthClosedBy"), l.t("fuelExportColMonthClosedAt"),
    ],
    rows: rows.map(({ finding: f, vehicle, card, driver, month, monthClosedBy, monthClosedAt }) => {
      const text = findingText({ rule: f.rule, severity: f.severity, details: f.details ?? {} }, l.fmt);
      const from = f.period_from ?? f.first_seen_at.slice(0, 10);
      const to = f.period_to ?? from;
      return [
        from === to ? l.fmt.date(from) : `${l.fmt.date(from)} – ${l.fmt.date(to)}`,
        l.t(severityKey(f.severity)),
        l.t(ruleNameKey(f)),
        l.tf(text.key, text.values),
        // «Где меняют норму» — подсказка для экрана, в файле её нет.
        secondLine(text, { canEditFlexNorm: false }).map((p) => l.tf(p.key, p.values)).join(" · "),
        // Машина — госномер, и только он (23.10), как в выгрузке заправок.
        vehicle?.plate_number ?? "",
        card?.card_number ?? "",
        driver,
        l.t(statusKey(f)),
        f.note ?? "",
        l.fmt.dateTime(f.first_seen_at),
        // Пустая ячейка, а не дата первого показа: «когда разобрали» у неразобранной
        // находки не существует, и дата тут выглядела бы разбором, которого не было.
        f.status_at && f.status !== "open" ? l.fmt.dateTime(f.status_at) : "",
        month ?? "",
        monthClosedBy ?? "",
        monthClosedAt ? l.fmt.dateTime(monthClosedAt) : "",
      ];
    }),
  };
}

/**
 * Итоги по правилам: с чего начинать разбор. Название правила — из словаря (решение 35),
 * порядок — по числу находок, чтобы самое частое стояло сверху.
 */
export function ruleTotalsSheet(rows: readonly FindingRow[], l: FindingExportLabels): Sheet {
  const acc = new Map<string, { severity: string; total: number; open: number; reviewed: number; gone: number }>();
  for (const f of rows) {
    const key = ruleNameKey(f);
    const cur = acc.get(key) ?? { severity: f.severity, total: 0, open: 0, reviewed: 0, gone: 0 };
    cur.total += 1;
    if (f.resolved_gone) cur.gone += 1;
    else if (f.status === "open") cur.open += 1;
    else cur.reviewed += 1;
    acc.set(key, cur);
  }
  return {
    headers: [
      l.t("fuelExportColRule"), l.t("fuelExportColSeverity"), l.t("fuelExportColTotal"),
      l.t("auditTabOpen"), l.t("auditKpiReviewed"), l.t("auditGoneBadge"),
    ],
    rows: [...acc.entries()]
      .sort((a, b) => b[1].total - a[1].total || a[0].localeCompare(b[0]))
      .map(([key, v]) => [l.t(key), l.t(severityKey(v.severity)), v.total, v.open, v.reviewed, v.gone]),
  };
}
