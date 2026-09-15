// Строка словами над кнопкой «Скачать»: перед скачиванием видно, что уйдёт в файл
// (спек § 5.1, § 10 «Ошибся»: файл, отданный наружу, не отозвать).
import type { AttachmentLevel } from "./params";

// Слова для строки — строчные и развёрнутые («без вложений», а не «без»):
// у сегментов над ними свои короткие подписи (rptAttachSeg*).
export const ATTACH_KEY: Record<AttachmentLevel, string> = { none: "rptAttachNone", sketches: "rptAttachSketches", all: "rptAttachAll" };

/** Описание выбранного уровня под сегментами; у «Схемы и фото» — предупреждение о лицах и номерах. */
export const ATTACH_DESC_KEY: Record<AttachmentLevel, string> = {
  none: "rptAttachNoneDesc",
  sketches: "rptAttachSketchesDesc",
  all: "rptPhotosWarning",
};

/** Все прочие ключи строки — для сторожа словаря. */
export const SUMMARY_LINE_KEYS = ["rptLineSections", "rptWholeHistoryShort", "rptLineRange", "rptLineNames", "rptLineNoNames"] as const;

/** Период строки: даты уже отформатированы в языке интерфейса; открытая сторона — null. */
export type SummaryPeriod = { mode: "all" } | { mode: "range"; from: string | null; to: string | null };

/** Открытая сторона периода: «с 01.03.2026 по …». */
const OPEN = "…";

/** `sections` — число отмеченных разделов БЕЗ «Сводки»: она есть всегда и не выбирается. */
export function summaryLine(
  input: { sections: number; period: SummaryPeriod; locale: string; attachments: AttachmentLevel; format: "pdf" | "xlsx"; names: boolean },
  tr: (k: string, p?: Record<string, string | number>) => string,
): string {
  const p = input.period;
  const parts = [
    tr("rptLineSections", { n: input.sections }),
    p.mode === "all" ? tr("rptWholeHistoryShort") : tr("rptLineRange", { from: p.from ?? OPEN, to: p.to ?? OPEN }),
    input.locale,
  ];
  // Excel вложений не несёт — не обещаем их в строке.
  if (input.format === "pdf") parts.push(tr(ATTACH_KEY[input.attachments]));
  parts.push(tr(input.names ? "rptLineNames" : "rptLineNoNames"));
  return parts.join(" · ");
}
