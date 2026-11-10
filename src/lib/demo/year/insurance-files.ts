// src/lib/demo/year/insurance-files.ts — файлы-заглушки к полисам демо-фирмы.
//
// Зачем: карточка полиса показывает блок «Dokumente», и пустой он выглядит как «сюда никто
// ничего не клал». Настоящий Versicherungsschein положить нельзя (чужой бланк), поэтому это
// простая страница, прямо говорящая, что она заменяет. Тот же приём, что в people-files.ts,
// но с шапкой раздела «Versicherungen» — «Personalakte» над полисом была бы враньём.
//
// Без fs: работает и в функции Vercel. Путь — как у приложения: `<org>/insurance/<policy>/<файл>`
// (папку проверяет `assertUploadedObject`), бакет `documents`.
import type { SupabaseClient } from "@supabase/supabase-js";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

/** Helvetica знает только WinAnsi: остальное (ş, ł…) сводим к базовой букве. */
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

export interface InsurancePdfSpec {
  /** Что за документ: «Versicherungsschein», «Kündigungsbestätigung»… */
  title: string;
  /** Страховщик и номер — всё, что и так видно в карточке. */
  subtitle: string;
  lines?: string[];
}

async function insurancePdf(spec: InsurancePdfSpec): Promise<Buffer> {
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
  page.drawText("Versicherungen", { x: 48, y: 790, size: 9, font, color: muted });

  page.drawText(winAnsi(spec.title), { x: 48, y: 690, size: 22, font: bold, color: ink });
  page.drawText(winAnsi(spec.subtitle), { x: 48, y: 656, size: 14, font, color: ink });
  let y = 622;
  for (const line of spec.lines ?? []) {
    page.drawText(winAnsi(line), { x: 48, y, size: 11, font, color: ink });
    y -= 18;
  }
  page.drawLine({ start: { x: 48, y: 120 }, end: { x: 547, y: 120 }, thickness: 0.5, color: muted });
  page.drawText("Platzhalter für die Demo – kein amtliches Dokument.", { x: 48, y: 100, size: 9, font, color: muted });
  return Buffer.from(await pdf.save());
}

/** Несколько загрузок разом, но не больше `limit`: бакет локального стека не любит сотню параллельных PUT. */
export async function uploadInsuranceFiles(
  admin: SupabaseClient,
  files: Array<{ path: string } & InsurancePdfSpec>,
  limit = 6,
): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, files.length) }, async () => {
      while (next < files.length) {
        const f = files[next++];
        const bytes = await insurancePdf(f);
        const { error } = await admin.storage.from("documents").upload(f.path, bytes, { contentType: "application/pdf", upsert: true });
        if (error) throw new Error(`demo year insurance — файл ${f.path}: ${error.message}`);
      }
    }),
  );
}
