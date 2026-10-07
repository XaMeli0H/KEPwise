"use client";

// Замечания проверок словами: «05.10.: Пауза 15 мин при 7:00 работы — нужно не
// меньше 30 мин (§ 4 ArbZG)». Ключ и параметры — в src/lib/worktime/finding-text.ts
// (чистый модуль), перевод — из словаря одного языка (useI18n). `locale` — язык
// для чисел, денег и дат; тот же, что у словаря.
import { useI18n } from "@/lib/i18n/context";
import type { Locale } from "@/lib/i18n/locales";
import type { Finding } from "@/lib/worktime/checks";
import { findingMessage, shortDay, sortFindings } from "@/lib/worktime/finding-text";

const DOT: Record<Finding["severity"], string> = {
  E: "bg-danger",
  W: "bg-warning",
  I: "bg-muted-foreground/50",
};

const SEVERITY_KEY: Record<Finding["severity"], string> = { E: "wtSevE", W: "wtSevW", I: "wtSevI" };

export function FindingsText({
  findings,
  locale,
  limit,
  compact = false,
}: {
  findings: readonly Finding[];
  locale: Locale;
  /** Сколько показать; остальные — строкой «ещё N». */
  limit?: number;
  /** Одной строкой без отступов — для клетки таблицы. */
  compact?: boolean;
}) {
  const { t, tf } = useI18n();
  if (!findings.length) return null;
  const sorted = sortFindings(findings);
  const shown = limit === undefined ? sorted : sorted.slice(0, limit);
  const rest = sorted.length - shown.length;
  const say = (f: Finding) => {
    const m = findingMessage(f, locale);
    return tf(m.key, m.params);
  };

  return (
    <ul className={compact ? "space-y-0.5" : "space-y-1"}>
      {shown.map((f, i) => (
        <li key={`${f.code}-${f.date ?? ""}-${i}`} className="flex items-start gap-1.5 text-xs leading-snug">
          <span
            className={`mt-1 size-2 shrink-0 rounded-full ${DOT[f.severity]}`}
            role="img"
            aria-label={t(SEVERITY_KEY[f.severity])}
            title={t(SEVERITY_KEY[f.severity])}
          />
          <span className={compact ? "line-clamp-2" : undefined}>
            {f.date ? <span className="font-medium tabular-nums">{shortDay(f.date)} </span> : null}
            {say(f)}
          </span>
        </li>
      ))}
      {rest > 0 && <li className="pl-3.5 text-xs text-muted-foreground">{tf("wtMoreFindings", { n: rest })}</li>}
    </ul>
  );
}
