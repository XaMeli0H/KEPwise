// src/lib/marktzugang/file-facts-server.ts — хеш и число страниц загруженного
// файла. Только сервер: файл читается служебным ключом ПОСЛЕ гарда действия и
// сверки пути (`assertUploadedObject`).
//
// Хеш считает сервер, а не браузер: по нему решается «уже загружено» (R-E6), и
// подсунутый клиентом хеш открыл бы дорогу двойникам или закрыл бы чужой файл.
import "server-only";
import { createHash } from "node:crypto";
import { PDFDocument } from "pdf-lib";
import { createAdminClient } from "@/lib/supabase/admin";

export type FileFacts = { hash: string; pages: number | null };

export async function readFileFacts(path: string, bucket = "documents"): Promise<FileFacts> {
  const admin = createAdminClient();
  const { data, error } = await admin.storage.from(bucket).download(path);
  if (error || !data) throw new Error("file_gone");
  const bytes = new Uint8Array(await data.arrayBuffer());
  const hash = createHash("sha256").update(bytes).digest("hex");
  return { hash, pages: await countPages(bytes, data.type) };
}

/** Страниц в PDF; у фото — одна; не открылся — неизвестно (не отказ: файл уже проверен). */
export async function countPages(bytes: Uint8Array, contentType: string): Promise<number | null> {
  if (!contentType.includes("pdf")) return 1;
  try {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    return doc.getPageCount();
  } catch {
    return null;
  }
}
