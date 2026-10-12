"use client";

// Дата и время вместо видимого `<input type="datetime-local">`: тот пишет «дд.мм.гггг, --:--»
// на языке браузера. Дата — своим полем (`DateField`), время — обычным `type="time"` (в нём
// букв нет). Настоящее поле остаётся невидимым и несёт `name`, значение «ГГГГ-ММ-ДДTЧЧ:ММ»
// и `onChange` — форме и действиям ничего не меняется. Неполная пара наружу — пусто.
import { useEffect, useRef, useState, type InputHTMLAttributes } from "react";
import { useI18n } from "@/lib/i18n/context";
import { isoToDateText } from "@/lib/i18n/date-text";
import { DateField } from "./date-field";

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "value" | "defaultValue" | "min" | "max"> & {
  value?: string | null;
  defaultValue?: string | null;
  max?: string;
};

const split = (v: string | null | undefined) => {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(v ?? "");
  return { date: m?.[1] ?? "", time: m?.[2] ?? "" };
};
const join = (p: { date: string; time: string }) => (p.date && p.time ? `${p.date}T${p.time}` : "");

export function DateTimeField({ className = "", value, defaultValue, onChange, id, name, form, max, required, disabled, "aria-label": label }: Props) {
  const { tf } = useI18n();
  const controlled = value !== undefined;
  const native = useRef<HTMLInputElement>(null);
  const timeRef = useRef<HTMLInputElement>(null);
  const [parts, setParts] = useState(() => split(controlled ? value : defaultValue));
  const [seen, setSeen] = useState(value);
  if (controlled && value !== seen) {
    setSeen(value);
    if ((value ?? "") !== join(parts)) setParts(split(value));
  }

  const whole = join(parts);
  const late = max && whole && whole > max ? tf("errDateTooLate", { date: `${isoToDateText(max.slice(0, 10))} ${max.slice(11, 16)}` }) : "";
  useEffect(() => { timeRef.current?.setCustomValidity(late); }, [late]);

  const update = (next: { date: string; time: string }) => {
    setParts(next);
    const el = native.current;
    if (!el || el.value === join(next)) return;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(el, join(next));
    el.dispatchEvent(new Event("input", { bubbles: true }));
  };

  return (
    <span className="relative flex gap-2">
      <DateField
        id={id}
        aria-label={label}
        value={parts.date}
        max={max?.slice(0, 10)}
        required={required}
        disabled={disabled}
        onChange={(e) => update({ ...parts, date: e.target.value })}
        className={`min-w-0 flex-1 ${className}`}
      />
      <input
        ref={timeRef}
        type="time"
        aria-label={label}
        value={parts.time}
        required={required}
        disabled={disabled}
        onChange={(e) => update({ ...parts, time: e.target.value })}
        className={`w-28 outline-none focus:ring-2 ${className}`}
      />
      <input
        ref={native}
        type="datetime-local"
        name={name}
        form={form}
        disabled={disabled}
        tabIndex={-1}
        aria-hidden
        {...(controlled ? { value: value ?? "" } : { defaultValue: defaultValue ?? "" })}
        onChange={(e) => onChange?.(e)}
        className="pointer-events-none absolute h-px w-px opacity-0"
      />
    </span>
  );
}
