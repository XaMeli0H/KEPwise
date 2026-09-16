// src/lib/briefings/paper-scan.ts — скан бумажной подписи (§ 4 DGUV
// Vorschrift 1: "раздать документы недостаточно", но бывает, что человек
// расписался на бумаге — фото листа прикладывается тем же путём, что цифровая
// подпись (`signParticipant`), только расширение файла зависит от формата
// картинки. Не PNG-only, как `parseSignatureDataUrl` из fleet/damage-sessions
// (та подпись всегда рисуется на canvas): скан — фото телефоном, чаще JPEG.
//
// Чистая функция, без I/O — тестируется без базы и без Storage.

const MAX_PAPER_SCAN_BYTES = 5 * 1024 * 1024; // фото листа, не иконка

const PREFIXES: { prefix: string; ext: string; contentType: string }[] = [
  { prefix: "data:image/png;base64,", ext: "png", contentType: "image/png" },
  { prefix: "data:image/jpeg;base64,", ext: "jpg", contentType: "image/jpeg" },
];

export interface ParsedPaperScan {
  buf: Buffer;
  ext: string;
  contentType: string;
}

/**
 * Разбирает data URL скана бумажной подписи: PNG или JPEG, до 5 МБ, строго
 * base64-алфавит (та же защита от инъекции через "мусор после ="", что у
 * parseSignatureDataUrl — декодированный буфер с посторонним хвостом когда-то
 * приезжал в отчёт вторым атрибутом img). `null` — формат не тот или файл
 * повреждён/слишком велик.
 */
export function parsePaperScanDataUrl(dataUrl: string): ParsedPaperScan | null {
  if (typeof dataUrl !== "string") return null;
  const match = PREFIXES.find((p) => dataUrl.startsWith(p.prefix));
  if (!match) return null;
  const base64 = dataUrl.slice(match.prefix.length);
  if (base64.length === 0 || base64.length > MAX_PAPER_SCAN_BYTES * 2) return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return null;
  try {
    const buf = Buffer.from(base64, "base64");
    if (buf.length === 0 || buf.length > MAX_PAPER_SCAN_BYTES) return null;
    return { buf, ext: match.ext, contentType: match.contentType };
  } catch {
    return null;
  }
}
