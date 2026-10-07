"use client";

// Одна строка ввода дня (§ 6.2 спека): Beginn · Pause · Ende · Код · Dauer ·
// aufgezeichnet am. Рядом с полем — распознанное значение («= 05:00», «= 60 мин»);
// неоднозначное («0,5» в паузе) — выбор из вариантов, пока не выбран, строка не
// сохраняется. Сохранение — при уходе со строки (layout "row") или кнопкой
// (layout "single", всплывающий редактор таблицы месяца). Ошибка — строка красная,
// набранное не теряется.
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
  readDraft,
  sameDay,
  type DayDraft,
  type DraftField,
  type FieldState,
} from "@/lib/worktime/day-input";
import type { DayEntry, DayRecord } from "@/lib/worktime/model";
import { formatMinutes } from "@/lib/worktime/parse";
import { blurReturnFocus } from "@/lib/worktime/focus-target";
import type { WriteResult } from "./use-worktime-write";

export type DaySave = DayEntry | { date: string; clear: true };

/** Сетка строки на ПК; шапка списка дней берёт ту же. */
export const DAY_GRID =
  "lg:grid lg:grid-cols-[4.75rem_repeat(6,minmax(0,1fr))_3.25rem_5.5rem] lg:items-start lg:gap-1.5";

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
  other: "wtKwOther",
};

const inputClass = (bad: boolean) =>
  `min-h-11 w-full rounded-lg border bg-card px-2 text-base tabular-nums outline-none ring-blue-500 focus:ring-2 disabled:opacity-60 lg:min-h-9 lg:text-sm ${
    bad ? "border-danger" : "border-border"
  }`;

export interface DayRowEditorProps {
  date: string;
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
  findings = [],
  prev = null,
  layout = "row",
  onNext,
  onDone,
}: DayRowEditorProps) {
  const { t, tf, tError, locale } = useI18n();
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
  const [synced, setSynced] = useState<DayEntry | null>(entry ?? null);
  const busy = useRef(false);

  // Сервер прислал другой день (запись этой строки легла, правка в соседней вкладке,
  // отмена пакета). Пока человек в строке или в ней несохранённое — не трогаем:
  // набранное не теряется. Иначе — черновик из пришедшего дня.
  if (!sameDay(synced, entry ?? null) && !focused && !saving) {
    const current = readDraft(date, draft, choices).entry;
    if (sameDay(current, synced) || sameDay(current, entry ?? null)) {
      setDraft(draftFrom(entry));
      setChoices({});
      setTried(false);
      setNeedReason(false);
    }
    setSynced(entry ?? null);
  }

  const parsed = readDraft(date, draft, choices);
  const masked = entry?.code === "X";
  const single = layout === "single";

  const set = (field: keyof DayDraft, value: string) => {
    setDraft((d) => ({ ...d, [field]: value }));
    if (field !== "code" && field !== "recorded") setChoices((c) => ({ ...c, [field]: undefined }));
    setServerError(null);
    setNeedReason(false);
  };

  /** Записать черновик. true — записано или записывать нечего. */
  const commit = async (d: DayDraft = draft, ch = choices, returnFocus?: HTMLElement | null): Promise<boolean> => {
    if (disabled || busy.current) return false;
    const r = readDraft(date, d, ch);
    setTried(true);
    if (r.error) return false;
    if (sameDay(r.entry, entry ?? null)) {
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
  /** Одна дата записи: подсказка видна сразу, до попытки сохранить (строка всё равно не уйдёт). */
  const recordedOnlyHint = !tried && parsed.error === "wtRecordedOnly";
  const bad = Boolean(localError || serverError);
  const pending = !bad && needReason;

  const onKeyDown = (e: React.KeyboardEvent) => {
    const el = e.target as HTMLElement;
    if (e.key === "Escape" && !single) {
      setDraft(saved);
      setChoices({});
      setTried(false);
      setServerError(null);
      setNeedReason(false);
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
    if (s.status === "invalid") {
      return <span className="text-danger">{s.hint === "24" ? t("wtHint2400") : t("wtHintUnreadable")}</span>;
    }
    if (s.status === "ambiguous") {
      const fmt = (v: number) => (field === "pause" ? tf("wtPauseMin", { n: v }) : formatMinutes(v));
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
              {fmt(v)}
            </button>
          ))}
        </span>
      );
    }
    if (s.status === "ok" && raw.trim() !== rawSaved.trim()) {
      const v = s.value;
      const text = typeof v === "string" ? v : field === "pause" ? tf("wtPauseMin", { n: v }) : formatMinutes(v);
      return <span className="text-muted-foreground">= {text}</span>;
    }
    return null;
  };

  const timeField = (field: "start" | "pause" | "end", labelKey: string) => {
    const s = parsed.fields[field];
    const id = field === "start" ? `d-${date}` : undefined;
    return (
      <div className="min-w-0">
        <span className={`block text-[11px] text-muted-foreground ${single ? "" : "lg:sr-only"}`} aria-hidden="true">
          {t(labelKey)}
        </span>
        <input
          id={id}
          autoFocus={single && field === "start"}
          value={draft[field]}
          onChange={(e) => set(field, e.target.value)}
          disabled={disabled}
          inputMode="decimal"
          autoComplete="off"
          enterKeyHint="next"
          aria-label={`${label} — ${t(labelKey)}`}
          aria-invalid={s.status === "invalid" || undefined}
          className={inputClass(s.status === "invalid" || (tried && s.status === "ambiguous"))}
        />
        <div className="min-h-4 text-[11px] leading-tight lg:min-h-0">
          {fieldHint(field, s, draft[field], saved[field])}
        </div>
      </div>
    );
  };

  /** `captionAlways` — подпись видна и на ПК (у поля нет своей колонки в шапке). */
  const durationField = (field: "dauer" | "absent", labelKey: string, captionAlways = false) => {
    const s = parsed.fields[field];
    return (
      <div className="min-w-0">
        <span className={`block text-[11px] text-muted-foreground ${captionAlways || single ? "" : "lg:sr-only"}`} aria-hidden="true">
          {t(labelKey)}
        </span>
        <input
          value={draft[field]}
          onChange={(e) => set(field, e.target.value)}
          disabled={disabled}
          inputMode="decimal"
          autoComplete="off"
          aria-label={`${label} — ${t(labelKey)}`}
          aria-invalid={s.status === "invalid" || undefined}
          className={inputClass(s.status === "invalid" || (tried && s.status === "ambiguous"))}
        />
        <div className="min-h-4 text-[11px] leading-tight lg:min-h-0">{fieldHint(field, s, draft[field], saved[field])}</div>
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
            setServerError(null);
          }}
          aria-label={`${label} — ${t("wtFieldCode")}`}
          className={inputClass(false)}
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
      {codeHasAbsent(draft.code) && durationField("absent", "wtFieldAbsent", true)}
    </div>
  );

  const hours =
    parsed.netMinutes !== null && parsed.netMinutes >= 0
      ? formatMinutes(parsed.netMinutes)
      : draft.code
        ? draft.code === "X"
          ? "·"
          : draft.code
        : "—";

  // Dauer и дата записи на телефоне — по фокусу строки (или если заполнены):
  // 31 строка по шесть полей не помещается в палец.
  const extraShown = draft.dauer !== "" || draft.recorded !== "" || single;

  const actions = (
    <div className={`flex items-center gap-1 ${single ? "" : "lg:flex-col lg:items-start lg:gap-0"}`}>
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
          className="min-h-9 whitespace-nowrap rounded-md px-1.5 text-[11px] font-medium text-accent hover:bg-muted disabled:opacity-40 lg:min-h-0 lg:py-0.5"
        >
          {t("wtLikeYesterday")}
        </button>
      )}
      {(entry || Object.values(draft).some((v) => v !== "")) && (
        <button
          type="button"
          disabled={disabled || saving}
          onClick={() => {
            setDraft(EMPTY_DRAFT);
            setChoices({});
            if (!single) void commit(EMPTY_DRAFT, {});
          }}
          title={t("wtClearDay")}
          aria-label={`${label} — ${t("wtClearDay")}`}
          className="min-h-9 whitespace-nowrap rounded-md px-1.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-danger disabled:opacity-40 lg:min-h-0 lg:py-0.5"
        >
          {t("wtClearDayShort")}
        </button>
      )}
    </div>
  );

  const badges = (
    <span className="flex flex-wrap items-center gap-1 text-[10px] leading-tight">
      {holiday ? <span className="rounded bg-muted px-1 text-muted-foreground">{holiday}</span> : null}
      {entry && !entry.confirmed ? (
        <span className="rounded border border-dashed border-warning px-1 text-warning">{t("wtTemplateBadge")}</span>
      ) : null}
      {entry?.edited ? <span className="text-accent">{t("wtEdited")}</span> : null}
      {kepwiseAbsence ? <span className="rounded bg-muted px-1">{t(KW_ABSENCE_KEY[kepwiseAbsence])}</span> : null}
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
        <div className={`flex items-center gap-1 ${single ? "" : "lg:hidden"}`}>
          <span className="text-sm font-semibold tabular-nums">{saving ? "…" : hours}</span>
          {!single && actions}
        </div>
      </div>

      <div className={`mt-1 grid grid-cols-4 gap-1.5 ${single ? "" : "lg:contents"}`}>
        {timeField("start", "wtFieldStart")}
        {timeField("pause", "wtFieldPause")}
        {timeField("end", "wtFieldEnd")}
        {codeField}
      </div>

      <div
        className={`mt-1 grid-cols-2 gap-1.5 ${single ? "grid" : "lg:contents"} ${
          extraShown ? "grid" : "hidden max-lg:group-focus-within:grid"
        }`}
      >
        {durationField("dauer", "wtFieldDauer")}
        <div className="min-w-0">
          <span className={`block text-[11px] text-muted-foreground ${single ? "" : "lg:sr-only"}`} aria-hidden="true">
            {t("wtFieldRecorded")}
          </span>
          <input
            type="date"
            value={draft.recorded}
            onChange={(e) => set("recorded", e.target.value)}
            disabled={disabled}
            aria-label={`${label} — ${t("wtFieldRecorded")}`}
            className={inputClass(false)}
          />
        </div>
      </div>

      {!single && (
        <>
          <p className="hidden pt-2 text-right text-sm font-semibold tabular-nums lg:block">{saving ? "…" : hours}</p>
          <div className="hidden pt-0.5 lg:block">{actions}</div>
        </>
      )}

      {(errorText || pending || recordedOnlyHint || findings.length > 0) && (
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
          {recordedOnlyHint && !errorText ? (
            <p role="status" className="text-xs font-medium text-warning">
              {t("wtRecordedOnly")}
            </p>
          ) : null}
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
