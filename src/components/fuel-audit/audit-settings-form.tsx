"use client";

// Пороги правил аудита: у каждого поля подпись, умолчание рядом и своя ошибка.
//
// ПОЧЕМУ ОШИБКА СТОИТ У ПОЛЯ. Действие возвращает код по КОНКРЕТНОМУ полю
// (`auditErrCorridor`, `auditErrWindow`…), и общий «Ошибка» вверху формы заставил бы
// человека править четырнадцать порогов наугад. Неизвестный код — единственный случай,
// когда сообщение общее.
//
// РАБОЧЕЕ ОКНО НОЧНЫМ НЕ БЫВАЕТ: база требует `a6_from < a6_to` (158), то есть окно
// «22:00–06:00» невозможно по устройству, а не по недосмотру. Поэтому такого выбора здесь
// нет вовсе, а «круглосуточно» — это 00:00–23:59: 00:00–00:00 база отвергнет.
//
// Числа держим строками: в немецкой раскладке дробь набирают запятой, а <input
// type="number"> такое значение в части браузеров молча отбрасывает. Запятую понимает и
// сервер (тот же разбор в saveAuditSettings).
import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { interpolate } from "@/lib/i18n/interpolate";
import { errorCode } from "@/lib/i18n/action-errors";
import { saveAuditSettings, type AuditSettingsInput } from "@/lib/actions/fuel-audit";
import { DEFAULT_AUDIT_SETTINGS, type AuditSettings } from "@/lib/fuel-audit/audit-settings";
import { dayShort } from "@/lib/tourenplanung/format";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Label } from "@/components/ui/input";

/**
 * Код ошибки действия → поле формы. Расхождение этой карты с действием видно сразу:
 * ошибка встанет общим сообщением внизу, а не у поля.
 */
const ERROR_FIELD: Record<string, string> = {
  auditErrA1Hours: "a1Hours",
  auditErrTankPercent: "tankPercent",
  auditErrMinLiters: "minLiters",
  auditErrWindow: "window",
  auditErrWorkDays: "workDays",
  auditErrCorridor: "corridor",
  auditErrNormTolerance: "normTolerance",
  auditErrMinInterval: "minInterval",
  auditErrKmTolerance: "kmTolerance",
  auditErrGroupSize: "groupSize",
  auditErrWeights: "weights",
  auditErrStartMonth: "startMonth",
};

/**
 * Неделя с понедельника по воскресенье (ISO 1…7) — как в настройках и в Postgres.
 * Названия дней берём у Intl, как вся доска туров: отдельных ключей на дни недели в
 * словаре нет, и заводить семь новых ради подписи чекбокса незачем.
 */
const WEEK_ANCHOR = ["2026-09-21", "2026-09-22", "2026-09-23", "2026-09-24", "2026-09-25", "2026-09-26", "2026-09-27"];

/** Значение в поле: у немецкой локали дробь запятой, у английской точкой. */
function decimalText(n: number, locale: string): string {
  return locale === "en" ? String(n) : String(n).replace(".", ",");
}

type FormState = {
  a1Hours: string;
  tankPercent: string;
  minLiters: string;
  from: string;
  to: string;
  workDays: number[];
  corridorMin: string;
  corridorMax: string;
  normTolerance: string;
  pMinDays: string;
  pMinKm: string;
  kmTolerance: string;
  groupSize: string;
  weightHard: string;
  weightSoft: string;
  weightInfo: string;
  startMonth: string;
  reconcileInvoices: boolean;
};

function toForm(s: AuditSettings, locale: string): FormState {
  return {
    a1Hours: String(s.a1Hours),
    tankPercent: String(s.a2TankPercent),
    minLiters: decimalText(s.a3MinLiters, locale),
    from: s.a6From,
    to: s.a6To,
    workDays: [...s.workDays],
    corridorMin: decimalText(s.plausibleMin, locale),
    corridorMax: decimalText(s.plausibleMax, locale),
    normTolerance: String(s.normTolerancePercent),
    pMinDays: String(s.pMinDays),
    pMinKm: String(s.pMinKm),
    kmTolerance: String(s.kmTolerancePercent),
    groupSize: String(s.groupMinSize),
    weightHard: decimalText(s.ruleWeights.hard, locale),
    weightSoft: decimalText(s.ruleWeights.soft, locale),
    weightInfo: decimalText(s.ruleWeights.info, locale),
    startMonth: s.auditStartMonth ?? "",
    reconcileInvoices: s.reconcileInvoices,
  };
}

function toInput(f: FormState): AuditSettingsInput {
  return {
    a1Hours: f.a1Hours,
    a2TankPercent: f.tankPercent,
    a3MinLiters: f.minLiters,
    a6From: f.from,
    a6To: f.to,
    workDays: f.workDays,
    plausibleMin: f.corridorMin,
    plausibleMax: f.corridorMax,
    normTolerancePercent: f.normTolerance,
    pMinDays: f.pMinDays,
    pMinKm: f.pMinKm,
    kmTolerancePercent: f.kmTolerance,
    groupMinSize: f.groupSize,
    ruleWeights: { hard: f.weightHard, soft: f.weightSoft, info: f.weightInfo },
    auditStartMonth: f.startMonth,
    reconcileInvoices: f.reconcileInvoices,
  };
}

export function AuditSettingsForm({ settings }: { settings: AuditSettings }) {
  const { t, tError, locale } = useI18n();
  const router = useRouter();
  const uid = useId();
  const [pending, run] = useGuardedSubmit();
  const [form, setForm] = useState<FormState>(() => toForm(settings, locale));
  const [error, setError] = useState<string | null>(null);
  const [field, setField] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const submit = (input: AuditSettingsInput) =>
    run(async () => {
      setError(null);
      setField(null);
      setSaved(false);
      try {
        const r = await saveAuditSettings(input);
        if (!r.ok) {
          // У размера группы минимум не круглое «2», а шесть: на меньшей выборке граница
          // Тьюки совпадает с самой прожорливой машиной, и правило не сработает никогда.
          // Подставляем число из умолчаний, чтобы подсказка не отстала от порога, если
          // его однажды поменяют.
          const text = tError(r.error);
          setError(
            r.error === "auditErrGroupSize"
              ? interpolate(text, { min: DEFAULT_AUDIT_SETTINGS.groupMinSize })
              : text,
          );
          setField(r.error ? (ERROR_FIELD[r.error] ?? null) : null);
          return;
        }
        setSaved(true);
        router.refresh();
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });

  const reset = () => {
    // Сброс — это сохранение умолчаний, а не удаление строки: различать «ещё не
    // настраивали» и «сбросили» пересчёт не умеет (решение 20).
    // Сбрасываем только пороги: начало аудита и «счета сверяем» — не пороги правил.
    const next = {
      ...toForm(DEFAULT_AUDIT_SETTINGS, locale),
      startMonth: form.startMonth,
      reconcileInvoices: form.reconcileInvoices,
    };
    setForm(next);
    submit(toInput(next));
  };

  const toggleDay = (day: number) =>
    setForm((prev) => ({
      ...prev,
      workDays: prev.workDays.includes(day)
        ? prev.workDays.filter((d) => d !== day)
        : [...prev.workDays, day].sort((a, b) => a - b),
    }));

  const defaultHint = (value: string | number) => (
    <p className="mt-0.5 text-[11px] text-muted-foreground">
      {interpolate(t("auditDefaultIs"), { v: String(value) })}
    </p>
  );

  const fieldError = (name: string) =>
    field === name && error ? (
      <p role="alert" className="mt-0.5 text-xs text-danger">
        {error}
      </p>
    ) : null;

  const numberField = (
    name: keyof FormState,
    errorName: string,
    labelKey: string,
    fallback: string | number,
  ) => (
    <div>
      <Label htmlFor={`${uid}-${name}`}>{t(labelKey)}</Label>
      <Input
        id={`${uid}-${name}`}
        inputMode="decimal"
        value={form[name] as string}
        onChange={(e) => set(name, e.target.value as FormState[typeof name])}
        className="tabular-nums"
        required
      />
      {defaultHint(fallback)}
      {fieldError(errorName)}
    </div>
  );

  const d = DEFAULT_AUDIT_SETTINGS;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit(toInput(form));
      }}
      className="space-y-4 rounded-2xl bg-card p-4 shadow-sm"
    >
      <div className="grid gap-3 sm:grid-cols-2">
        {numberField("a1Hours", "a1Hours", "auditFieldA1Hours", d.a1Hours)}
        {numberField("tankPercent", "tankPercent", "auditFieldTankPercent", d.a2TankPercent)}
        {numberField("minLiters", "minLiters", "auditFieldMinLiters", d.a3MinLiters)}
        {numberField("normTolerance", "normTolerance", "auditFieldNormTolerance", d.normTolerancePercent)}
      </div>

      <div>
        <Label htmlFor={`${uid}-from`}>{t("auditFieldWindow")}</Label>
        <div className="grid grid-cols-2 gap-2">
          <Input
            id={`${uid}-from`}
            type="time"
            value={form.from}
            onChange={(e) => e.target.value && set("from", e.target.value)}
            required
          />
          <Input
            id={`${uid}-to`}
            type="time"
            value={form.to}
            onChange={(e) => e.target.value && set("to", e.target.value)}
            aria-label={t("rptDateTo")}
            required
          />
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              set("from", "00:00");
              set("to", "23:59");
            }}
            disabled={pending}
            className="px-3 text-xs"
          >
            {t("auditFieldWindowAllDay")}
          </Button>
          <p className="text-[11px] text-muted-foreground">{t("auditFieldWindowHint")}</p>
        </div>
        {defaultHint(`${d.a6From}–${d.a6To}`)}
        {fieldError("window")}
      </div>

      <div>
        <Label>{t("auditFieldWorkDays")}</Label>
        <div className="flex flex-wrap gap-1.5">
          {WEEK_ANCHOR.map((iso, i) => {
            const day = i + 1;
            const active = form.workDays.includes(day);
            return (
              <button
                key={day}
                type="button"
                onClick={() => toggleDay(day)}
                aria-pressed={active}
                disabled={pending}
                className={`min-h-11 rounded-full border px-3 text-xs font-medium ${
                  active ? "border-accent bg-accent text-accent-foreground" : "border-border bg-card text-muted-foreground"
                }`}
              >
                {dayShort(iso, locale)}
              </button>
            );
          })}
        </div>
        <p className="mt-0.5 text-[11px] text-muted-foreground">{t("auditFieldWorkDaysHint")}</p>
        {fieldError("workDays")}
      </div>

      <div>
        <Label htmlFor={`${uid}-corridorMin`}>{t("auditFieldCorridor")}</Label>
        <div className="grid grid-cols-2 gap-2">
          <Input
            id={`${uid}-corridorMin`}
            inputMode="decimal"
            value={form.corridorMin}
            onChange={(e) => set("corridorMin", e.target.value)}
            className="tabular-nums"
            required
          />
          <Input
            id={`${uid}-corridorMax`}
            inputMode="decimal"
            value={form.corridorMax}
            onChange={(e) => set("corridorMax", e.target.value)}
            aria-label={t("auditFieldCorridorMax")}
            className="tabular-nums"
            required
          />
        </div>
        <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">{t("auditFieldCorridorHint")}</p>
        {defaultHint(`${d.plausibleMin}–${d.plausibleMax}`)}
        {fieldError("corridor")}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        {numberField("pMinDays", "minInterval", "auditFieldMinDays", d.pMinDays)}
        {numberField("pMinKm", "minInterval", "auditFieldMinKm", d.pMinKm)}
        {numberField("kmTolerance", "kmTolerance", "auditFieldKmTolerance", d.kmTolerancePercent)}
        {numberField("groupSize", "groupSize", "auditFieldGroupSize", d.groupMinSize)}
      </div>

      <div>
        <Label>{t("auditFieldWeights")}</Label>
        <div className="grid grid-cols-3 gap-2">
          <Input
            inputMode="decimal"
            value={form.weightHard}
            onChange={(e) => set("weightHard", e.target.value)}
            aria-label={t("auditSeverityHard")}
            className="tabular-nums"
            required
          />
          <Input
            inputMode="decimal"
            value={form.weightSoft}
            onChange={(e) => set("weightSoft", e.target.value)}
            aria-label={t("auditSeveritySoft")}
            className="tabular-nums"
            required
          />
          <Input
            inputMode="decimal"
            value={form.weightInfo}
            onChange={(e) => set("weightInfo", e.target.value)}
            aria-label={t("auditSeverityInfo")}
            className="tabular-nums"
            required
          />
        </div>
        <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">{t("auditFieldWeightsHint")}</p>
        {defaultHint(`${d.ruleWeights.hard} · ${d.ruleWeights.soft} · ${d.ruleWeights.info}`)}
        {fieldError("weights")}
      </div>

      <div>
        <Label htmlFor={`${uid}-startMonth`}>{t("auditFieldStartMonth")}</Label>
        <Input
          id={`${uid}-startMonth`}
          type="month"
          value={form.startMonth}
          onChange={(e) => set("startMonth", e.target.value)}
          disabled={pending}
        />
        <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">{t("auditFieldStartMonthHint")}</p>
        {fieldError("startMonth")}
      </div>

      <div>
        <Checkbox
          role="switch"
          checked={form.reconcileInvoices}
          onChange={(e) => set("reconcileInvoices", e.target.checked)}
          disabled={pending}
          label={t("auditFieldReconcile")}
        />
        <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">{t("auditFieldReconcileHint")}</p>
      </div>

      {/* Ошибка без известного поля — единственный случай общего сообщения. */}
      {error && !field && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {saved && (
        <p role="status" className="text-sm text-success">
          {t("auditSaved")}
        </p>
      )}
      <p className="text-xs leading-snug text-muted-foreground">{t("auditSaveRecomputeHint")}</p>

      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" onClick={reset} disabled={pending} className="shrink-0">
          {t("auditReset")}
        </Button>
        <Button type="submit" loading={pending} disabled={pending} className="flex-1 sm:flex-initial">
          {t("save")}
        </Button>
      </div>
    </form>
  );
}
