// Строка под плитками ПК-сводки при выбранном чипе локации («Все локации», 08.10, M1).
// Чип (`?loc=`) режет только плитки, а графики, сроки, «Свободны сегодня» и
// «Требует внимания» считают все локации — без этой строки «12 машин» в плитках
// и «40» на графике рядом выглядели бы ошибкой. В обычном режиме и без чипа — ничего.
import { t, type Locale } from "@/lib/i18n/messages";

export function locChipHintKey(all: boolean, loc: string | null | undefined, section: "fleet" | "employees"): string | null {
  if (!all || !loc) return null;
  return section === "fleet" ? "allLocDashHint" : "allLocDashHintEmp";
}

export function LocChipHint({
  all,
  loc,
  section,
  locale,
  style,
}: {
  all: boolean;
  loc: string | null | undefined;
  section: "fleet" | "employees";
  locale: Locale;
  style?: React.CSSProperties;
}) {
  const key = locChipHintKey(all, loc, section);
  if (!key) return null;
  return (
    <p data-loc-hint="" className="dash-rise px-1 text-xs text-muted-foreground" style={style}>
      {t(locale, key)}
    </p>
  );
}
