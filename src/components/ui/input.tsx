import type { InputHTMLAttributes } from "react";
import { DateField, type DateRange } from "./date-field";
import { DateTimeField } from "./date-time-field";

type DateExtras = {
  /** Только для `type="date"`: праздники в календаре и пара «с–по» (см. DateField). */
  holidays?: readonly string[];
  range?: DateRange;
};

export function Input({ className = "", holidays, range, ...props }: InputHTMLAttributes<HTMLInputElement> & DateExtras) {
  // Дата — своим полем: стандартное пишет подсказку на языке браузера, а не приложения.
  if (props.type === "date") {
    const { type: _type, value, defaultValue, min, max, ...rest } = props;
    return (
      <DateField
        className={`min-h-11 w-full rounded-xl border border-border/70 bg-card px-3 text-sm ring-accent/60 ${className}`}
        value={value as string | null | undefined}
        defaultValue={defaultValue as string | null | undefined}
        min={min as string | undefined}
        max={max as string | undefined}
        holidays={holidays}
        range={range}
        {...rest}
      />
    );
  }
  if (props.type === "datetime-local") {
    const { type: _type, value, defaultValue, min: _min, max, ...rest } = props;
    return (
      <DateTimeField
        className={`min-h-11 rounded-xl border border-border/70 bg-card px-3 text-sm ring-accent/60 ${className}`}
        value={value as string | null | undefined}
        defaultValue={defaultValue as string | null | undefined}
        max={max as string | undefined}
        {...rest}
      />
    );
  }
  return (
    <input
      className={`min-h-11 w-full rounded-xl border border-border/70 bg-card px-3 text-sm outline-none ring-accent/60 focus:ring-2 ${className}`}
      {...props}
    />
  );
}

export function Label({
  children,
  htmlFor,
}: {
  children: React.ReactNode;
  htmlFor?: string;
}) {
  return (
    <label htmlFor={htmlFor} className="mb-1 block text-sm font-medium text-foreground">
      {children}
    </label>
  );
}

export function Select({
  className = "",
  children,
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={`min-h-11 w-full rounded-xl border border-border/70 bg-card px-3 text-sm outline-none ring-accent/60 focus:ring-2 ${className}`}
      {...props}
    >
      {children}
    </select>
  );
}

export function Checkbox({
  label,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  return (
    <label className="flex min-h-11 items-center gap-3 text-sm">
      <input type="checkbox" className="size-5 rounded" {...props} />
      {label}
    </label>
  );
}
