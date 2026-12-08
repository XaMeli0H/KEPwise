// Шаг 4 экрана месяца — находки (спек 2026-10-11, § 3.5 и § 4.3). Без решения — сверху:
// сначала жёсткие, внутри по литрам (`sortForMonth`). С решением — свёрнуты ниже, с подписью
// «кто, когда» и кнопкой «Вернуть». Отдельными группами: «После закрытия появилось» (мягкие,
// которые система открыла уже после закрытия — месяц они не открывают и в счётчик не идут)
// и «Не хватает данных» (пробелы настройки со ссылкой на починку). Рейтинга «топ-5» нет.
//
// С 11.11 замечания стоят БЛОКАМИ ПО ЧЕЛОВЕКУ (`FindingBlocks`): аудитор открывает человека,
// видит всё по нему и идёт к следующему. Блоками — списки «без решения», «с решением» и
// «после закрытия»; «машина указана» и «не хватает данных» плоские: там предмет — заправка
// и машина без данных, а не человек.
import Link from "next/link";
import { t, tFormat } from "@/lib/i18n/messages";
import { actionChipClasses, ACTION_ROW } from "@/components/ui/action-chip";
import type { FindingRow } from "@/lib/fuel-audit/findings-query";
import { FindingList, type FindingListShared } from "@/components/fuel-audit/finding-list";
import { FindingBlocks } from "@/components/fuel-audit/finding-blocks";
import { StepNote, StepShell } from "./step-shell";

export function StepFindings({
  n,
  left,
  open,
  decided,
  late,
  setup,
  assigned,
  canFixPrices,
  plain = false,
  note,
  shared,
}: {
  n: number;
  left: number;
  /** Без решения, уже в порядке экрана. */
  open: FindingRow[];
  decided: FindingRow[];
  late: FindingRow[];
  setup: FindingRow[];
  /** Находки, ушедшие после перепривязки заправки: остаются ради «Машина указана · Отменить». */
  assigned: FindingRow[];
  /** Месяц до начала аудита: строка шага без «к решению». */
  plain?: boolean;
  /** Ссылка «Цены» у группы «Не хватает данных»: цены заводит право записи в «Топливе». */
  canFixPrices: boolean;
  note: string | null;
  shared: FindingListShared;
}) {
  const { locale } = shared;
  const hard = open.filter((f) => f.severity === "hard").length;
  const line = plain
    ? tFormat(locale, "fuelStep4Plain", { n: String(open.length + decided.length + late.length) })
    : left > 0
      ? hard > 0
        ? tFormat(locale, "fuelStep4LeftHard", { n: String(left), m: String(hard) })
        : tFormat(locale, "fuelStep4Left", { n: String(left) })
      : decided.length > 0
        ? tFormat(locale, "fuelStep4Done", { n: String(decided.length) })
        : t(locale, "fuelStep4None");

  return (
    <StepShell n={n} title={t(locale, "fuelStep4Title")} line={line} left={left} plain={plain}>
      {note && <StepNote>{note}</StepNote>}

      {open.length > 0 ? (
        <FindingBlocks rows={open} listId="open" {...shared} />
      ) : (
        <p className="text-sm text-muted-foreground">{t(locale, decided.length > 0 ? "fuelStep4AllDecided" : "fuelStep4None")}</p>
      )}

      {decided.length > 0 && (
        <details>
          <summary className="inline-flex min-h-11 cursor-pointer items-center text-sm font-medium text-muted-foreground">
            {tFormat(locale, "fuelStepDecided", { n: String(decided.length) })}
          </summary>
          <div className="mt-2">
            <FindingBlocks rows={decided} listId="decided" {...shared} />
          </div>
        </details>
      )}

      {assigned.length > 0 && (
        <details>
          <summary className="inline-flex min-h-11 cursor-pointer items-center text-sm font-medium text-muted-foreground">
            {tFormat(locale, "fuelStep2Assigned", { n: String(assigned.length) })}
          </summary>
          <div className="mt-2">
            <FindingList rows={assigned} empty={null} {...shared} />
          </div>
        </details>
      )}

      {late.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-sm font-semibold">{tFormat(locale, "fuelStep4Late", { n: String(late.length) })}</h3>
          <p className="text-xs leading-snug text-muted-foreground">{t(locale, "fuelStep4LateHint")}</p>
          <FindingBlocks rows={late} listId="late" {...shared} />
        </section>
      )}

      {setup.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-sm font-semibold">{tFormat(locale, "fuelStep4Setup", { n: String(setup.length) })}</h3>
          <p className="text-xs leading-snug text-muted-foreground">
            {t(locale, "fuelStep4SetupHint")}
            {canFixPrices && (
              <span className={ACTION_ROW}>
                <Link href="/fuel/prices" className={actionChipClasses()}>
                  {t(locale, "fuelStep4OpenPrices")} ›
                </Link>
              </span>
            )}
          </p>
          {/* Пробел настройки — не отклонение: решения по нему не выносят, его закрывают данными. */}
          <FindingList rows={setup.filter((f) => f.rule !== "A9")} empty={null} {...shared} canEdit={false} />
          {/* Спокойная A9 (до начала журнала карты, FLEX — решения №601, №602) — те же заправки
              без машины: «Указать машину», её «Отменить» и решение по группе остаются. */}
          <FindingList rows={setup.filter((f) => f.rule === "A9")} empty={null} {...shared} />
        </section>
      )}
    </StepShell>
  );
}
