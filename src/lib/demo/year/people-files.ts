// src/lib/demo/year/people-files.ts — файлы-заглушки для кадровой папки демо-фирмы.
//
// Зачем: у документа в карточке сотрудника и у скана Krankenschein должен быть файл, иначе
// «📎 Открыть» не видно, а владелец смотрит именно на такие мелочи. Настоящие сканы в код не
// положить (чужие данные), а подделка под официальный бланк — недопустима, поэтому это
// простая страница, которая прямо говорит, что она заменяет: «Führerschein — Kopie liegt vor».
//
// Без fs: работает и в функции Vercel. PDF собирает pdf-lib (уже в зависимостях проекта).
import type { SupabaseClient } from "@supabase/supabase-js";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

/** Шрифт Helvetica знает только WinAnsi: всё остальное (ş, ł, ț…) сводим к базовой букве. */
function winAnsi(text: string): string {
  let out = "";
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 63;
    if (code <= 0xff || "—–€„“”‚‘’•".includes(ch)) {
      out += ch;
      continue;
    }
    const base = ch.normalize("NFD").replace(/[̀-ͯ]/g, "");
    out += base.codePointAt(0)! <= 0xff ? base : "?";
  }
  return out;
}

export interface PlaceholderPdf {
  /** Заголовок страницы: что именно лежит в папке. */
  title: string;
  /** Чей документ. */
  person: string;
  /** Пара строк подробностей (номер, срок): всё, что и так видно в карточке. */
  lines?: string[];
}

/** Одностраничный PDF-заглушка, A4. */
export async function placeholderPdf(spec: PlaceholderPdf): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(winAnsi(spec.title));
  pdf.setAuthor("KEPwise Demo");
  const page = pdf.addPage([595, 842]);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const ink = rgb(0.13, 0.16, 0.22);
  const muted = rgb(0.45, 0.49, 0.56);

  page.drawRectangle({ x: 0, y: 782, width: 595, height: 60, color: rgb(0.93, 0.95, 0.98) });
  page.drawText("KEPwise Kurier", { x: 48, y: 805, size: 14, font: bold, color: ink });
  page.drawText("Personalakte", { x: 48, y: 790, size: 9, font, color: muted });

  page.drawText(winAnsi(spec.title), { x: 48, y: 690, size: 24, font: bold, color: ink });
  page.drawText(winAnsi(spec.person), { x: 48, y: 656, size: 14, font, color: ink });
  let y = 622;
  for (const line of spec.lines ?? []) {
    page.drawText(winAnsi(line), { x: 48, y, size: 11, font, color: ink });
    y -= 18;
  }
  page.drawLine({ start: { x: 48, y: 120 }, end: { x: 547, y: 120 }, thickness: 0.5, color: muted });
  page.drawText("Platzhalter für die Demo – kein amtliches Dokument.", {
    x: 48,
    y: 100,
    size: 9,
    font,
    color: muted,
  });
  return Buffer.from(await pdf.save());
}

/** Загрузка в бакет `documents` (путь начинается с id организации — политики бакета). */
export async function uploadPdf(admin: SupabaseClient, path: string, spec: PlaceholderPdf): Promise<void> {
  const bytes = await placeholderPdf(spec);
  const { error } = await admin.storage.from("documents").upload(path, bytes, { contentType: "application/pdf", upsert: true });
  if (error) throw new Error(`demo year people — файл ${path}: ${error.message}`);
}

/** Несколько загрузок разом, но не больше `limit`: бакет локального стека не любит сотню параллельных PUT. */
export async function uploadAll(admin: SupabaseClient, files: Array<{ path: string } & PlaceholderPdf>, limit = 6): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, files.length) }, async () => {
      while (next < files.length) {
        const f = files[next++];
        await uploadPdf(admin, f.path, f);
      }
    }),
  );
}
