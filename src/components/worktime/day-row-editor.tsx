"use client";

// Одна строка ввода дня (спек 2026-10-08 § 3.1): Datum · Stunden · Code, у SA/SU —
// ещё часы отсутствия. Рядом с полем — распознанное значение («= 8:30»); неоднозначное
// («8,3» — 8:18 или 8:30) — выбор из вариантов, пока не выбран, строка не сохраняется.
// Сохранение — при уходе со строки (layout "row") или кнопкой (layout "single",
// всплывающий редактор таблицы месяца). Ошибка — строка красная, набранное не теряется.
//
// Виртуальный день (§ 3.2, source "kepwise": K/U/UU/F/X из отпусков, больничных,
// праздников) выглядит так же, с бейджем «aus KEPwise». Он не хранится: часы, набранные
// поверх него, сохраняются обычным днём (в K/F — с тем же кодом), а убрать его здесь
// нельзя — правда об отпуске в «Отпусках».
//
// Клавиатура: Tab по полям, Enter — следующая строка (onNext), Esc — вернуть как было.
// Первое поле строки имеет id `d-<дата>`: на него ведёт ссылка из клетки таблицы
// (`/worktime/<id>?month=…#d-<дата>`), а Enter предыдущей строки ставит туда фокус.
import { useRef, useState, type ReactNode } from "react";
import { useI18n } from "@/lib/i18n/context";
import { FindingsText } from "./findings-text";
import type { Finding, KepwiseAbsence } from "@/lib/worktime/checks";
import {
  DAY_CODES,
  EMPTY_DRAFT,
  codeHasAbsent,
  copyDraft,
  draftFrom,
  draftWithHours,
  readDraft,
  sameDay,
  shouldResync,
  type DayDraft,
  type DraftField,
  type FieldState,
} from "@/lib/worktime/day-input";
import type { DayEntry, DayRecord } from "@/lib/worktime/model";
import { formatMinutes } from "@/lib/worktime/parse";
import { blurReturnFocus } from "@/lib/worktime/focus-target";
import type { WriteResult } from "./use-worktime-write";

export type DaySave = DayEntry | { date: string; clear: true };

/** Сетка строки на ПК: день · часы · код · часы отсутствия (у SA/SU) · действия. Шапка списка дней берёт ту же. */
export const DAY_GRID =
  "lg:grid lg:grid-cols-[6rem_minmax(0,8rem)_minmax(0,11rem)_minmax(0,8rem)_minmax(0,1fr)] lg:items-start lg:gap-1.5";

const CODE_MEANING: Record<string, string> = {
  K: "wtCodeK",
  U: "wtCodeU",
  UU: "wtCodeUU",
  F: "wtCodeF",
  SA: "wtCodeSA",
  SU: "wtCodeSU",
  WE: "wtCodeWE",
  FREI: "wtCodeFREI",
  X: "wtCodeHidden",
};

const KW_ABSENCE_KEY: Record<KepwiseAbsence, string> = {
  vacation: "wtKwVacation",
  sick: "wtKwSick",
  unpaid: "wtKwUnpaid",
  parental: "wtKwParental",
  other: "wtKwOther",
  // Больничный под маской провайдера: что именно — не говорим.
  hidden: "wtKwOther",
};

const inputClass = (bad: boolean) =>
  `min-h-11 w-full rounded-lg border bg-card px-2 text-base tabular-nums outline-none ring-blue-500 focus:ring-2 disabled:opacity-60 lg:min-h-9 lg:text-sm ${
    bad ? "border-danger" : "border-border"
  }`;

export interface DayRowEditorProps {
  date: string;
  /** Сохранённый или виртуальный (source "kepwise") день; undefined — пусто. */
  entry: DayRecord | undefined;
  /**
   * Записать день (или стереть). Результат — как у useWorktimeWrite.run.
   * `returnFocus` — куда вернуть фокус после окна причины (запись из blur).
   */
  onSave: (day: DaySave, returnFocus?: HTMLElement | null) => Promise<WriteResult<unknown>>;
  disabled?: boolean;
  /** «Пн 02.02.» — подпись строки. */
  label: string;
  /** Выходной или праздник — строка затенена. */
  off?: boolean;
  /** Название праздника земли. */
  holiday?: string;
  /** Одобренное отсутствие в KEPwise на эту дату. */
  kepwiseAbsence?: KepwiseAbsence;
  /**
   * Может править отпуска и больничные (`hr` или `scheduling` на запись, не поддержка): подсказка
   * у дня «aus KEPwise» — «правится в Urlaub/Krank», а не «вносит отдел кадров».
   */
  canEditAbsences?: boolean;
  findings?: readonly Finding[];
  /** Источник «Как вчера»; null — копировать нечего. */
  prev?: DayRecord | null;
  layout?: "row" | "single";
  /** Enter: перейти к следующей строке. */
  onNext?: () => void;
  /** layout "single": сохранено или отменено. */
  onDone?: () => void;
}

export function DayRowEditor({
  date,
  entry,
  onSave,
  disabled = false,
  label,
  off = false,
  holiday,
  kepwiseAbsence,
  canEditAbsences = false,
  findings = [],
  prev = null,
  layout = "row",
  onNext,
  onDone,
}: DayRowEditorProps) {
  const { t, tError, tf, locale } = useI18n();
  const virtual = entry?.source === "kepwise" ? entry : null;
  /** Что лежит в базе: у виртуального дня строки нет. */
  const stored = virtual ? null : (entry ?? null);
  const saved = draftFrom(entry);
  const [draft, setDraft] = useState<DayDraft>(saved);
  const [choices, setChoices] = useState<Partial<Record<DraftField, number>>>({});
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  /** Окно причины закрыли без причины: строка не записана, повтор — при следующем уходе или Enter. */
  const [needReason, setNeedReason] = useState(false);
  const [focused, setFocused] = useState(false);
  /** День с сервера, с которым черновик сверен в последний раз. */
  const [synced, setSynced] = useState<DayRecord | null>(entry ?? null);
  const busy = useRef(false);

  // Сервер прислал другой день (запись этой строки легла, правка в соседней вкладке,
  // отмена пакета, поправили отпуск). Пока человек в строке или в ней несохранённое —
  // не трогаем: набранное не теряется. Иначе — черновик из пришедшего дня (правило —
  // shouldResync: часы поверх отпуска, стёртый день поверх отпуска).
  if (!sameDay(synced, entry ?? null) && !focused && !saving) {
    if (shouldResync(date, draft, choices, synced, entry ?? null)) {
      setDraft(draftFrom(entry));
      setChoices({});
      setTried(false);
      setNeedReason(false);
    }
    setSynced(entry ?? null);
  }

  const parsed = readDraft(date, draft, virtual, choices);
  const masked = entry?.code === "X";
  const hoursLocked = masked || draft.code === "X";
  const single = layout === "single";

  const set = (field: DraftField, value: string) => {
    // Часы поверх виртуальной K/U/UU снимают код — селект показывает то, что сохранится.
    setDraft((d) => (field === "hours" ? draftWithHours(d, value, virtual) : { ...d, [field]: value }));
    setChoices((c) => ({ ...c, [field]: undefined }));
    setServerError(null);
    setNeedReason(false);
  };

  /** Сбросить черновик к дню с сервера. */
  const reset = () => {
    setDraft(saved);
    setChoices({});
    setTried(false);
    setServerError(null);
    setNeedReason(false);
  };

  /** Записать черновик. true — записано или записывать нечего. */
  const commit = async (d: DayDraft = draft, ch = choices, returnFocus?: HTMLElement | null): Promise<boolean> => {
    if (disabled || busy.current) return false;
    const r = readDraft(date, d, virtual, ch);
    setTried(true);
    if (r.error) return false;
    // Ничего не поменялось — или пусто поверх виртуального дня: стирать нечего,
    // виртуальный день живёт в «Отпусках»/календаре, черновик возвращается к нему.
    if (sameDay(r.entry, entry ?? null) || (r.entry === null && stored === null)) {
      if (r.entry === null && virtual) setDraft(saved);
      setTried(false);
      setNeedReason(false);
      return true;
    }
    busy.current = true;
    setSaving(true);
    setServerError(null);
    const res = await onSave(r.entry ?? { date, clear: true }, returnFocus);
    busy.current = false;
    setSaving(false);
    if (res.ok) {
      setTried(false);
      setNeedReason(false);
      return true;
    }
    if ("error" in res) setServerError(res.error);
    else setNeedReason(true);
    return false;
  };

  const localError = tried ? parsed.error : null;
  const bad = Boolean(localError || serverError);
  const pending = !bad && needReason;

  const onKeyDown = (e: React.KeyboardEvent) => {
    const el = e.target as HTMLElement;
    if (e.key === "Escape" && !single) {
      reset();
      return;
    }
    if (e.key !== "Enter" || el.tagName === "BUTTON") return;
    e.preventDefault();
    // Своя проверка — до перехода: строка с ошибкой не отпускает фокус.
    if (parsed.error) {
      setTried(true);
      return;
    }
    if (!single && onNext) onNext();
    else void commit().then((ok) => ok && onDone?.());
  };

  const fieldHint = (field: DraftField, s: FieldState, raw: string, rawSaved: string): ReactNode => {
    if (s.status === "invalid") return <span className="text-danger">{t("wtHintUnreadable")}</span>;
    if (s.status === "ambiguous") {
      return (
        <span className="flex flex-wrap items-center gap-1">
          <span className="text-warning">{t("wtPickOne")}</span>
          {s.options.map((v) => (
            <button
              key={v}
              type="button"
              tabIndex={-1}
              // Фокус остаётся в строке: кнопка исчезает после выбора, и фокус на ней
              // пропал бы без blur — строка не сохранилась бы при уходе.
              onMouseDown={(e) => e.preventDefault()}
              disabled={disabled}
              onClick={() => setChoices((c) => ({ ...c, [field]: v }))}
              className="rounded-md border border-warning/60 px-1.5 py-0.5 font-medium text-foreground hover:bg-warning/10"
            >
              {formatMinutes(v)}
            </button>
          ))}
        </span>
      );
    }
    if (s.status === "ok" && raw.trim() !== rawSaved.trim() && typeof s.value === "number") {
      return <span className="text-muted-foreground">= {formatMinutes(s.value)}</span>;
    }
    return null;
  };

  /** `captionAlways` — подпись видна и на ПК (у поля нет своей подписи в шапке). */
  const hoursField = (field: DraftField, labelKey: string, captionAlways = false) => {
    const s = parsed.fields[field];
    const first = field === "hours";
    return (
      <div className="min-w-0">
        <span
          className={`block text-[11px] text-muted-foreground ${captionAlways || single ? "" : "lg:sr-only"}`}
          aria-hidden="true"
        >
          {t(labelKey)}
        </span>
        <input
          id={first ? `d-${date}` : undefined}
          autoFocus={single && first}
          value={draft[field]}
          onChange={(e) => set(field, e.target.value)}
          // Скрытый больничный (X) у провайдера часов не несёт, как K: сервер ответит code_with_hours.
          disabled={disabled || (first && hoursLocked)}
          inputMode="decimal"
          autoComplete="off"
          enterKeyHint="next"
          aria-label={`${label} — ${t(labelKey)}`}
          aria-invalid={s.status === "invalid" || undefined}
          className={inputClass(
            s.status === "invalid" ||
              (tried && s.status === "ambiguous") ||
              (first && localError === "errWorktimeDurationTooLong"),
          )}
        />
        <div className="min-h-4 text-[11px] leading-tight lg:min-h-0">
          {fieldHint(field, s, draft[field], saved[field])}
        </div>
      </div>
    );
  };

  const codeField = (
    <div className="min-w-0">
      <span className={`block text-[11px] text-muted-foreground ${single ? "" : "lg:sr-only"}`} aria-hidden="true">
        {t("wtFieldCode")}
      </span>
      <select
        value={draft.code}
        disabled={disabled}
        onChange={(e) => {
          const code = e.target.value;
          setDraft((d) => ({ ...d, code, absent: codeHasAbsent(code) ? d.absent : "" }));
          setChoices((c) => ({ ...c, absent: undefined }));
          setServerError(null);
        }}
        aria-label={`${label} — ${t("wtFieldCode")}`}
        className={inputClass(localError === "errWorktimeCodeWithHours")}
      >
        <option value="">—</option>
        {masked && <option value="X">{t("wtCodeHiddenOption")}</option>}
        {DAY_CODES.map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
      </select>
      <div className="min-h-4 truncate text-[11px] leading-tight text-muted-foreground lg:min-h-0">
        {draft.code ? t(CODE_MEANING[draft.code] ?? "wtCodeHidden") : null}
      </div>
    </div>
  );

  // Пустая ячейка тоже нужна: на ПК поля строки — колонки общей сетки.
  const absentField = codeHasAbsent(draft.code) ? hoursField("absent", "wtFieldAbsent", true) : <div aria-hidden="true" />;

  const actions = (
    <div className={`flex items-center gap-1 ${single ? "" : "lg:pt-0.5"}`}>
      {prev && (
        <button
          type="button"
          disabled={disabled || saving}
          onClick={() => {
            const d = copyDraft(prev);
            setDraft(d);
            setChoices({});
            if (!single) void commit(d, {});
          }}
          title={tf("wtLikeYesterdayFrom", { date: `${prev.date.slice(8, 10)}.${prev.date.slice(5, 7)}.` })}
          className="min-h-9 whitespace-nowrap rounded-md px-1.5 text-[11px] font-medium text-accent hover:bg-muted disabled:opacity-40"
        >
          {t("wtLikeYesterday")}
        </button>
      )}
      {/* Стереть можно сохранённое; у виртуального дня — только набранное поверх него. */}
      {(stored || (virtual ? !sameDay(parsed.entry, virtual) : Object.values(draft).some((v) => v !== ""))) && (
        <button
          type="button"
          disabled={disabled || saving}
          onClick={() => {
            if (!stored) {
              reset();
              return;
            }
            setDraft(EMPTY_DRAFT);
            setChoices({});
            if (!single) void commit(EMPTY_DRAFT, {});
          }}
          title={t("wtClearDay")}
          aria-label={`${label} — ${t("wtClearDay")}`}
          className="min-h-9 whitespace-nowrap rounded-md px-1.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-danger disabled:opacity-40"
        >
          {t("wtClearDayShort")}
        </button>
      )}
      {saving && <span className="px-1 text-xs text-muted-foreground">…</span>}
    </div>
  );

  // Праздник земли — не отпуск и не больничный: править его негде, работу в этот день вносят часами.
  const fromKepwiseHint = t(
    virtual?.code === "F" ? "wtFromKepwiseHolidayHint" : canEditAbsences ? "wtFromKepwiseHintHr" : "wtFromKepwiseHintNoHr",
  );

  const badges = (
    <span className="flex flex-wrap items-center gap-1 text-[10px] leading-tight">
      {holiday ? <span className="rounded bg-muted px-1 text-muted-foreground">{holiday}</span> : null}
      {virtual ? (
        <span title={fromKepwiseHint} className="cursor-help rounded bg-accent/10 px-1 text-accent">
          {t("wtFromKepwise")}
          <span className="sr-only"> — {fromKepwiseHint}</span>
        </span>
      ) : null}
      {entry && !entry.confirmed ? (
        <span className="rounded border border-dashed border-warning px-1 text-warning">{t("wtTemplateBadge")}</span>
      ) : null}
      {entry?.edited ? <span className="text-accent">{t("wtEdited")}</span> : null}
      {/* У виртуального дня отсутствие уже названо кодом и бейджем «aus KEPwise». */}
      {kepwiseAbsence && !virtual ? <span className="rounded bg-muted px-1">{t(KW_ABSENCE_KEY[kepwiseAbsence])}</span> : null}
    </span>
  );

  const errorText = serverError ? tError(serverError) : localError ? t(localError) : null;

  return (
    <div
      role="group"
      aria-label={label}
      onKeyDown={onKeyDown}
      onFocus={() => setFocused(true)}
      onBlur={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        setFocused(false);
        if (single || disabled) return;
        // Окно причины откроется уже без активного поля — цель фокуса берём из blur.
        void commit(draft, choices, blurReturnFocus(e.relatedTarget, e.currentTarget));
      }}
      className={`group rounded-xl p-2 ${single ? "" : DAY_GRID} lg:px-1.5 lg:py-1 ${
        bad
          ? "bg-danger/10 ring-1 ring-danger/50"
          : pending
            ? "bg-warning/10 ring-1 ring-warning/60"
            : off
              ? "bg-muted/50"
              : ""
      }`}
    >
      <div className={`flex items-start justify-between gap-2 ${single ? "" : "lg:block"}`}>
        <div className="min-w-0">
          <p className={`text-sm font-medium tabular-nums ${off ? "text-muted-foreground" : ""}`}>{label}</p>
          {badges}
        </div>
        {!single && <div className="lg:hidden">{actions}</div>}
      </div>

      <div className={`mt-1 grid grid-cols-3 gap-1.5 ${single ? "" : "lg:contents"}`}>
        {hoursField("hours", "wtColHoursDay")}
        {codeField}
        {absentField}
      </div>

      {!single && <div className="hidden lg:block">{actions}</div>}

      {(errorText || pending || findings.length > 0 || (single && virtual)) && (
        <div className="mt-1 space-y-1 lg:col-span-full lg:mt-0">
          {errorText ? (
            <p role="alert" className="text-xs font-medium text-danger">
              {errorText}
            </p>
          ) : null}
          {pending ? (
            <p role="status" className="text-xs font-medium text-warning">
              {t("wtRowNeedsReason")}
            </p>
          ) : null}
          {/* Во всплывающем окне подсказку не прячем в title: на телефоне его не увидеть. */}
          {single && virtual ? <p className="text-xs text-muted-foreground">{fromKepwiseHint}</p> : null}
          <FindingsText findings={findings} locale={locale} compact />
        </div>
      )}

      {single && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          {actions}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => onDone?.()}
              className="min-h-11 rounded-lg border border-border px-3 text-sm text-muted-foreground hover:bg-muted"
            >
              {t("cancel")}
            </button>
            <button
              type="button"
              disabled={disabled || saving}
              onClick={() => void commit().then((ok) => ok && onDone?.())}
              className="min-h-11 rounded-lg bg-accent px-3 text-sm font-medium text-accent-foreground hover:opacity-90 disabled:opacity-50"
            >
              {saving ? "…" : t("save")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
