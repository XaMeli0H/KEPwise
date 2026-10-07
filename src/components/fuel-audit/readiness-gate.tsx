// Рамка готовности над списком находок: «этот период разобрать ещё нельзя» и чем это
// лечится. Показ, и только показ — считает всё чистый `readiness.ts`, а находки в базе
// лежат нетронутыми (см. комментарий о подавлении на странице аудита).
//
// Состояние «готово» и пустой период рисуют НИЧЕГО: зелёная плашка «всё хорошо» на
// каждом заходе — шум, за которым перестают читать жёлтую.
import Link from "next/link";
import { actionChipClasses } from "@/components/ui/action-chip";
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import { resolutionLabelKey } from "@/lib/fuel-audit/labels";
import type { AuditReadiness, ReadinessGap } from "@/lib/fuel-audit/readiness";

export function AuditReadinessGate({
  readiness,
  locale,
  from,
  to,
  canFixFuel,
  canFixEmployee,
  canFixWalkaround,
}: {
  readiness: AuditReadiness;
  locale: Locale;
  /** Границы периода уже словами пользователя: рамка называет период, а не «сейчас». */
  from: string;
  to: string;
  /** Право записи в «Топливе»: реестр карт и журнал передач. */
  canFixFuel: boolean;
  /** Право записи в «Кадрах» или «Автопарке»: закрепление машины живёт в карточке человека. */
  canFixEmployee: boolean;
  /**
   * Право записи в «Обходах» или «Автопарке»: показание одометра снимают на обходе
   * машины (/inspection) — с 21.09 отдельного экрана обхода одометра нет.
   */
  canFixWalkaround: boolean;
}) {
  if (readiness.state === "reserved") {
    // Оговорка одной строкой: список находок остаётся полным, поэтому тут нет ни ссылок,
    // ни кнопок — чинить каждую строку человек идёт из самой находки.
    const reasons = readiness.reasons
      .map((r) => resolutionLabelKey(r))
      .filter((key): key is string => Boolean(key))
      .map((key) => t(locale, key))
      .join(", ");
    return (
      <p className="rounded-2xl bg-warning/10 px-4 py-2.5 text-xs leading-snug text-warning">
        {tFormat(locale, "auditReadyPartial", {
          n: String(readiness.unassigned),
          m: String(readiness.rows),
          reasons,
        })}
      </p>
    );
  }

  if (readiness.state !== "blocked") return null;

  const allowed = (gap: ReadinessGap) =>
    gap.right === "employee" ? canFixEmployee : gap.right === "walkaround" ? canFixWalkaround : canFixFuel;

  return (
    <section className="rounded-2xl border border-warning/40 bg-warning/10 p-4">
      <h2 className="text-sm font-semibold text-warning">{tFormat(locale, "auditReadyTitle", { from, to })}</h2>
      <p className="mt-1 text-xs leading-snug text-muted-foreground">{t(locale, "auditReadyHint")}</p>
      <ul className="mt-3 space-y-2">
        {readiness.gaps.map((gap) => (
          <li key={gap.kind} className="text-sm leading-snug">
            <p className="tabular-nums">
              {tFormat(locale, gap.textKey, { n: String(gap.count), m: String(gap.total ?? 0) })}
            </p>
            {/* Ссылку показываем только тому, кто этим правом закроет пробел: кнопка,
                которая откажет, хуже её отсутствия (то же правило, что у «Пересчитать»). */}
            {allowed(gap) && (gap.href || gap.targets.length > 0) && (
              <p className="mt-0.5 text-xs leading-snug">
                {gap.href ? (
                  // Пробел чинят в одном месте на весь парк — ссылкой становится само действие.
                  <Link href={gap.href} className={actionChipClasses()}>
                    {t(locale, gap.fixLabelKey)} ›
                  </Link>
                ) : (
                  <>
                    <span className="text-muted-foreground">{t(locale, gap.fixLabelKey)}</span>
                    {": "}
                    {gap.targets.map((target, i) => (
                      <span key={target.id}>
                        {i > 0 && ", "}
                        <Link href={target.href} className={actionChipClasses()}>
                          {target.label}
                        </Link>
                      </span>
                    ))}
                    {gap.more > 0 && (
                      <span className="text-muted-foreground">
                        {", "}
                        {tFormat(locale, "auditReadyMore", { n: String(gap.more) })}
                      </span>
                    )}
                  </>
                )}
              </p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
