"use client";

// Своё поле даты вместо видимого `<input type="date">` (решение владельца 12.10).
// Стандартное поле подсказку «дд.мм.гггг» и формат берёт из языка БРАУЗЕРА, а не
// приложения: в немецком интерфейсе русский Chrome писал кириллицу, и словарём это не
// исправить. Здесь человек видит текст на языке KEPwise, а настоящий `type="date"`
// остаётся под ним невидимым: он по-прежнему несёт `name`, значение ISO и `onChange`
// (форме, server action и тестам ничего не меняется).
// Календарь по иконке — свой (`DatePicker`, 15.10): системный на iPhone от иконки не
// открывался вовсе — iOS показывает его только от касания самого `type="date"`.
// Рамку и размеры задаёт `className` — те же классы, что стояли на прежнем поле.
import { useEffect, useRef, useState, type ChangeEvent, type InputHTMLAttributes } from "react";
import { useI18n } from "@/lib/i18n/context";
import { dateTextToIso, isoToDateText, maskDateText } from "@/lib/i18n/date-text";
import { DatePicker, type DateRangeEnd } from "./date-picker";

/** Пара «с–по»: `with` — `name` второго поля той же формы, `role` — какое из двух ЭТО. */
export type DateRange = { with: string; role: "start" | "end" };

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "value" | "defaultValue" | "min" | "max"> & {
  value?: string | null;
  defaultValue?: string | null;
  min?: string;
  max?: string;
  /** Праздники (ISO) — в календаре оранжевым. */
  holidays?: readonly string[];
  /** Вторая дата пары: в календаре закрашен период между ними. */
  range?: DateRange;
};

/** Значение в React-поле так, чтобы сработал его `onChange` (обычное присваивание React не видит). */
function setNativeValue(el: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

export function DateField({
  className = "", value, defaultValue, onChange, onBlur, id, name, form, min, max,
  required, disabled, readOnly, autoFocus, placeholder, title, holidays, range, ...aria
}: Props) {
  const { t, tf } = useI18n();
  const controlled = value !== undefined;
  const native = useRef<HTMLInputElement>(null);
  const textRef = useRef<HTMLInputElement>(null);
  // Событие пришло от набора текста — текст трогать нельзя, иначе недописанное сотрётся.
  const fromText = useRef(false);
  const [text, setText] = useState(() => isoToDateText(controlled ? value : defaultValue));

  // Значение сменили снаружи (сброс, «сегодня», другой фильтр) — показываем его.
  // Недописанный текст для родителя — «пусто», поэтому его это не затирает.
  const [seen, setSeen] = useState(value);
  if (controlled && value !== seen) {
    setSeen(value);
    if ((value ?? "") !== (dateTextToIso(text) ?? "")) setText(isoToDateText(value));
  }

  // Сброс формы (React сам сбрасывает её после server action) возвращает и текст.
  useEffect(() => {
    const el = native.current;
    const owner = el?.form;
    if (!el || !owner || controlled) return;
    const onReset = () => setTimeout(() => setText(isoToDateText(el.value)), 0);
    owner.addEventListener("reset", onReset);
    return () => owner.removeEventListener("reset", onReset);
  }, [controlled]);

  const hint = t("dateFormatHint");
  const format = hint === "dateFormatHint" ? "TT.MM.JJJJ" : hint;
  const iso = dateTextToIso(text);
  const problem =
    iso === null ? t("errDateInvalid")
    : iso && min && iso < min ? tf("errDateTooEarly", { date: isoToDateText(min) })
    : iso && max && iso > max ? tf("errDateTooLate", { date: isoToDateText(max) })
    : "";
  // Недописанная дата (пока человек в поле) и дата вне границ: форма не отправится и скажет почему.
  useEffect(() => { textRef.current?.setCustomValidity(problem); }, [problem]);
  // Дата вне границ — целая, она уже ушла наружу: красная рамка и причина в подсказке (и там,
  // где форма без браузерной проверки).
  const rangeProblem = iso === null ? "" : problem;

  const onNative = (e: ChangeEvent<HTMLInputElement>) => {
    if (!fromText.current) setText(isoToDateText(e.target.value));
    onChange?.(e);
  };

  const emit = (out: string) => {
    const el = native.current;
    if (!el || el.value === out) return;
    fromText.current = true;
    try { setNativeValue(el, out); } finally { fromText.current = false; }
  };

  // Наружу уходит только целая дата или явная очистка. Недописанный текст значение НЕ
  // трогает: правка даты проходит через «05.10.202», и «пусто» посреди набора стирало бы
  // сохранённую дату там, где форма пишет в базу прямо в onChange (статус штрафа, ДТП).
  const onText = (raw: string) => {
    const next = maskDateText(raw);
    setText(next);
    const out = dateTextToIso(next);
    if (out !== null) emit(out);
  };

  // Ушёл из поля с недописанной датой — возвращаем прежнюю: на экране не остаётся текста,
  // которого нет в значении («20.10.26» выглядело бы сохранённой датой). Дописывать год за
  // человека здесь нельзя: форма, сохраняющая по уходу из поля, читает значение, каким оно
  // было ДО ухода, и сохранила бы старое под новым текстом.
  const onLeave = () => {
    if (dateTextToIso(text) === null) setText(isoToDateText(native.current?.value ?? ""));
  };

  // Снимок на момент нажатия: значение, вторая дата пары и подпись живут в DOM формы,
  // а читать их во время рендера React не разрешает.
  const [picker, setPicker] = useState<{ value: string; other: DateRangeEnd | null; label: string } | null>(null);
  const iconRef = useRef<HTMLButtonElement>(null);
  const boxRef = useRef<HTMLSpanElement>(null);

  // Вторая дата пары — прямо из формы: поля «с» и «по» живут в серверных формах без
  // общего состояния, а значение второго лежит в его невидимом `type="date"`.
  const partner = (): DateRangeEnd | null => {
    if (!range) return null;
    // Строго по `name`, не `elements.namedItem`: тот ищет и по `id`, а у видимого поля
    // пары `id` совпадает с `name` скрытого — приходил список из двух полей, и пара терялась.
    const el = native.current?.form?.querySelector<HTMLInputElement>(`input[type="date"][name="${CSS.escape(range.with)}"]`);
    const iso = el?.value ?? "";
    return iso ? { iso, role: range.role === "start" ? "end" : "start" } : null;
  };
  const fieldLabel = () =>
    (id && typeof document !== "undefined" ? document.querySelector(`label[for="${CSS.escape(id)}"]`)?.textContent?.trim() : "") ||
    aria["aria-label"] ||
    // Поле внутри <label> без htmlFor (фильтры отчётов): подпись — текст самой метки.
    boxRef.current?.closest("label")?.textContent?.trim() ||
    "";

  // Выбор в календаре — как набор целой даты. Фокус возвращаем на иконку, не в текст:
  // на iPhone фокус в текстовом поле поднял бы клавиатуру поверх формы.
  const onPick = (iso: string) => {
    setText(isoToDateText(iso));
    emit(iso);
    setPicker(null);
    iconRef.current?.focus({ preventScroll: true });
  };

  return (
    <span
      ref={boxRef}
      className={`relative inline-block align-middle focus-within:ring-2 ${disabled ? "opacity-60" : ""} ${className} ${rangeProblem ? "border-danger ring-danger/40" : ""}`}
      title={rangeProblem || title}
    >
      <input
        {...aria}
        ref={textRef}
        id={id}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        value={text}
        placeholder={placeholder ?? format}
        required={required}
        disabled={disabled}
        readOnly={readOnly}
        autoFocus={autoFocus}
        aria-invalid={problem ? true : undefined}
        onChange={(e) => onText(e.target.value)}
        onBlur={(e) => {
          onLeave();
          onBlur?.(e);
        }}
        className="block min-h-[inherit] w-full bg-transparent pr-7 tabular-nums outline-none placeholder:text-muted-foreground/70"
      />
      <input
        ref={native}
        type="date"
        name={name}
        form={form}
        min={min}
        max={max}
        disabled={disabled}
        tabIndex={-1}
        aria-hidden
        {...(controlled ? { value: value ?? "" } : { defaultValue: defaultValue ?? "" })}
        onChange={onNative}
        className="pointer-events-none absolute bottom-0 right-0 h-px w-px opacity-0"
      />
      {!disabled && !readOnly && (
        <button
          ref={iconRef}
          type="button"
          onClick={() => setPicker({ value: native.current?.value ?? "", other: partner(), label: fieldLabel() })}
          aria-haspopup="dialog"
          aria-expanded={picker !== null}
          aria-label={t("dateOpenCalendar")}
          className="absolute right-1 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-muted-foreground active:bg-foreground/5"
        >
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <rect x="3" y="4" width="18" height="18" rx="2" />
            <path d="M16 2v4M8 2v4M3 10h18" />
          </svg>
        </button>
      )}
      {picker && (
        <DatePicker
          value={picker.value}
          min={min}
          max={max}
          holidays={holidays}
          other={picker.other}
          label={picker.label}
          clearable={!required}
          anchor={boxRef}
          onPick={onPick}
          onClose={() => setPicker(null)}
        />
      )}
    </span>
  );
}
