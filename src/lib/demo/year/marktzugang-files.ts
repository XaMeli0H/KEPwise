// src/lib/demo/year/marktzugang-files.ts — файлы-заглушки для реестра документов Marktzugang демо-фирмы.
//
// Зачем: «ohne Datei» у каждой справки читается как «реестр пуст». Настоящие бланки в код не
// положить, а подделка под официальный документ недопустима — поэтому страница прямо говорит,
// что она заменяет. Образец — people-files.ts (там шапка «Personalakte», здесь своя).
// Без fs: работает и в функции Vercel. PDF собирает pdf-lib.
import type { SupabaseClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

/** Helvetica знает только WinAnsi: всё остальное сводим к базовой букве. */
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

export interface MaPlaceholder {
  title: string;
  company: string;
  lines: string[];
}

/** Длинный заголовок переносим по словам: страница A4, кегль 20. */
function wrap(text: string, max: number): string[] {
  const out: string[] = [];
  let cur = "";
  for (const w of text.split(" ")) {
    if (cur && `${cur} ${w}`.length > max) {
      out.push(cur);
      cur = w;
    } else cur = cur ? `${cur} ${w}` : w;
  }
  if (cur) out.push(cur);
  return out;
}

export async function maPlaceholderPdf(spec: MaPlaceholder): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(winAnsi(spec.title));
  pdf.setAuthor("KEPwise Demo");
  const page = pdf.addPage([595, 842]);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const ink = rgb(0.13, 0.16, 0.22);
  const muted = rgb(0.45, 0.49, 0.56);
  page.drawRectangle({ x: 0, y: 782, width: 595, height: 60, color: rgb(0.93, 0.95, 0.98) });
  page.drawText(winAnsi(spec.company), { x: 48, y: 805, size: 14, font: bold, color: ink });
  page.drawText("Marktzugang · Dokumentenregister", { x: 48, y: 790, size: 9, font, color: muted });
  let y = 700;
  for (const line of wrap(winAnsi(spec.title), 38)) {
    page.drawText(line, { x: 48, y, size: 20, font: bold, color: ink });
    y -= 26;
  }
  y -= 14;
  for (const line of spec.lines) {
    page.drawText(winAnsi(line), { x: 48, y, size: 11, font, color: ink });
    y -= 18;
  }
  page.drawLine({ start: { x: 48, y: 120 }, end: { x: 547, y: 120 }, thickness: 0.5, color: muted });
  page.drawText("Platzhalter für die Demo – kein amtliches Dokument.", { x: 48, y: 100, size: 9, font, color: muted });
  return Buffer.from(await pdf.save());
}

/** Кладёт заглушку в бакет `documents` и возвращает хеш (нужен строке пакета загрузки). */
export async function uploadMaPdf(admin: SupabaseClient, path: string, spec: MaPlaceholder): Promise<string> {
  const bytes = await maPlaceholderPdf(spec);
  const { error } = await admin.storage.from("documents").upload(path, bytes, { contentType: "application/pdf", upsert: true });
  if (error) throw new Error(`demo year marktzugang — файл ${path}: ${error.message}`);
  return createHash("sha256").update(bytes).digest("hex");
}

/** Загрузки не больше `limit` разом: бакет локального стека не любит сотню параллельных PUT. */
export async function uploadMaAll<T extends { path: string; spec: MaPlaceholder }>(
  admin: SupabaseClient,
  files: T[],
  limit = 6,
): Promise<Map<string, string>> {
  const hashes = new Map<string, string>();
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, files.length) }, async () => {
      while (next < files.length) {
        const f = files[next++];
        hashes.set(f.path, await uploadMaPdf(admin, f.path, f.spec));
      }
    }),
  );
  return hashes;
}
