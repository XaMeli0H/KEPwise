"use client";

// Выбор файла «Численности персонала»: с года → по год → язык документа → формат.
// С 12.10 стоит блоком «Скачать файл» под таблицей на экране отчёта.
// messages.ts сюда не импортируем (тянет шесть словарей в браузер): названия языков
// приходят со страницы готовыми, остальное — useI18n.
//
// Кнопка — DownloadLink: маршрут отдаёт файл вложением, каждое скачивание доходит до
// сервера (журнал выгрузок, HGB), а на iPhone с экрана «Домой» человек не застревает
// в просмотрщике.
import { useState } from "react";
import { useI18n } from "@/lib/i18n/context";
import { Label, Select } from "@/components/ui/input";
import { DownloadLink } from "@/components/download/download-link";

type Format = "xlsx" | "pdf";
const FORMATS: { value: Format; label: string; key: string }[] = [
  { value: "xlsx", label: "Excel", key: "rptDownloadXlsx" },
  { value: "pdf", label: "PDF", key: "rptDownloadPdf" },
];

export function HeadcountExportForm({
  years,
  initialFrom,
  initialTo,
  languages,
  inline = false,
}: {
  /** Годы по возрастанию: с первого приёма фирмы до текущего. */
  years: number[];
  initialFrom: number;
  initialTo: number;
  languages: { value: string; label: string }[];
  /**
   * Форма стоит блоком на экране отчёта, а не занимает экран целиком: кнопка
   * обычная, без липкого низа (он свёрстан под отдельный экран и вылез бы за блок).
   */
  inline?: boolean;
}) {
  const { t, locale } = useI18n();
  const [from, setFrom] = useState(initialFrom);
  const [to, setTo] = useState(initialTo);
  const [docLocale, setDocLocale] = useState<string>(locale);
  const [format, setFormat] = useState<Format>("xlsx");

  // «С» позже «по» — меняем местами молча, как и маршрут: человек выбрал два года.
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  const span = lo === hi ? String(lo) : `${lo}–${hi}`;

  const q = new URLSearchParams({ from: String(lo), to: String(hi), format, locale: docLocale });
  const href = `/api/reports/headcount?${q}`;
  const language = languages.find((l) => l.value === docLocale)?.label ?? docLocale;
  const fmt = FORMATS.find((f) => f.value === format) ?? FORMATS[0];
  const line = [span, language, fmt.label].join(" · ");

  return (
    <div className="space-y-5">
      {/* 1. Годы */}
      <section className="grid grid-cols-2 gap-2">
        <div className="min-w-0">
          <Label htmlFor="hc-from">{t("rptYearFrom")}</Label>
          <Select id="hc-from" value={String(from)} onChange={(e) => setFrom(Number(e.target.value))}>
            {years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </Select>
        </div>
        <div className="min-w-0">
          <Label htmlFor="hc-to">{t("rptYearTo")}</Label>
          <Select id="hc-to" value={String(to)} onChange={(e) => setTo(Number(e.target.value))}>
            {years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </Select>
        </div>
      </section>

      {/* 2. Что в файле — словами, до скачивания */}
      <p className="rounded-2xl border border-border bg-card px-3 py-3 text-xs leading-snug text-muted-foreground">
        {t("rptHeadcountWhat")}
      </p>

      {/* 3. Язык документа — отдельно от языка интерфейса: файл уходит чужому человеку */}
      <section>
        <Label htmlFor="hc-locale">{t("rptDocLanguage")}</Label>
        <Select id="hc-locale" value={docLocale} onChange={(e) => setDocLocale(e.target.value)}>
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
          {FORMATS.map((f) => (
            <label
              key={f.value}
              className="flex min-h-11 flex-1 cursor-pointer items-center justify-center rounded-lg px-2 text-center text-sm leading-tight text-muted-foreground transition-colors has-checked:bg-card has-checked:font-semibold has-checked:text-foreground has-checked:shadow-sm has-focus-visible:ring-2 has-focus-visible:ring-blue-500"
            >
              <input
                type="radio"
                name="hc-format"
                value={f.value}
                checked={format === f.value}
                onChange={() => setFormat(f.value)}
                className="sr-only"
              />
              {f.label}
            </label>
          ))}
        </div>
      </fieldset>

      {/* Липкий низ: кнопка и строка словами — что именно уйдёт в файл. */}
      <div
        className={
          inline
            ? undefined
            : "sticky bottom-0 z-10 -mx-4 border-t border-border bg-[var(--card)] px-4 pb-3 pt-3 shadow-[0_5rem_0_0_var(--card)] lg:shadow-[0_7rem_0_0_var(--card)]"
        }
      >
        <DownloadLink
          href={href}
          className="flex min-h-11 w-full items-center justify-center rounded-xl bg-accent px-4 text-sm font-semibold text-accent-foreground"
        >
          {t(fmt.key)}
        </DownloadLink>
        <p className="mt-2 text-center text-xs tabular-nums text-muted-foreground">{line}</p>
      </div>
    </div>
  );
}
