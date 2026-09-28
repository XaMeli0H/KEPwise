// src/components/marktzugang/status.tsx — цвета и подписи статусов Marktzugang.
// Цвета строго по ТЗ § 2: серый — нет документа или данных (никогда не красный),
// красный — только подтверждённое (срок прошёл).
import { t, type Locale } from "@/lib/i18n/messages";
import type { RowColor, RowState } from "@/lib/marktzugang/trackers";
import { rowColor } from "@/lib/marktzugang/trackers";

export const COLOR_BADGE: Record<RowColor, string> = {
  green: "bg-success/15 text-success",
  yellow: "bg-warning/15 text-warning",
  red: "bg-danger/15 text-danger",
  gray: "bg-muted text-muted-foreground",
  none: "bg-muted text-muted-foreground",
};

export const COLOR_DOT: Record<RowColor, string> = {
  green: "bg-success",
  yellow: "bg-warning",
  red: "bg-danger",
  gray: "bg-muted-foreground/40",
  none: "border border-muted-foreground/40",
};

const STATE_KEY: Record<RowState, string> = {
  ok: "maStateOk",
  expiring: "maStateExpiring",
  expired: "maStateExpired",
  missing: "maStateMissing",
  unconfirmed: "maStateUnconfirmed",
  undetermined: "maStateUndetermined",
  marked: "maStateMarked",
  historic: "maStateHistoric",
  problem: "maStateProblem",
};

export function stateLabel(locale: Locale, state: RowState): string {
  return t(locale, STATE_KEY[state]);
}

export function StateBadge({ state, locale }: { state: RowState; locale: Locale }) {
  return (
    <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs ${COLOR_BADGE[rowColor(state)]}`}>
      {stateLabel(locale, state)}
    </span>
  );
}

export function Dot({ color, className = "" }: { color: RowColor; className?: string }) {
  return <span aria-hidden className={`inline-block size-2.5 shrink-0 rounded-full ${COLOR_DOT[color]} ${className}`} />;
}

/** Легенда цветов (ТЗ § 7): что значит каждый цвет, одной строкой. */
export function Legend({ locale }: { locale: Locale }) {
  const items: [RowColor, string][] = [
    ["green", "maLegendGreen"],
    ["yellow", "maLegendYellow"],
    ["red", "maLegendRed"],
    ["gray", "maLegendGray"],
  ];
  return (
    <ul className="grid grid-cols-1 gap-1.5 text-xs text-muted-foreground sm:grid-cols-2">
      {items.map(([color, key]) => (
        <li key={color} className="flex items-start gap-2">
          <Dot color={color} className="mt-1" />
          <span>{t(locale, key)}</span>
        </li>
      ))}
    </ul>
  );
}

/** Подпись «Автоматическая проверка. Не является юридической консультацией» (ТЗ § 11). */
export function Disclaimer({ locale }: { locale: Locale }) {
  return <p className="px-1 text-[11px] text-muted-foreground">{t(locale, "maDisclaimer")}</p>;
}
