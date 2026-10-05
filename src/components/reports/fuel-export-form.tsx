"use client";

// Общий экран выгрузок топлива (решение 54): отчёт → период → язык документа → формат →
// имена. Три строки реестра отчётов ведут сюда, а не отдают текущий период молча:
// бухгалтер закрывает август, и ему нужны обе половины месяца.
//
// Галочка «Имена водителей» по умолчанию СНЯТА (решение 47) — и у человека со всеми
// правами тоже. Находки и расход выше группы — не факты, а оценка поведения
// (BetrVG § 87 (1) 6, ст. 5 DSGVO), а файл, ушедший внешнему бухгалтеру, не отзывается.
//
// messages.ts сюда не импортируем: он тянет все шесть словарей в бандл браузера. Названия
// отчётов и языков приходят со страницы уже переведёнными.
//
// Кнопка — обычная ссылка: маршрут отдаёт файл вложением, страница остаётся на месте, и
// каждое скачивание доходит до сервера (журнал выгрузок — доказательство, HGB).
import { useState } from "react";
import { useI18n } from "@/lib/i18n/context";
import { formatDate } from "@/lib/i18n/datetime";
import { FocusScreen } from "@/components/ui/focus-screen";
import { Input, Label, Select } from "@/components/ui/input";
import { resolvePeriod, type Period, type PeriodPreset } from "@/lib/fuel-audit/period";
import { fuelExportHref, fuelReportHasNamesToggle, type FuelReportId } from "@/lib/fuel-audit/export-params";
import { EXPORT_FORMATS, type ExportFormat } from "@/lib/export/format";
import { DownloadLink } from "@/components/download/download-link";

/** Подписи формата — по таблице, не тернарием: третий формат иначе подписался бы «CSV». */
const FORMAT_LABEL: Record<ExportFormat, string> = { xlsx: "Excel", csv: "CSV", pdf: "PDF" };
const DOWNLOAD_KEY: Record<ExportFormat, string> = { xlsx: "rptDownloadXlsx", csv: "rptDownloadCsv", pdf: "rptDownloadPdf" };

const PRESETS: { preset: PeriodPreset; key: string }[] = [
  { preset: "invoice_1_15", key: "fuelPeriodInvoice1" },
  { preset: "invoice_16_end", key: "fuelPeriodInvoice2" },
  { preset: "month", key: "fuelPeriodMonth" },
  { preset: "quarter", key: "fuelPeriodQuarter" },
  { preset: "year", key: "fuelPeriodYear" },
  { preset: "custom", key: "fuelPeriodCustom" },
];

export type FuelExportReportOption = { id: FuelReportId; title: string; desc: string };

export function FuelExportForm({
  title,
  hint,
  reports,
  initialReport,
  initialPeriod,
  languages,
  timezone,
}: {
  title: string;
  hint: string;
  reports: FuelExportReportOption[];
  initialReport: FuelReportId;
  /** Период из адреса, посчитанный в поясе фирмы (там же «сегодня»). */
  initialPeriod: Period;
  languages: { value: string; label: string }[];
  timezone: string;
}) {
  const { t, locale } = useI18n();

  const [report, setReport] = useState<FuelReportId>(initialReport);
  const [preset, setPreset] = useState<PeriodPreset>(initialPeriod.preset);
  const [anchor, setAnchor] = useState(initialPeriod.from);
  const [from, setFrom] = useState(initialPeriod.from);
  const [to, setTo] = useState(initialPeriod.to);
  const [docLocale, setDocLocale] = useState<string>(locale);
  const [format, setFormat] = useState<ExportFormat>("xlsx");
  const [names, setNames] = useState(false);

  // Свой период без обеих дат считать нечего: `resolvePeriod` подставил бы якорь и отдал
  // один день, а человек ждал бы выбранный отрезок.
  const datesMissing = preset === "custom" && (!from || !to);
  const period: Period = datesMissing
    ? initialPeriod
    : preset === "custom"
      ? resolvePeriod("custom", from, { from, to })
      : resolvePeriod(preset, anchor);

  // Календарная дата — полдень UTC, иначе пояс сдвинет её на сутки.
  const day = (iso: string) => formatDate(`${iso}T12:00:00Z`, timezone, locale);
  const language = languages.find((l) => l.value === docLocale)?.label ?? docLocale;
  const namesToggle = fuelReportHasNamesToggle(report);
  const line = [
    `${day(period.from)} – ${day(period.to)}`,
    language,
    FORMAT_LABEL[format],
    // У передач карт имена всегда — строку «без имён» там не пишем: она бы соврала.
    ...(namesToggle ? [t(names ? "rptLineNames" : "rptLineNoNames")] : []),
  ].join(" · ");

  const href = fuelExportHref({ report, period, locale: docLocale, format, names });
  const chip = (active: boolean) =>
    `shrink-0 rounded-full border px-3 py-1 text-xs font-medium ${
      active ? "border-accent bg-accent text-accent-foreground" : "border-border bg-card text-muted-foreground"
    }`;

  return (
    <FocusScreen title={title} subtitle={hint}>
      <div className="space-y-5">
        {/* 1. Какой отчёт */}
        <section aria-labelledby="fx-report-title">
          <h2 id="fx-report-title" className="mb-1 text-sm font-medium text-foreground">
            {t("rptFuelExportReport")}
          </h2>
          <div role="radiogroup" aria-labelledby="fx-report-title" className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
            {reports.map((r) => (
              <label
                key={r.id}
                className="flex min-h-11 cursor-pointer items-start gap-3 px-3 py-3 hover:bg-muted/50 has-checked:bg-muted has-focus-visible:ring-2 has-focus-visible:ring-inset has-focus-visible:ring-blue-500"
              >
                <input
                  type="radio"
                  name="fx-report"
                  value={r.id}
                  checked={report === r.id}
                  onChange={() => setReport(r.id)}
                  className="mt-0.5 size-5 shrink-0 accent-blue-600"
                />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold">{r.title}</span>
                  <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">{r.desc}</span>
                </span>
              </label>
            ))}
          </div>
        </section>

        {/* 2. Период */}
        <section>
          <p className="mb-1 text-sm font-medium text-foreground">{t("rptPeriod")}</p>
          <div className="flex flex-wrap gap-1.5">
            {PRESETS.map(({ preset: value, key }) => (
              <button key={value} type="button" onClick={() => setPreset(value)} className={chip(preset === value)}>
                {t(key)}
              </button>
            ))}
          </div>
          {preset === "custom" ? (
            <div className="mt-2 grid grid-cols-2 gap-2">
              <div className="min-w-0">
                <Label htmlFor="fx-from">{t("rptDateFrom")}</Label>
                <Input id="fx-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
              </div>
              <div className="min-w-0">
                <Label htmlFor="fx-to">{t("rptDateTo")}</Label>
                <Input id="fx-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
              </div>
            </div>
          ) : (
            <div className="mt-2">
              <Label htmlFor="fx-anchor">{t("fuelPeriodAnchor")}</Label>
              <Input id="fx-anchor" type="date" value={anchor} onChange={(e) => e.target.value && setAnchor(e.target.value)} />
            </div>
          )}
          <p className="mt-1 text-xs tabular-nums text-muted-foreground">
            {datesMissing ? t("rptPickDates") : `${day(period.from)} – ${day(period.to)}`}
          </p>
        </section>

        {/* 3. Язык документа — отдельно от языка интерфейса: файл уходит чужому человеку */}
        <section>
          <Label htmlFor="fx-locale">{t("rptDocLanguage")}</Label>
          <Select id="fx-locale" value={docLocale} onChange={(e) => setDocLocale(e.target.value)}>
            {languages.map((l) => (
              <option key={l.value} value={l.value}>
                {l.label}
              </option>
            ))}
          </Select>
        </section>

        {/* 4. Формат */}
        <fieldset>
          <legend className="mb-1 block text-sm font-medium text-foreground">{t("rptFormat")}</legend>
          <div className="flex gap-1 rounded-xl bg-muted p-1">
            {EXPORT_FORMATS.map((value) => (
              <label
                key={value}
                className="flex min-h-11 flex-1 cursor-pointer items-center justify-center rounded-lg px-2 text-center text-sm leading-tight text-muted-foreground transition-colors has-checked:bg-card has-checked:font-semibold has-checked:text-foreground has-checked:shadow-sm has-focus-visible:ring-2 has-focus-visible:ring-blue-500"
              >
                <input
                  type="radio"
                  name="fx-format"
                  value={value}
                  checked={format === value}
                  onChange={() => setFormat(value)}
                  className="sr-only"
                />
                {FORMAT_LABEL[value]}
              </label>
            ))}
          </div>
        </fieldset>

        {/* 5. Имена водителей — по умолчанию сняты (решение 47); у передач карт галочки нет */}
        {namesToggle && (
          <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-2xl border border-border bg-card px-3 py-3">
            <input
              type="checkbox"
              checked={names}
              onChange={(e) => setNames(e.target.checked)}
              className="mt-0.5 size-5 shrink-0 rounded accent-blue-600"
              aria-describedby="fx-names-why"
            />
            <span className="min-w-0">
              <span className="block text-sm font-semibold">
                {t("rptDriverNamesToggle")}
                <span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                  {t("rptPersonalMark")}
                </span>
              </span>
              <span id="fx-names-why" className="mt-0.5 block text-xs leading-snug text-muted-foreground">
                {t("rptDriverNamesWhy")}
              </span>
            </span>
          </label>
        )}

        {/* Липкий низ: кнопка и строка словами — что именно уйдёт в файл. */}
        <div className="sticky bottom-0 z-10 -mx-4 border-t border-border bg-[var(--card)] px-4 pb-3 pt-3 shadow-[0_5rem_0_0_var(--card)] lg:shadow-[0_7rem_0_0_var(--card)]">
          {datesMissing ? (
            <p className="rounded-xl bg-muted px-3 py-3 text-center text-sm text-muted-foreground">{t("rptPickDates")}</p>
          ) : (
            <DownloadLink
              href={href}
              className="flex min-h-11 w-full items-center justify-center rounded-xl bg-accent px-4 text-sm font-semibold text-accent-foreground"
            >
              {t(DOWNLOAD_KEY[format])}
            </DownloadLink>
          )}
          <p className="mt-2 text-center text-xs text-muted-foreground">{line}</p>
        </div>
      </div>
    </FocusScreen>
  );
}
