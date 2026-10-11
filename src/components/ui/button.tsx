import type { ButtonHTMLAttributes, Ref } from "react";
import { Spinner } from "@/components/ui/spinner";

// Под iPhone (спек Liquid Glass, этап 3): на телефоне — капсула, как кнопки iOS;
// с lg (ПК) — прежняя кнопка, как до 11.10 (решение владельца: ПК не меняем).
// • primary — заливка акцентом (токен, а не bg-blue-600: акцент один на всё);
// • secondary — нейтральная «тонированная»: полупрозрачная подложка цвета текста,
//   читается и на стекле, и в обеих темах;
// • danger — насыщенный красный с белым: светлый --danger тёмной темы под белым
//   текстом не проходит по контрасту (AA), поэтому здесь не токен;
// • ghost — текстовая.
const variants = {
  primary: "bg-accent text-accent-foreground hover:brightness-110 active:brightness-95 lg:bg-blue-600 lg:text-white lg:hover:bg-blue-700 lg:hover:brightness-100 lg:active:bg-blue-800",
  secondary:
    "bg-foreground/[0.08] text-foreground hover:bg-foreground/[0.12] active:bg-foreground/[0.16] lg:bg-muted lg:hover:bg-muted lg:hover:opacity-90 lg:active:bg-muted lg:active:opacity-80",
  danger: "bg-red-600 text-white hover:bg-red-700 active:bg-red-800",
  ghost: "bg-transparent text-foreground hover:bg-foreground/[0.06] active:bg-foreground/[0.1] lg:hover:bg-muted lg:active:bg-muted",
};

/**
 * Классы кнопки — для ссылки, которая должна выглядеть кнопкой (переход, а не действие):
 * `<Link className={buttonClasses("secondary")}>`. Один источник с `Button`, иначе ссылка-
 * кнопка и кнопка рядом разъедутся по высоте и скруглению при первой правке.
 */
export function buttonClasses(variant: keyof typeof variants = "primary", className = ""): string {
  return `inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-5 py-2 text-sm font-semibold lg:rounded-xl lg:px-4 lg:font-medium transition-[transform,background-color,opacity,filter] duration-100 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50 ${variants[variant]} ${className}`;
}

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
      className={buttonClasses(variant, className)}
      {...props}
    >
      {loading && <Spinner />}
      {children}
    </button>
  );
}
