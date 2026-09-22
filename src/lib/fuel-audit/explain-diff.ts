// Откуда взялась разница со счётом: версии, а не гадание.
//
// Экран уже показывает одно число — «наши строки минус счёт». Человеку этого
// мало: он видит, что не сходится, и не знает, куда смотреть. Здесь мы называем
// вероятную причину, но ТОЛЬКО ту, что следует из имеющихся данных. Выдумывать
// нельзя: ложная версия дороже молчания — по ней пойдут искать не там.
//
// Главный разделитель причин — брутто по колонке из самой выписки: на него наши
// договорные цены не влияют вовсе. Сходится оно — набор строк верный, и дело в
// ценах. Не сходится — у нас не тот набор строк.
import type { Totals, Reconciliation } from "./totals";

/** Округление в одной строке — не ошибка, а свойство арифметики. */
const CENT_PER_ROW = 0.005;

/**
 * Деньги отдаём числом, а не строкой. Разбор не знает локали, и `toFixed`
 * печатал «-10.60 €» рядом с «192,40 €» на том же экране — точка вместо
 * запятой выдаёт машину там, где человек сверяет суммы со счётом. Формат —
 * дело экрана.
 */

export type DiffCauseCode =
  /** Строк за период нет вовсе, а итог счёта введён (22.09). */
  | "no_rows"
  /** Разница укладывается в округление построчных сумм. */
  | "rounding"
  /** Есть заправки без договорной цены — наше нетто заведомо занижено. */
  | "unpriced"
  /** Брутто сходится, нетто нет: набор строк верный, вопрос к ценам. */
  | "prices"
  /** Брутто меньше счёта: у нас не хватает строк. */
  | "missing_rows"
  /** Брутто больше счёта: у нас лишние строки. */
  | "extra_rows"
  /** Часть строк аннулирована — в сумму они не вошли, а в счёте, скорее всего, есть. */
  | "voided";

/**
 * Версия причины → ключ словаря. Карта живёт рядом с кодами, а не на экране:
 * сторож литеральных ключей (`keys-exist.test.ts`) динамические карты намеренно
 * не читает, и три ключа доехали до живого экрана кодами — человек видел
 * «fuelDiffUnpriced» вместо фразы. Здесь карту сверяет колокейт-тест.
 */
export const DIFF_CAUSE_KEY: Record<DiffCauseCode, string> = {
  no_rows: "fuelDiffNoRows",
  rounding: "fuelDiffRounding",
  unpriced: "fuelDiffUnpriced",
  prices: "fuelDiffPrices",
  missing_rows: "fuelDiffMissingRows",
  extra_rows: "fuelDiffExtraRows",
  voided: "fuelDiffVoided",
};

export interface DiffCause {
  code: DiffCauseCode;
  /** Подстановки в текст: деньги числом (форматирует экран), счётчики строкой. */
  values: Record<string, string | number>;
}

export interface ExplainInput {
  totals: Pick<Totals, "count" | "netAmount" | "grossPump" | "unpriced" | "voided" | "docRows">;
  rec: Reconciliation;
  /** Брутто счёта: без него разделить причины нечем. */
  invoiceGross: number | null;
}

/**
 * Версии о причине расхождения, от самой вероятной к менее.
 *
 * Пустой список — расхождения нет или счёт не введён: молчим, а не изображаем
 * разбор.
 */
export function explainDiff(input: ExplainInput): DiffCause[] {
  const { totals, rec, invoiceGross } = input;
  if (rec.netDiff === null) return [];

  // Период закрыт счётом, и он сошёлся: молчать здесь правильнее, чем предлагать
  // версию. Счёт проверил сам себя до цента, и любая подсказка под ним — заведомо
  // ложная («не хватает строк» прямо под документом, который сошёлся).
  if (totals.docRows > 0 && rec.netDiff === 0 && rec.grossDiff === 0) return [];

  const causes: DiffCause[] = [];

  // Строк за период НЕТ ВОВСЕ, а итог счёта введён. Формально это «не хватает
  // строк», но на пустом периоде такая подсказка звучит как «доберите немного»,
  // хотя добирать нужно всё. Прод, 22.09: после отката ошибочно загруженного файла
  // владелец увидел красный минус во весь счёт и не понял, что именно сломалось.
  if (totals.count === 0) return [{ code: "no_rows", values: { diff: Math.abs(rec.netDiff) } }];

  const tolerance = CENT_PER_ROW * totals.count;

  // Округление проверяем первым: если разница в его пределах, всё остальное —
  // погоня за тем, чего нет.
  if (Math.abs(rec.netDiff) <= tolerance && totals.unpriced === 0) {
    return [{ code: "rounding", values: { diff: rec.netDiff, tolerance } }];
  }

  if (totals.unpriced > 0) {
    causes.push({ code: "unpriced", values: { n: String(totals.unpriced) } });
  }

  if (invoiceGross !== null && rec.grossDiff !== null) {
    if (Math.abs(rec.grossDiff) <= tolerance) {
      // Брутто провайдера сошлось — значит строки те же, а деньги разошлись на
      // наших ценах.
      causes.push({ code: "prices", values: { diff: rec.netDiff } });
    } else if (rec.grossDiff < 0) {
      causes.push({ code: "missing_rows", values: { diff: Math.abs(rec.grossDiff) } });
    } else {
      causes.push({ code: "extra_rows", values: { diff: rec.grossDiff } });
    }
  }

  // Аннулированные не входят в наши суммы, а провайдер их выставил — это прямая
  // причина «у нас меньше». Говорим о ней только когда нам действительно меньше.
  if (totals.voided > 0 && rec.netDiff < 0) {
    causes.push({ code: "voided", values: { n: String(totals.voided) } });
  }

  return causes;
}
