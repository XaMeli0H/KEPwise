// src/lib/briefings/paper-scan.ts — скан бумажной подписи (§ 4 DGUV
// Vorschrift 1: "раздать документы недостаточно", но бывает, что человек
// расписался на бумаге — фото листа или скан-PDF прикладывается тем же путём,
// что цифровая подпись (`signParticipant`), только расширение файла зависит
// от формата. Не PNG-only, как `parseSignatureDataUrl` из
// fleet/damage-sessions (та подпись всегда рисуется на canvas): скан — фото
// телефоном (чаще JPEG) или PDF со сканера.
//
// Чистая функция, без I/O — тестируется без базы и без Storage.

// 2 МБ, не 5: за server action телом стоит лимит 2 МБ (next.config,
// bodySizeLimit) — потолок в 5 МБ был недостижим, и обычное фото с телефона
// падало ещё до этой проверки с невнятным "подпись недействительна".
const MAX_PAPER_SCAN_BYTES = 2 * 1024 * 1024;

interface PaperScanFormat {
  prefix: string;
  ext: string;
  contentType: string;
  /** Первые байты декодированного файла — заявленный MIME обязан совпасть с содержимым. */
  magic: number[];
}

const FORMATS: PaperScanFormat[] = [
  { prefix: "data:image/png;base64,", ext: "png", contentType: "image/png", magic: [0x89, 0x50, 0x4e, 0x47] },
  { prefix: "data:image/jpeg;base64,", ext: "jpg", contentType: "image/jpeg", magic: [0xff, 0xd8, 0xff] },
  // "%PDF" — ASCII.
  { prefix: "data:application/pdf;base64,", ext: "pdf", contentType: "application/pdf", magic: [0x25, 0x50, 0x44, 0x46] },
];

function hasMagic(buf: Buffer, magic: number[]): boolean {
  if (buf.length < magic.length) return false;
  return magic.every((byte, i) => buf[i] === byte);
}

export type ParsedPaperScan = { buf: Buffer; ext: string; contentType: string };

export type ParsePaperScanResult =
  | ({ ok: true } & ParsedPaperScan)
  | { ok: false; code: "invalid" | "too_large" };

/**
 * Разбирает data URL скана бумажной подписи: PNG, JPEG или PDF, до 2 МБ,
 * строго base64-алфавит (та же защита от инъекции через "мусор после ="", что
 * у parseSignatureDataUrl — декодированный буфер с посторонним хвостом
 * когда-то приезжал в отчёт вторым атрибутом img) и обязательное совпадение
 * magic bytes с заявленным MIME — Task 6 кормит этими байтами PDF-рендерер, и
 * файл с чужим содержимым под чужим расширением там не должен всплыть.
 *
 * Отдельный код `too_large` — не общий `invalid`: обычное фото с телефона,
 * упёршееся в потолок, должно сказать пользователю правду, а не «подпись
 * недействительна».
 */
export function parsePaperScanDataUrl(dataUrl: string): ParsePaperScanResult {
  if (typeof dataUrl !== "string") return { ok: false, code: "invalid" };
  const match = FORMATS.find((p) => dataUrl.startsWith(p.prefix));
  if (!match) return { ok: false, code: "invalid" };
  const base64 = dataUrl.slice(match.prefix.length);
  if (base64.length === 0) return { ok: false, code: "invalid" };
  if (base64.length > MAX_PAPER_SCAN_BYTES * 2) return { ok: false, code: "too_large" };
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return { ok: false, code: "invalid" };

  let buf: Buffer;
  try {
    buf = Buffer.from(base64, "base64");
  } catch {
    return { ok: false, code: "invalid" };
  }
  if (buf.length === 0) return { ok: false, code: "invalid" };
  if (buf.length > MAX_PAPER_SCAN_BYTES) return { ok: false, code: "too_large" };
  if (!hasMagic(buf, match.magic)) return { ok: false, code: "invalid" };

  return { ok: true, buf, ext: match.ext, contentType: match.contentType };
}
