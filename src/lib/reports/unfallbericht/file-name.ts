// src/lib/reports/unfallbericht/file-name.ts — имя файла собранного бланка.
//
// Имя одно на всех языках: Unfallbericht — термин рынка, и файл открывает
// немецкая страховая, а не наш интерфейс (спек § 5.3, как у Fahrzeugakte).
//
// Два имени, и путать их нельзя (спек 02.10 § 2, П2):
// - `unfallberichtFileName` — КЛЮЧ объекта Storage: ASCII с секундами, чтобы
//   повторная сборка за день не упала (`upsert: false`), а UTF-8 ключ Storage
//   отвергает («Invalid key»). Не меняется;
// - `unfallberichtDownloadName` — имя для человека при скачивании.
import { exportFileName } from "@/lib/export/file-name";

/** Метка времени без разделителей: `20260920143207` из локального момента. */
const MOMENT = /(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})/;

/**
 * `unfallbericht-2026-09-20-143207.pdf`. Метка времени — не украшение:
 * пересборка кладёт НОВЫЙ файл рядом (старый мог уже уйти страховой, спек
 * § 5.3), и два файла одного дня обязаны отличаться. Секунды здесь по той же
 * причине: человек правит вторую сторону и жмёт «собрать заново» дважды за
 * минуту, и минутной точности хватило бы ровно до первого такого раза —
 * загрузка с `upsert: false` отказала бы, а человек увидел бы «Ошибка».
 *
 * `builtAtLocal` — момент в поясе ФИРМЫ (`YYYY-MM-DDTHH:MM:SS`), не UTC: файл
 * ищут глазами в списке, и «23:50» берлинского вечера не должно выглядеть как
 * следующие сутки.
 *
 * В имени только `a-z0-9.-`: оно уходит и в ключ объекта Storage, и в
 * `content-disposition` подписанной ссылки.
 */
export function unfallberichtFileName(builtAtLocal: string): string {
  const m = MOMENT.exec(String(builtAtLocal ?? ""));
  if (m) {
    const [, y, mo, d, h, mi, sec] = m;
    return `unfallbericht-${y}-${mo}-${d}-${h}${mi}${sec}.pdf`;
  }
  // Момент пришёл не в том виде — имя всё равно обязано быть уникальным и
  // безопасным: цифры сохраняем, остальное отбрасываем. Отказывать в сборке
  // из-за формата метки нельзя: бланк нужен человеку сейчас.
  const digits = String(builtAtLocal ?? "").replace(/\D/g, "").slice(0, 14) || "0";
  return `unfallbericht-${digits}.pdf`;
}

/**
 * Имя для человека: «Unfallbericht – K-AB 123 – Фирма – 20.09.2026.pdf».
 * Дата — день сборки бланка в поясе фирмы: файл не меняется до пересборки, и
 * два скачивания одного бланка не должны называться по-разному.
 */
export function unfallberichtDownloadName(input: {
  /** «Unfallbericht» — `t("de", "accReport")`. */
  what: string;
  plate: string | null;
  company: string;
  /** День сборки, ISO, в поясе фирмы. */
  date: string;
}): string {
  return exportFileName({ what: input.what, subject: input.plate, company: input.company, date: input.date, ext: "pdf" });
}
