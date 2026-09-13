// src/components/brand/kepwise-logo.tsx — логотип KEPwise (поставка NEW2,
// 13.09, kepwise-logo/NEW2/deliver/03-web): надпись «KEPwise» из Geist с синей
// точкой. Порт веб-компонента <kepwise-wordmark> в React: те же пропорции и
// та же анимация (кривые и тайминги из kepwise-logo.js), CSS — в globals.css
// (.kw-logo). Знак «K» с точкой по README поставки — только для иконок
// приложения (mark={true} оставлен на случай, если понадобится).
// Серверный компонент: без состояния и эффектов.
//
// size — высота надписи в px, знак масштабируется вместе с ней.
// theme: auto — цвета из темы приложения; dark/light — фиксированные, для
// поверхностей с известным фоном (лендинг, письма).
// animate: none | once (один раз при появлении) | loop (ожидание).
// Уважает prefers-reduced-motion (в CSS).

export type LogoTheme = "auto" | "dark" | "light";
export type LogoAnimate = "none" | "once" | "loop";

const KEP = "KEP".split("");
const WISE = "wise".split("");

export function KepwiseLogo({
  size = 24,
  theme = "auto",
  animate = "none",
  mark = false,
  wordmark = true,
  className = "",
  label = "KEPwise",
}: {
  size?: number;
  theme?: LogoTheme;
  animate?: LogoAnimate;
  mark?: boolean;
  wordmark?: boolean;
  className?: string;
  label?: string;
}) {
  return (
    <span
      className={`kw-logo kw-${theme} kw-anim-${animate} ${mark ? "" : "kw-nomark"} ${className}`}
      style={{ fontSize: `${size}px` }}
      role="img"
      aria-label={label}
    >
      {mark && (
        <svg className="kw-mark" viewBox="0 0 512 512" aria-hidden="true">
          <rect className="kw-stem" x="126" y="140" width="44" height="236" />
          <polygon className="kw-arms" points="170,235 256,140 310,140 212,256 314,376 256,376 170,278" />
          <circle className="kw-mdot" cx="392" cy="144" r="48" />
        </svg>
      )}
      {wordmark && (
        <span className="kw-wm" aria-hidden="true">
          <span className="kw-kep">
            {KEP.map((ch, i) => (
              <span key={i} className="kw-l" style={{ ["--i" as string]: i }}>{ch}</span>
            ))}
          </span>
          <span className="kw-wise">
            {WISE.map((ch, i) => (
              <span key={i} className="kw-l" style={{ ["--i" as string]: KEP.length + i }}>{ch}</span>
            ))}
            <span className="kw-wdot" />
          </span>
        </span>
      )}
    </span>
  );
}
