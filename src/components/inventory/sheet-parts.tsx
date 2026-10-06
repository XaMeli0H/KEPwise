// Общие кусочки шторок действий «Инвентаря»: поля и кнопка отправки одним видом.
import { Spinner } from "@/components/ui/spinner";

export const sheetField = "min-h-12 w-full rounded-xl border border-border bg-background px-3 text-base";
export const sheetLabel = "block space-y-1 text-xs text-muted-foreground";

export function SheetSubmit({
  pending,
  label,
  disabled = false,
  tone = "accent",
}: {
  pending: boolean;
  label: string;
  disabled?: boolean;
  tone?: "accent" | "danger";
}) {
  return (
    <button
      type="submit"
      disabled={pending || disabled}
      aria-busy={pending || undefined}
      className={`inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl px-3 text-sm font-semibold transition-transform duration-100 active:scale-[0.98] disabled:opacity-50 ${
        tone === "danger" ? "bg-danger text-white" : "bg-accent text-accent-foreground"
      }`}
    >
      {pending && <Spinner />}
      {label}
    </button>
  );
}
