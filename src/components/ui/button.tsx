import type { ButtonHTMLAttributes, Ref } from "react";
import { Spinner } from "@/components/ui/spinner";

const variants = {
  primary: "bg-blue-600 text-white hover:bg-blue-700 active:bg-blue-800",
  secondary: "bg-muted text-foreground hover:opacity-90 active:opacity-80",
  danger: "bg-red-600 text-white hover:bg-red-700 active:bg-red-800",
  ghost: "bg-transparent text-foreground hover:bg-muted active:bg-muted",
};

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  /** React 19: ref приходит обычным пропом и уходит на <button> через ...props. */
  ref?: Ref<HTMLButtonElement>;
  variant?: keyof typeof variants;
  loading?: boolean;
};

export function Button({
  variant = "primary",
  className = "",
  loading = false,
  disabled,
  children,
  ...props
}: Props) {
  return (
    <button
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      // active:scale gives an instant tactile press; the short transition keeps
      // hover/press/disabled changes snappy rather than laggy.
      className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-medium transition-[transform,background-color,opacity] duration-100 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50 ${variants[variant]} ${className}`}
      {...props}
    >
      {loading && <Spinner />}
      {children}
    </button>
  );
}
