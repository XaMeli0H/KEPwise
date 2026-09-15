// Строка словами над кнопкой «Скачать»: перед скачиванием видно, что уйдёт в файл
// (спек § 5.1, § 10 «Ошибся»: файл, отданный наружу, не отозвать).
import type { AttachmentLevel } from "./params";

// Слова для строки — строчные и развёрнутые («без вложений», а не «без»):
// у сегментов над ними свои короткие подписи (rptAttachSeg*).
const ATTACH_KEY: Record<AttachmentLevel, string> = { none: "rptAttachNone", sketches: "rptAttachSketches", all: "rptAttachAll" };

/** `sections` — число отмеченных разделов БЕЗ «Сводки»: она есть всегда и не выбирается. */
export function summaryLine(
  input: { sections: number; period: "all" | "range"; locale: string; attachments: AttachmentLevel; format: "pdf" | "xlsx"; names: boolean },
  tr: (k: string, p?: Record<string, string | number>) => string,
): string {
  const parts = [
    tr("rptLineSections", { n: input.sections }),
    tr(input.period === "all" ? "rptWholeHistoryShort" : "rptLinePeriod"),
    input.locale,
  ];
  // Excel вложений не несёт — не обещаем их в строке.
  if (input.format === "pdf") parts.push(tr(ATTACH_KEY[input.attachments]));
  parts.push(tr(input.names ? "rptLineNames" : "rptLineNoNames"));
  return parts.join(" · ");
}
