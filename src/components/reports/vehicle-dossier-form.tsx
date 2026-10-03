"use client";

// Сборка досье машины (спек § 5.1, утверждённый макет «Часть 2 из 3»).
// Сверху вниз: машина → период → язык документа → формат → вложения → имена → разделы;
// снизу липкая панель: ошибка, кнопка «Скачать», строка словами, что уйдёт в файл.
//
// Выгрузка — только ссылкой из хранилища: маршрут отвечает JSON { url } или { error },
// файл открывается переходом по подписанной ссылке (у неё уже есть имя файла).
// Выбор между визитами не сохраняется (спек § 5.1).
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
import { ATTACH_DESC_KEY, summaryLine } from "@/lib/reports/vehicle/summary-line";
import { canDownload, defaultSections, dossierQuery, PERIOD_ISSUE_KEY, periodIssue } from "@/lib/reports/vehicle/dossier-query";
import type { AttachmentLevel, VehicleDossierRights, VehicleSectionId } from "@/lib/reports/vehicle/params";
import type { ReportVehicleOption } from "@/lib/reports/vehicle/vehicles-server";
import { downloadSigned, gestureStart } from "@/lib/download/client";

type SectionOption = {
  id: VehicleSectionId;
  titleKey: string;
  descKey: string;
  internal: boolean;
  personal: boolean;
  needs?: keyof VehicleDossierRights;
};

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

/**
 * Права для формы: локации выбранной машины; машина не выбрана — есть ли право
 * хоть где-то (раздел не прячем заранее). Нет строки локации — прав нет.
 */
export function dossierRightsFor(
  rightsByOrg: Record<string, VehicleDossierRights>,
  orgId: string | null,
): VehicleDossierRights {
  if (orgId) return rightsByOrg[orgId] ?? { incidents: false };
  return { incidents: Object.values(rightsByOrg).some((r) => r.incidents) };
}

export function VehicleDossierForm({
  title,
  vehicles,
  locations,
  initialVehicleId,
  sections,
  languages,
  timezone,
  rightsByOrg,
}: {
  title: string;
  vehicles: ReportVehicleOption[];
  /** id локации → название; null, когда локация одна. */
  locations: Record<string, string> | null;
  initialVehicleId: string | null;
  sections: readonly SectionOption[];
  languages: { value: string; label: string }[];
  timezone: string | null;
  /**
   * Права по локациям (id → права). Берутся права локации выбранной машины — той
   * же, что спросит выгрузка (R5, /qa 28.09). Раздел без права (ДТП и штрафы) виден,
   * но выключен с пояснением — человек знает, что он есть и кого попросить.
   */
  rightsByOrg: Record<string, VehicleDossierRights>;
}) {
  const { t, tError, locale } = useI18n();
  const fmt = (key: string, params: Record<string, string | number>) => interpolate(t(key), params);

  const [vehicleId, setVehicleId] = useState<string | null>(initialVehicleId);
  const [picking, setPicking] = useState(!initialVehicleId);
  const [query, setQuery] = useState("");
  const [periodMode, setPeriodMode] = useState<"all" | "range">("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [docLocale, setDocLocale] = useState<string>(locale);
  const [format, setFormat] = useState<"pdf" | "xlsx">("pdf");
  // Схемы без фото: на них нет лиц и чужих номеров — безопасный выбор по умолчанию.
  const [attachments, setAttachments] = useState<AttachmentLevel>("sketches");
  const [names, setNames] = useState(false);
  const [checked, setChecked] = useState<Set<VehicleSectionId>>(() => new Set(defaultSections(sections)));
  const [building, setBuilding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const today = localToday();
  const selected = vehicles.find((v) => v.id === vehicleId) ?? null;
  const rights = dossierRightsFor(rightsByOrg, selected?.organizationId ?? null);
  const issue = periodIssue(periodMode, from, to, today);
  const dateInvalid = issue === "conflict" || issue === "future";
  const downloadable = canDownload(vehicleId, issue);
  // Дата из поля — календарный день без часов: форматируем в UTC, иначе пояс сдвинул бы её на сутки.
  const shownDate = (d: string) => (d ? formatDate(`${d}T00:00:00Z`, "UTC", locale) : null);
  const blocked = (s: SectionOption) => Boolean(s.needs && !rights[s.needs]);
  const available = sections.filter((s) => !blocked(s));
  const allChecked = available.every((s) => checked.has(s.id));

  const filtered = useMemo(() => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    return terms.length ? vehicles.filter((v) => terms.every((term) => v.search.includes(term))) : vehicles;
  }, [vehicles, query]);

  const vehicleMeta = (v: ReportVehicleOption): string =>
    [
      // Откат импорта — первым: это то, что отличает двойника с тем же госномером.
      v.importRolledBack ? t("rptImportRolledBack") : null,
      v.archived ? (v.archivedAt ? fmt("rptArchivedSince", { date: formatDate(v.archivedAt, timezone, locale) }) : t("rptArchivedNoDate")) : null,
      locations?.[v.organizationId],
    ]
      .filter(Boolean)
      .join(" · ");

  const line = summaryLine(
    {
      sections: checked.size,
      period: periodMode === "all" ? { mode: "all" } : { mode: "range", from: shownDate(from), to: shownDate(to) },
      locale: languages.find((l) => l.value === docLocale)?.label ?? docLocale,
      attachments,
      format,
      names,
    },
    (k, p) => (p ? fmt(k, p) : t(k)),
  );

  const toggle = (id: VehicleSectionId) =>
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  async function download() {
    if (!vehicleId || building || !downloadable) return;
    setBuilding(true);
    setError(null);
    const qs = dossierQuery(
      { vehicleId, periodMode, from, to, locale: docLocale, format, attachments, names, sections: [...checked].filter((id) => available.some((s) => s.id === id)) },
      sections,
    );
    const started = gestureStart();
    try {
      const res = await fetch(`/api/reports/vehicle-dossier?${qs}`, { cache: "no-store" });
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

  const pickVehicle = (id: string) => {
    setVehicleId(id);
    setError(null);
  };
  /**
   * Касание или клик по строке: выбрать и свернуть список. Решает собственный клик
   * строки (detail ≥ 1 — у мыши, пальца и стилуса), а не клик, который label пересылает
   * в радио (там detail = 0). Выбор ставится здесь же — список размонтируется раньше,
   * чем пересланный клик дойдёт до радио. Стрелки клавиатуры меняют выбор через
   * onChange радио и список не сворачивают.
   */
  const pickByPointer = (id: string, e: React.MouseEvent<HTMLLabelElement>) => {
    if (e.detail < 1) return;
    pickVehicle(id);
    setPicking(false);
    setQuery("");
  };

  return (
    <FocusScreen title={title} subtitle={selected?.label}>
      <div className="space-y-5">
        {/* 1. Машина */}
        <section className="space-y-2">
          <Label htmlFor="rpt-vehicle-search">{t("rptVehicleLabel")}</Label>
          {vehicles.length === 0 ? (
            <p className="rounded-2xl border border-border bg-card p-3 text-sm text-muted-foreground">{t("rptNoVehicles")}</p>
          ) : picking || !selected ? (
            <>
              <Input
                id="rpt-vehicle-search"
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t("rptVehicleSearch")}
                autoComplete="off"
                enterKeyHint="search"
              />
              <div
                role="radiogroup"
                aria-label={t("rptVehicleLabel")}
                className="max-h-72 divide-y divide-border overflow-y-auto overscroll-contain rounded-2xl border border-border bg-card"
              >
                {filtered.length === 0 ? (
                  <p className="p-3 text-sm text-muted-foreground">{t("nothingFound")}</p>
                ) : (
                  filtered.map((v) => {
                    const meta = vehicleMeta(v);
                    return (
                      <label
                        key={v.id}
                        onClick={(e) => pickByPointer(v.id, e)}
                        className="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2 hover:bg-muted/60 has-checked:bg-muted has-focus-visible:ring-2 has-focus-visible:ring-inset has-focus-visible:ring-blue-500"
                      >
                        <input
                          type="radio"
                          name="rpt-vehicle"
                          value={v.id}
                          checked={vehicleId === v.id}
                          onChange={() => pickVehicle(v.id)}
                          className="sr-only"
                        />
                        <span className="min-w-0 flex-1">
                          <span className={`block break-words text-sm font-medium ${v.archived ? "text-muted-foreground" : ""}`}>{v.label}</span>
                          {meta && <span className="block break-words text-xs text-muted-foreground">{meta}</span>}
                        </span>
                        {vehicleId === v.id && (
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
                {vehicleMeta(selected) && <span className="block break-words text-xs text-muted-foreground">{vehicleMeta(selected)}</span>}
              </span>
              <button
                type="button"
                onClick={() => setPicking(true)}
                className="min-h-11 shrink-0 rounded-xl px-3 text-sm font-medium text-accent hover:bg-muted"
              >
                {t("rptChangeVehicle")}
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

        {/* 5. Вложения — у Excel их нет */}
        {format === "pdf" && (
          <div>
            <Segmented
              name="rpt-attachments"
              legend={t("rptAttachments")}
              value={attachments}
              onChange={setAttachments}
              options={[
                { value: "none", label: t("rptAttachSegNone") },
                { value: "sketches", label: t("rptAttachSegSketches") },
                { value: "all", label: t("rptAttachSegAll") },
              ]}
            />
            <p className="mt-1 text-xs text-muted-foreground">{t(ATTACH_DESC_KEY[attachments])}</p>
          </div>
        )}

        {/* 6. Имена и подписи — по умолчанию сняты (решение 11) */}
        <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-2xl border border-border bg-card px-3 py-3">
          <input type="checkbox" checked={names} onChange={(e) => setNames(e.target.checked)} className="mt-0.5 size-5 shrink-0 rounded accent-blue-600" aria-describedby="rpt-names-mark" />
          <span className="min-w-0">
            <span className="block text-sm font-semibold">{t("rptNamesToggle")}</span>
            <span id="rpt-names-mark" className="block text-xs text-muted-foreground">
              {t("rptPersonalMark")}
            </span>
          </span>
        </label>

        {/* 7. Разделы */}
        <section aria-labelledby="rpt-sections-title">
          <div className="mb-1 flex items-center justify-between gap-2">
            <h2 id="rpt-sections-title" className="text-sm font-medium text-foreground">
              {t("rptSections")}
            </h2>
            <button
              type="button"
              onClick={() => setChecked(allChecked ? new Set() : new Set(available.map((s) => s.id)))}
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
                  {t("rptSummaryAlways")}
                </span>
              </span>
            </div>
            {sections.map((s) => (
              <label
                key={s.id}
                className={
                  blocked(s)
                    ? "flex min-h-11 cursor-not-allowed items-start gap-3 px-3 py-3 opacity-60"
                    : "flex min-h-11 cursor-pointer items-start gap-3 px-3 py-3 hover:bg-muted/50 has-focus-visible:bg-muted"
                }
              >
                <input
                  type="checkbox"
                  checked={!blocked(s) && checked.has(s.id)}
                  disabled={blocked(s)}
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
                    {blocked(s) && <span className="mt-0.5 block font-medium text-foreground">{t("rptSecNeedsIncidents")}</span>}
                  </span>
                </span>
              </label>
            ))}
          </div>
        </section>

        {/* Липкий низ: ошибка → кнопка → строка словами. У <main> оболочки pb-20 — место под
            плавающую плашку установки и кнопку ассистента; sticky этот отступ соблюдает, и
            панель стоит над ними, а не под ними. Меняется pb-20 в app-shell.tsx — меняй и тень. Чтобы в 80 px под панелью не просвечивал
            список, тень той же заливки закрывает зазор до края экрана. На ПК у <main>
            lg:pb-28 (7rem) — тень там lg:7rem; те же пары в employee-dossier-form,
            fuel-export-form и headcount-export-form.
            Заливка — bg-[var(--card)], а не bg-card: стили liquid / liquid_black перекрашивают
            .bg-card в полупрозрачное стекло (globals.css), и поля формы просвечивали сквозь
            кнопку посреди прокрутки (живой прогон 15.09). Сам --card во всех стилях непрозрачный. */}
        <div className="sticky bottom-0 z-10 -mx-4 border-t border-border bg-[var(--card)] px-4 pb-3 pt-3 shadow-[0_5rem_0_0_var(--card)] lg:shadow-[0_7rem_0_0_var(--card)]">
          <div role="status" aria-live="polite">
            {error && <p className="mb-2 rounded-xl bg-danger/10 px-3 py-2 text-sm text-danger">{error}</p>}
          </div>
          <Button type="button" className="w-full" loading={building} disabled={!downloadable} onClick={download}>
            {building ? t("rptBuilding") : format === "pdf" ? t("rptDownloadPdf") : t("rptDownloadXlsx")}
          </Button>
          <p className="mt-2 text-center text-xs text-muted-foreground">{!vehicleId ? t("rptPickVehicle") : issue === "missing" ? t(PERIOD_ISSUE_KEY.missing) : line}</p>
        </div>
      </div>
    </FocusScreen>
  );
}
