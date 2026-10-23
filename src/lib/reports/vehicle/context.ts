// Контекст построителей досье: язык документа, пояс компании и имена людей.
// Всё, что зависит от языка и пояса, живёт здесь — построители остаются чистыми.
import { intlLocale } from "@/lib/i18n/datetime";
import { actKmText } from "@/lib/fleet/act-odometer";
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import type { EmptyBlock, EmptyReason, NumCell, NumFormat, ReportSection } from "@/lib/reports/document";
import type { createPeople } from "@/lib/reports/people";
import { VEHICLE_SECTIONS, type VehicleSectionId } from "./params";

/** Что вшить в документ: построитель только перечисляет, загрузка — в задаче вложений. */
export type ImageRequest =
  | { key: string; bucket: "damage-photos" | "signatures"; path: string; kind: "photo" | "signature" }
  // plate — госномер на табличке схемы (23.10), как на экране и в актах.
  | { key: string; kind: "sketch"; view: string; markIds: string[]; plate?: string | null };

export type BuildContext = {
  tr: (key: string, params?: Record<string, string | number>) => string;
  /** Дата в языке документа; timestamptz — в поясе компании. */
  date: (iso: string | null) => string;
  number: (n: number, digits?: number) => string;
  /** Месяц итога (period_month) в языке документа: «08.2026». */
  month: (isoDate: string) => string;
  /** Сумма в евро в языке документа. */
  money: (n: number) => string;
  /**
   * Календарный день компании (YYYY-MM-DD) для метки времени из базы. Дату без
   * времени (period_month, occurred_on) возвращает как есть. Всё, что идёт в
   * eventInPeriod / stateIntersects, проходит через day: 22:30 UTC 31.08 — это
   * уже 1 сентября в Берлине.
   */
  day: (iso: string | null) => string | null;
  today: string;
  people: ReturnType<typeof createPeople>;
};

export function makeContext(locale: Locale, timezone: string, today: string, people: BuildContext["people"]): BuildContext {
  const intl = intlLocale(locale);
  const df = new Intl.DateTimeFormat(intl, { timeZone: timezone, day: "2-digit", month: "2-digit", year: "numeric" });
  // Дата без времени — календарный день как есть: форматируем в UTC, пояс её не сдвигает.
  const dfDate = new Intl.DateTimeFormat(intl, { timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric" });
  const dayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" });
  const money = new Intl.NumberFormat(intl, { style: "currency", currency: "EUR" });
  const monthFmt = new Intl.DateTimeFormat(intl, { timeZone: "UTC", month: "2-digit", year: "numeric" });
  return {
    tr: (key, params) => (params ? tFormat(locale, key, params) : t(locale, key)),
    date: (iso) => (iso ? (iso.length === 10 ? dfDate.format(new Date(`${iso}T00:00:00Z`)) : df.format(new Date(iso))) : "—"),
    number: (n, digits = 0) => new Intl.NumberFormat(intl, { maximumFractionDigits: digits, minimumFractionDigits: digits }).format(n),
    money: (n) => money.format(n),
    month: (isoDate) => monthFmt.format(new Date(`${isoDate.slice(0, 10)}T00:00:00Z`)),
    day: (iso) => {
      if (!iso) return null;
      if (iso.length === 10) return iso;
      const parts = dayFmt.formatToParts(new Date(iso));
      const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
      return `${part("year")}-${part("month")}-${part("day")}`;
    },
    today,
    people,
  };
}

const EMPTY_KEY: Record<EmptyReason, string> = {
  not_recorded: "rptEmptyNotRecorded",
  none_in_period: "rptEmptyNoneInPeriod",
  not_applicable: "rptEmptyNotApplicable",
};

export function emptyBlock(ctx: BuildContext, reason: EmptyReason, note?: string): EmptyBlock {
  return { kind: "empty", reason, text: note ? `${ctx.tr(EMPTY_KEY[reason])} — ${note}` : ctx.tr(EMPTY_KEY[reason]) };
}

/** Три вида пустоты (спек § 6.4); null — записи в периоде есть. */
export function emptyReason(allRows: number, inPeriodRows: number): EmptyReason | null {
  if (allRows === 0) return "not_recorded";
  if (inPeriodRows === 0) return "none_in_period";
  return null;
}

/** Заготовка раздела: заголовок и признаки «внутренний / личный» из реестра разделов. */
export function sectionShell(id: VehicleSectionId, ctx: BuildContext): ReportSection {
  const def = VEHICLE_SECTIONS.find((s) => s.id === id)!;
  return { id, title: ctx.tr(def.titleKey), internal: def.internal, personal: def.personal, blocks: [] };
}

/** Числовая ячейка таблицы: сырое число для Excel и готовый текст для PDF. */
export function numCell(n: number | null, text: string, fmt: NumFormat): NumCell {
  return { n, text, fmt };
}

/** Пробег ячейкой: текст — kmText, число — только внесённый пробег. */
export function kmCell(ctx: BuildContext, km: number | null): NumCell {
  return numCell(km ? km : null, kmText(ctx, km), "km");
}

/** Исправление пробега акта (221): верное число и причина; акт при этом не меняется. */
export type ActKmFix = { correctKm: number | null; reason: string } | null | undefined;

/**
 * Пробег акта передачи в досье. Акт подписан под своим числом и не меняется, поэтому
 * с исправлением строка говорит обе вещи: «1 111 395 → 111 395 км · Пробег исправлен:
 * причина». Число ячейки (для выгрузки) — верное: на нём держатся расчёты.
 */
export function actKmCell(ctx: Pick<BuildContext, "number" | "tr">, km: number, fix: ActKmFix): NumCell {
  if (!fix) return kmCell(ctx as BuildContext, km);
  return numCell(fix.correctKm ?? km, actKmLine(ctx, km, fix), "km");
}

/** То же строкой — для хронологии. */
export function actKmLine(ctx: Pick<BuildContext, "number" | "tr">, km: number, fix: ActKmFix): string {
  if (!fix) return kmText(ctx as BuildContext, km);
  const nums = `${actKmText(km, fix, (n) => ctx.number(n))} ${ctx.tr("km")}`;
  return `${nums} · ${ctx.tr("odoActFixed")}${fix.reason ? `: ${fix.reason}` : ""}`;
}

/** Пробег с единицей; 0 и пусто — «не внесён», а не «0 км». */
export function kmText(ctx: BuildContext, km: number | null): string {
  return km ? `${ctx.number(km)} ${ctx.tr("km")}` : ctx.tr("rptNotRecorded");
}
