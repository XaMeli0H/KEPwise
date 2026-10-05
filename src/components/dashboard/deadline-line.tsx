// Кусок строки шкалы «Сроки на 90 дней»: «B-KEP 1002 · 15.09 · просрочено».
// Перенос — только ПОСЛЕ «·»: точка приклеена неразрывным пробелом к предыдущему
// куску, и строка не начинается с «· B-KEP 1002 · 15.09» (владелец 05.10).
// Номер с датой не рвутся; подпись полиса без машины переносится по своим пробелам.
// Без хуков — рисуется и на сервере (DeadlineStrip), и в клиентской группе.

export const NB = " ";

export type DeadlineEntry = {
  /** Номер машины или подпись полиса; null — полис без подписи, только дата. */
  who: string | null;
  /** who — номер: целиком неразрывен («B-KEP\n1016» не бывает). */
  plate: boolean;
  day: string;
  /** «просрочено» — отдельный кусок после «·». */
  mark?: string;
  href?: string;
  red: boolean;
};

export function DeadlineUnit({ who, plate, day, mark }: Pick<DeadlineEntry, "who" | "plate" | "day" | "mark">) {
  const tail = mark ? `${NB}·` : "";
  const unit = who ? (
    plate ? (
      <span className="whitespace-nowrap">{`${who}${NB}·${NB}${day}${tail}`}</span>
    ) : (
      `${who}${NB}·${NB}${day}${tail}`
    )
  ) : (
    <span className="whitespace-nowrap">{`${day}${tail}`}</span>
  );
  return (
    <>
      {unit}
      {mark && (
        <>
          {" "}
          <span className="whitespace-nowrap">{mark}</span>
        </>
      )}
    </>
  );
}

/** То же для подсказки (title): обычные пробелы. */
export function entryTitle(e: Pick<DeadlineEntry, "who" | "day" | "mark">): string {
  return [e.who, e.day, e.mark].filter(Boolean).join(" · ");
}
