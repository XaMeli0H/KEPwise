import "server-only";

// Nachweis на языке документа (просьба владельца 28.09: «ни слова на русском,
// когда немецкий»). Поля ведомости сохраняются на языке того, кто её вёл.
//  * Стандартное название и содержание темы — по словарю (`title-i18n.ts`):
//    точно и бесплатно.
//  * Остальное, набранное руками (своё название, должность проводящего,
//    заметка о проверке понимания, причины отсутствия, отмены и аннулирования),
//    — машинным переводом DeepL одним запросом; в документе тогда строка о
//    машинном переводе. Нет ключа или сбой — текст как есть: выгрузка важнее.
// Печать (seal) считается по данным базы, а не по тексту файла, — перевод её
// не задевает.
import { translateTextsTo } from "@/lib/i18n/deepl";
import type { Locale } from "@/lib/i18n/messages";
import { briefingTitleKey, localizedBriefingTitle, standardBriefingContent } from "./title-i18n";
import type { NachweisData } from "./export-server";

export async function localizeNachweis(data: NachweisData, locale: Locale): Promise<NachweisData> {
  const b = data.briefing;
  const titleStandard = briefingTitleKey(b.title) !== null;
  const contentStandard = standardBriefingContent(b.content_summary, locale);

  // Что везём в машину: [значение, куда вернуть].
  const slots: { text: string; put: (v: string) => void }[] = [];
  const next: NachweisData = {
    ...data,
    briefing: {
      ...b,
      title: titleStandard ? localizedBriefingTitle(b.title, locale) : b.title,
      content_summary: contentStandard ?? b.content_summary,
    },
    participants: data.participants.map((p) => ({ ...p })),
  };
  const nb = next.briefing;
  if (!titleStandard) slots.push({ text: nb.title, put: (v) => (nb.title = v) });
  if (contentStandard === null) slots.push({ text: nb.content_summary, put: (v) => (nb.content_summary = v) });
  slots.push({ text: nb.instructor_role, put: (v) => (nb.instructor_role = v) });
  slots.push({ text: nb.comprehension_note, put: (v) => (nb.comprehension_note = v) });
  if (nb.annul_reason) slots.push({ text: nb.annul_reason, put: (v) => (nb.annul_reason = v) });
  for (const p of next.participants) {
    if (p.absent_reason) slots.push({ text: p.absent_reason, put: (v) => (p.absent_reason = v) });
    if (p.void_reason) slots.push({ text: p.void_reason, put: (v) => (p.void_reason = v) });
  }

  const { texts, translated } = await translateTextsTo(
    slots.map((s) => s.text ?? ""),
    locale,
  );
  slots.forEach((s, i) => s.put(texts[i]));
  next.machineTranslated = translated;
  return next;
}
