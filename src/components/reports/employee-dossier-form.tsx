"use client";

// Сборка досье сотрудника — зеркало vehicle-dossier-form.tsx.
// Сверху вниз: сотрудник → период → язык документа → формат → имена → разделы;
// снизу липкая панель: ошибка, кнопка «Скачать», строка словами, что уйдёт в файл.
//
// Вложений тут нет: подписи живут в акте передачи и в Nachweis инструктажа, в личное
// дело их не вшивают. Галочка имён управляет именами ДРУГИХ людей — имя самого
// человека в его же деле стоит всегда.
//
// Выгрузка — только ссылкой из хранилища: маршрут отвечает JSON { url } или { error },
// файл открывается переходом по подписанной ссылке (у неё уже есть имя файла).
// Выбор между визитами не сохраняется.
//
// messages.ts сюда не импортируем: он тянет все шесть словарей в бандл браузера.
// Названия языков и список разделов приходят со страницы, подстановка — локально.
import { useMemo, useState } from "react";
import { useI18n } from "@/lib/i18n/context";
import { localToday } from "@/lib/i18n/local-date";
import { formatDate } from "@/lib/i18n/datetime";
import { interpolate } from "@/lib/i18n/interpolate";
import { FocusScreen } from "@/components/ui/focus-screen";
import { Input, Label, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  canDownload,
  defaultEmployeeSections,
  employeeDossierQuery,
  PERIOD_ISSUE_KEY,
  periodIssue,
} from "@/lib/reports/employee/dossier-query";
import type { EmployeeSectionId } from "@/lib/reports/employee/params";
import type { ReportEmployeeOption } from "@/lib/reports/employee/employees-server";
import { downloadSigned, gestureStart } from "@/lib/download/client";

type SectionOption = { id: EmployeeSectionId; titleKey: string; descKey: string; internal: boolean; personal: boolean };

/** Сегменты — нативные радио в fieldset: группа, стрелки и чтение экранным диктором из коробки. */
function Segmented<T extends string>({
  name,
  legend,
  value,
  options,
  onChange,
}: {
  name: string;
  legend: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <fieldset>
      <legend className="mb-1 block text-sm font-medium text-foreground">{legend}</legend>
      <div className="flex gap-1 rounded-xl bg-muted p-1">
        {options.map((o) => (
          <label
            key={o.value}
            className="flex min-h-11 flex-1 cursor-pointer items-center justify-center rounded-lg px-2 text-center text-sm leading-tight text-muted-foreground transition-colors has-checked:bg-card has-checked:font-semibold has-checked:text-foreground has-checked:shadow-sm has-focus-visible:ring-2 has-focus-visible:ring-blue-500"
          >
            <input
              type="radio"
              name={name}
              value={o.value}
              checked={value === o.value}
              onChange={() => onChange(o.value)}
              className="sr-only"
            />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function EmployeeDossierForm({
  title,
  employees,
  locations,
  initialEmployeeId,
  sections,
  languages,
  timezone,
}: {
  title: string;
  employees: ReportEmployeeOption[];
  /** id локации → название; null, когда локация одна. */
  locations: Record<string, string> | null;
  initialEmployeeId: string | null;
  sections: readonly SectionOption[];
  languages: { value: string; label: string }[];
  timezone: string | null;
}) {
  const { t, tError, locale } = useI18n();
  const fmt = (key: string, params: Record<string, string | number>) => interpolate(t(key), params);

  const [employeeId, setEmployeeId] = useState<string | null>(initialEmployeeId);
  const [picking, setPicking] = useState(!initialEmployeeId);
  const [query, setQuery] = useState("");
  const [periodMode, setPeriodMode] = useState<"all" | "range">("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [docLocale, setDocLocale] = useState<string>(locale);
  const [format, setFormat] = useState<"pdf" | "xlsx">("pdf");
  const [names, setNames] = useState(false);
  const [checked, setChecked] = useState<Set<EmployeeSectionId>>(() => new Set(defaultEmployeeSections(sections)));
  const [building, setBuilding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const today = localToday();
  const selected = employees.find((e) => e.id === employeeId) ?? null;
  const issue = periodIssue(periodMode, from, to, today);
  const dateInvalid = issue === "conflict" || issue === "future";
  const downloadable = canDownload(employeeId, issue);
  // Дата из поля — календарный день без часов: форматируем в UTC, иначе пояс сдвинул бы её на сутки.
  const shownDate = (d: string) => (d ? formatDate(`${d}T00:00:00Z`, "UTC", locale) : null);
  const allChecked = sections.every((s) => checked.has(s.id));

  const filtered = useMemo(() => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    return terms.length ? employees.filter((e) => terms.every((term) => e.search.includes(term))) : employees;
  }, [employees, query]);

  const employeeMeta = (e: ReportEmployeeOption): string =>
    [
      e.archived ? (e.archivedAt ? fmt("rptArchivedSince", { date: formatDate(e.archivedAt, timezone, locale) }) : t("rptArchivedNoDate")) : null,
      locations?.[e.organizationId],
    ]
      .filter(Boolean)
      .join(" · ");

  // Строка словами над кнопкой: перед скачиванием видно, что уйдёт в файл.
  const line = [
    fmt("rptLineSections", { n: checked.size }),
    periodMode === "all" ? t("rptWholeHistoryShort") : fmt("rptLineRange", { from: shownDate(from) ?? "…", to: shownDate(to) ?? "…" }),
    languages.find((l) => l.value === docLocale)?.label ?? docLocale,
    t(names ? "rptLineNames" : "rptLineNoNames"),
  ].join(" · ");

  const toggle = (id: EmployeeSectionId) =>
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  async function download() {
    if (!employeeId || building || !downloadable) return;
    setBuilding(true);
    setError(null);
    const qs = employeeDossierQuery(
      { employeeId, periodMode, from, to, locale: docLocale, format, names, sections: [...checked] },
      sections,
    );
    const started = gestureStart();
    try {
      const res = await fetch(`/api/reports/employee-dossier?${qs}`, { cache: "no-store" });
      const json = (await res.json().catch(() => null)) as { url?: string; fileName?: string; error?: string } | null;
      if (res.ok && json?.url) {
        // Не переход по ссылке: на iPhone с экрана «Домой» он запирает в просмотрщике
        // без «назад» (02.10). Имя — из JSON: заголовок Storage кросс-доменно не прочесть.
        await downloadSigned(json.url, json.fileName, started);
      } else {
        // Не-JSON (таймаут шлюза и т. п.) — это тоже «не собралось», а не безымянная «Ошибка».
        setError(tError(json?.error ?? "rptErrBuild"));
      }
    } catch {
      setError(t("rptErrNetwork"));
    } finally {
      setBuilding(false);
    }
  }

  const pickEmployee = (id: string) => {
    setEmployeeId(id);
    setError(null);
  };
  /**
   * Касание или клик по строке: выбрать и свернуть список. Решает собственный клик
   * строки (detail ≥ 1 — у мыши, пальца и стилуса), а не клик, который label пересылает
   * в радио (там detail = 0). Стрелки клавиатуры меняют выбор через onChange радио и
   * список не сворачивают.
   */
  const pickByPointer = (id: string, e: React.MouseEvent<HTMLLabelElement>) => {
    if (e.detail < 1) return;
    pickEmployee(id);
    setPicking(false);
    setQuery("");
  };

  return (
    <FocusScreen title={title} subtitle={selected?.label}>
      <div className="space-y-5">
        {/* 1. Сотрудник */}
        <section className="space-y-2">
          <Label htmlFor="rpt-employee-search">{t("rptEmployeeLabel")}</Label>
          {employees.length === 0 ? (
            <p className="rounded-2xl border border-border bg-card p-3 text-sm text-muted-foreground">{t("rptNoEmployees")}</p>
          ) : picking || !selected ? (
            <>
              <Input
                id="rpt-employee-search"
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t("rptEmployeeSearch")}
                autoComplete="off"
                enterKeyHint="search"
              />
              <div
                role="radiogroup"
                aria-label={t("rptEmployeeLabel")}
                className="max-h-72 divide-y divide-border overflow-y-auto overscroll-contain rounded-2xl border border-border bg-card"
              >
                {filtered.length === 0 ? (
                  <p className="p-3 text-sm text-muted-foreground">{t("nothingFound")}</p>
                ) : (
                  filtered.map((e) => {
                    const meta = employeeMeta(e);
                    return (
                      <label
                        key={e.id}
                        onClick={(ev) => pickByPointer(e.id, ev)}
                        className="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2 hover:bg-muted/60 has-checked:bg-muted has-focus-visible:ring-2 has-focus-visible:ring-inset has-focus-visible:ring-blue-500"
                      >
                        <input
                          type="radio"
                          name="rpt-employee"
                          value={e.id}
                          checked={employeeId === e.id}
                          onChange={() => pickEmployee(e.id)}
                          className="sr-only"
                        />
                        <span className="min-w-0 flex-1">
                          <span className={`block break-words text-sm font-medium ${e.archived ? "text-muted-foreground" : ""}`}>{e.label}</span>
                          {meta && <span className="block break-words text-xs text-muted-foreground">{meta}</span>}
                        </span>
                        {employeeId === e.id && (
                          <span aria-hidden="true" className="shrink-0 text-accent">
                            ✓
                          </span>
                        )}
                      </label>
                    );
                  })
                )}
              </div>
            </>
          ) : (
            <div className="flex items-center gap-2 rounded-2xl border border-border bg-card py-1 pl-3 pr-1">
              <span className="min-w-0 flex-1 py-1.5">
                <span className="block break-words text-sm font-medium">{selected.label}</span>
                {employeeMeta(selected) && <span className="block break-words text-xs text-muted-foreground">{employeeMeta(selected)}</span>}
              </span>
              <button
                type="button"
                onClick={() => setPicking(true)}
                className="min-h-11 shrink-0 rounded-xl px-3 text-sm font-medium text-accent hover:bg-muted"
              >
                {t("rptChangeEmployee")}
              </button>
            </div>
          )}
        </section>

        {/* 2. Период */}
        <section>
          <div className="mb-1 flex items-baseline justify-between gap-2">
            <label htmlFor="rpt-period" className="text-sm font-medium text-foreground">
              {t("rptPeriod")}
            </label>
            {periodMode === "all" && <span className="truncate text-xs text-muted-foreground">{t("rptPeriodHint")}</span>}
          </div>
          <Select id="rpt-period" value={periodMode} onChange={(e) => setPeriodMode(e.target.value as "all" | "range")}>
            <option value="all">{t("rptPeriodAll")}</option>
            <option value="range">{t("rptPeriodRange")}</option>
          </Select>
          {periodMode === "range" && (
            <div className="mt-2 grid grid-cols-2 gap-2">
              <div className="min-w-0">
                <Label htmlFor="rpt-from">{t("rptDateFrom")}</Label>
                <Input id="rpt-from" type="date" value={from} max={to || today} onChange={(e) => setFrom(e.target.value)} aria-invalid={dateInvalid || undefined} />
              </div>
              <div className="min-w-0">
                <Label htmlFor="rpt-to">{t("rptDateTo")}</Label>
                <Input id="rpt-to" type="date" value={to} min={from || undefined} max={today} onChange={(e) => setTo(e.target.value)} aria-invalid={dateInvalid || undefined} />
              </div>
            </div>
          )}
          {issue === "missing" && <p className="mt-1 text-xs text-muted-foreground">{t(PERIOD_ISSUE_KEY.missing)}</p>}
          {dateInvalid && (
            <p role="alert" className="mt-1 text-xs text-danger">
              {t(PERIOD_ISSUE_KEY[issue])}
            </p>
          )}
        </section>

        {/* 3. Язык документа */}
        <section>
          <Label htmlFor="rpt-doc-locale">{t("rptDocLanguage")}</Label>
          <Select id="rpt-doc-locale" value={docLocale} onChange={(e) => setDocLocale(e.target.value)}>
            {languages.map((l) => (
              <option key={l.value} value={l.value}>
                {l.label}
              </option>
            ))}
          </Select>
        </section>

        {/* 4. Формат */}
        <Segmented
          name="rpt-format"
          legend={t("rptFormat")}
          value={format}
          onChange={setFormat}
          options={[
            { value: "pdf", label: "PDF" },
            { value: "xlsx", label: "Excel" },
          ]}
        />

        {/* 5. Имена других людей — по умолчанию сняты */}
        <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-2xl border border-border bg-card px-3 py-3">
          <input type="checkbox" checked={names} onChange={(e) => setNames(e.target.checked)} className="mt-0.5 size-5 shrink-0 rounded accent-blue-600" aria-describedby="rpt-names-mark" />
          <span className="min-w-0">
            <span className="block text-sm font-semibold">{t("rptNamesOthersToggle")}</span>
            <span id="rpt-names-mark" className="block text-xs text-muted-foreground">
              {t("rptNamesOthersHint")}
            </span>
          </span>
        </label>

        {/* 6. Разделы */}
        <section aria-labelledby="rpt-sections-title">
          <div className="mb-1 flex items-center justify-between gap-2">
            <h2 id="rpt-sections-title" className="text-sm font-medium text-foreground">
              {t("rptSections")}
            </h2>
            <button
              type="button"
              onClick={() => setChecked(allChecked ? new Set() : new Set(sections.map((s) => s.id)))}
              className="-mr-2 min-h-11 rounded-xl px-2 text-sm font-medium text-accent hover:bg-muted"
            >
              {allChecked ? t("rptSelectNone") : t("rptSelectAll")}
            </button>
          </div>
          <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
            {/* Сводка есть всегда: замок, а не выключенная галочка, чтобы не выглядело сломанным. */}
            <div className="flex min-h-11 items-start gap-3 px-3 py-3">
              <input type="checkbox" checked disabled readOnly className="sr-only" id="rpt-sec-summary" aria-describedby="rpt-sec-summary-desc" />
              <span
                aria-hidden="true"
                className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded border-2 border-dashed border-muted-foreground/60 bg-muted text-[11px] font-bold text-muted-foreground shadow-sm"
              >
                ✓
              </span>
              <span className="min-w-0">
                <label htmlFor="rpt-sec-summary" className="block text-sm font-semibold">
                  {t("rptSummary")}
                </label>
                <span id="rpt-sec-summary-desc" className="mt-0.5 block text-xs text-muted-foreground">
                  {t("rptSummaryAlwaysEmp")}
                </span>
              </span>
            </div>
            {sections.map((s) => (
              <label key={s.id} className="flex min-h-11 cursor-pointer items-start gap-3 px-3 py-3 hover:bg-muted/50 has-focus-visible:bg-muted">
                <input
                  type="checkbox"
                  checked={checked.has(s.id)}
                  onChange={() => toggle(s.id)}
                  className="mt-0.5 size-5 shrink-0 rounded accent-blue-600"
                  aria-describedby={`rpt-sec-${s.id}-desc`}
                />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="text-sm font-semibold">{t(s.titleKey)}</span>
                    {s.internal && (
                      <span className="rounded-full bg-warning/15 px-2 py-0.5 text-[11px] font-medium leading-none text-warning">{t("rptInternalBadge")}</span>
                    )}
                    {s.personal && (
                      <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium leading-none text-muted-foreground">{t("rptPersonalBadge")}</span>
                    )}
                  </span>
                  <span id={`rpt-sec-${s.id}-desc`} className="mt-0.5 block text-xs text-muted-foreground">
                    {t(s.descKey)}
                  </span>
                </span>
              </label>
            ))}
          </div>
        </section>

        {/* Липкий низ: ошибка → кнопка → строка словами. Устройство и заливка — как в
            досье машины (см. комментарий там): --card непрозрачен во всех стилях. */}
        <div className="sticky bottom-0 z-10 -mx-4 border-t border-border bg-[var(--card)] px-4 pb-3 pt-3 shadow-[0_5rem_0_0_var(--card)] lg:shadow-[0_7rem_0_0_var(--card)]">
          <div role="status" aria-live="polite">
            {error && <p className="mb-2 rounded-xl bg-danger/10 px-3 py-2 text-sm text-danger">{error}</p>}
          </div>
          <Button type="button" className="w-full" loading={building} disabled={!downloadable} onClick={download}>
            {building ? t("rptBuilding") : format === "pdf" ? t("rptDownloadPdf") : t("rptDownloadXlsx")}
          </Button>
          <p className="mt-2 text-center text-xs text-muted-foreground">{!employeeId ? t("rptPickEmployee") : issue === "missing" ? t(PERIOD_ISSUE_KEY.missing) : line}</p>
        </div>
      </div>
    </FocusScreen>
  );
}
