// src/lib/reports/personalfragebogen/file-name.ts — имя скачанного бланка.
//
// «Personalfragebogen – Müller Anna – Sigma Spedition GmbH – 02.10.2026.pdf»
// (спек 02.10 § 2). «Что» немецкое на всех языках: Personalfragebogen — термин
// рынка и немецкий документ, файл открывает Lohnbüro, а человек ищет его в
// «Загрузках» по фамилии — поэтому фамилия первой.
//
// С 02.10 имя — человеческое, в UTF-8: «Ștefan» и «Иванов» остаются собой.
// В ключ объекта Storage оно не идёт (там uuid), а в `download` подписанной
// ссылки — только ASCII-вариант (`storageDownloadName`, П1).
import { exportFileName } from "@/lib/export/file-name";

export function personalfragebogenFileName(input: {
  /** «Personalfragebogen» — `t("de", "pfbTitle")`. */
  what: string;
  last: string;
  first: string;
  company: string;
  /** День выгрузки в поясе фирмы, ISO. */
  date: string;
}): string {
  const person = [input.last, input.first].map((s) => (s ?? "").trim()).filter(Boolean).join(" ");
  return exportFileName({ what: input.what, subject: person, company: input.company, date: input.date, ext: "pdf" });
}
