// Шаг 2 экрана месяца — привязка заправок к машинам (спек 2026-10-11, § 3.5 и § 4.3).
// Единица шага — карта с заправками без машины за половину месяца. Заправку чинят кнопкой
// «Указать машину» в «Подробнее» группы; когда все заправки карты привязаны, группа уходит
// сама. Если машину назвать нельзя (канистра, чужое авто) — по группе выносят решение.
//
// Когда без машины больше трети заправок (`UNASSIGNED_BLOCK_SHARE`), это не поведение людей,
// а пустые справочники: сверху плашка «сначала заведи карты и передачи», а группы свёрнуты
// под «Показать все». Счётчик при этом честный, и решение по группе доступно.
import Link from "next/link";
import { t, tFormat } from "@/lib/i18n/messages";
import { actionChipClasses, ACTION_ROW } from "@/components/ui/action-chip";
import type { FindingRow } from "@/lib/fuel-audit/findings-query";
import { FindingList, type FindingListShared } from "@/components/fuel-audit/finding-list";
import { StepNote, StepShell } from "./step-shell";

export function StepBinding({
  n,
  left,
  rows,
  unassigned,
  blocked,
  canFixCards,
  open,
  decided,
  calm = [],
  gone,
  plain = false,
  note,
  shared,
}: {
  n: number;
  left: number;
  /** Заправок месяца, которые аудит проверяет (без аннулированных и без AdBlue), и сколько из них без машины. */
  rows: number;
  unassigned: number;
  /** Без машины больше трети заправок: плашка и свёрнутые группы. */
  blocked: boolean;
  /** Ссылки на реестр карт и передачи — тому, кто там правит (право записи в «Топливе»). */
  canFixCards: boolean;
  /** Группы без решения — единицы шага. */
  open: FindingRow[];
  decided: FindingRow[];
  /** Спокойная A9 — до начала журнала карты и FLEX (№601, №602): не нарушение и не единица
   *  шага, но те же заправки без машины — «Указать машину» здесь же (№642). */
  calm?: FindingRow[];
  /** Группы, которые ушли после привязки: остаются ради строки «Машина указана · Отменить». */
  gone: FindingRow[];
  /** Месяц до начала аудита: строка шага без «к решению». */
  plain?: boolean;
  note: string | null;
  shared: FindingListShared;
}) {
  const { locale } = shared;
  const line = plain
    ? tFormat(locale, "fuelStep2Plain", { n: String(rows), m: String(unassigned) })
    : left > 0
      ? tFormat(locale, "fuelStep2Left", { n: String(left), m: String(unassigned) })
      : rows === 0
        ? t(locale, "fuelStep2Empty")
        : unassigned === 0
          ? tFormat(locale, "fuelStep2Done", { n: String(rows) })
          : tFormat(locale, "fuelStep2DoneDecided", { n: String(rows), m: String(unassigned) });

  const groups = <FindingList rows={open} empty={null} {...shared} />;

  return (
    <StepShell n={n} title={t(locale, "fuelStep2Title")} line={line} left={left} plain={plain}>
      {note && <StepNote>{note}</StepNote>}

      {blocked && !plain && (
        <div className="rounded-xl border border-warning/40 bg-warning/10 p-3">
          <p className="text-sm font-semibold text-warning">{t(locale, "fuelStep2BlockedTitle")}</p>
          <p className="mt-1 text-xs leading-snug text-muted-foreground tabular-nums">
            {tFormat(locale, "fuelStep2BlockedText", { n: String(unassigned), m: String(rows) })}
          </p>
          {canFixCards && (
            <p className={ACTION_ROW}>
              <Link href="/cards/registry" className={actionChipClasses()}>
                {t(locale, "fuelStep2OpenCards")} ›
              </Link>
              <Link href="/cards/handovers" className={actionChipClasses()}>
                {t(locale, "auditReadyOpenHandovers")} ›
              </Link>
            </p>
          )}
        </div>
      )}

      {open.length > 0 &&
        (blocked ? (
          <details>
            <summary className="inline-flex min-h-11 cursor-pointer items-center text-sm font-medium text-accent">
              {tFormat(locale, "fuelStep2ShowAll", { n: String(open.length) })}
            </summary>
            <div className="mt-2">{groups}</div>
          </details>
        ) : (
          groups
        ))}

      {calm.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-sm font-semibold">{tFormat(locale, "fuelStep2Calm", { n: String(calm.length) })}</h3>
          <p className="text-xs leading-snug text-muted-foreground">{t(locale, "fuelStep2CalmHint")}</p>
          <FindingList rows={calm} empty={null} {...shared} />
        </section>
      )}

      {left === 0 && open.length === 0 && calm.length === 0 && decided.length === 0 && gone.length === 0 && (
        <p className="text-sm text-muted-foreground">{line}</p>
      )}

      {decided.length > 0 && (
        <details>
          <summary className="inline-flex min-h-11 cursor-pointer items-center text-sm font-medium text-muted-foreground">
            {tFormat(locale, "fuelStepDecided", { n: String(decided.length) })}
          </summary>
          <div className="mt-2">
            <FindingList rows={decided} empty={null} {...shared} />
          </div>
        </details>
      )}

      {gone.length > 0 && (
        <details>
          <summary className="inline-flex min-h-11 cursor-pointer items-center text-sm font-medium text-muted-foreground">
            {tFormat(locale, "fuelStep2Assigned", { n: String(gone.length) })}
          </summary>
          <div className="mt-2">
            <FindingList rows={gone} empty={null} {...shared} />
          </div>
        </details>
      )}
    </StepShell>
  );
}
