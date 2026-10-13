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

function hasMagic(buf: Uint8Array, magic: number[]): boolean {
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

/**
 * Потолок скана бумажного ЛИСТА на всю ведомость (200). Лист грузится прямо в
 * бакет, мимо тела server action, поэтому 2 МБ здесь не действуют; потолок —
 * как у документов прямой загрузки (upload-rules.ts, PDF до 15 МБ): скан листа
 * на 40 подписей в PDF со сканера весит 3–10 МБ.
 */
export const PAPER_SHEET_MAX_BYTES = 15 * 1024 * 1024;

/**
 * Что это за файл по первым байтам: PDF, JPEG или PNG — ровно то, что годится
 * сканом подписи. Заявленному типу и расширению верить нельзя: объект в бакет
 * клал браузер, и подделанный клиент положил бы туда что угодно под именем
 * «scan.pdf». `null` — не скан.
 */
export function sniffPaperScan(head: Uint8Array): { ext: string; contentType: string } | null {
  const match = FORMATS.find((f) => hasMagic(head, f.magic));
  return match ? { ext: match.ext, contentType: match.contentType } : null;
}

/**
 * Путь скана листа на всю ведомость (`<org>/briefing/<id>/sheet/<имя>`) — в
 * отличие от скана на одного (`paper-<участник>.<ext>`) и подписи пальцем.
 * По нему карточка показывает лист один раз, а Nachweis не встраивает его в
 * клетку каждого участника.
 */
export function isSheetScanPath(path: string | null | undefined): boolean {
  return typeof path === "string" && /^[^/]+\/briefing\/[^/]+\/sheet\/[^/]+$/.test(path);
}

/**
 * Фото ТОЛЬКО подписи с бумаги (13.10, решение владельца):
 * `<org>/briefing/<id>/paper-sig-<участник>-<время>.jpg`. В Nachweis оно стоит
 * картинкой в клетке ведомости, как подпись пальцем, — а не приложением
 * «Anlage», как скан листа на одного (`paper-<участник>-…`, до 13.10) и общий
 * лист (`sheet/…`). Со старым сканом не спутать: у него после `paper-` идёт
 * uuid, а `s` — не hex.
 */
export function isPaperSignaturePath(path: string | null | undefined): boolean {
  return typeof path === "string" && /^[^/]+\/briefing\/[^/]+\/paper-sig-[^/]+$/.test(path);
}

/**
 * Исходный кадр, из которого вырезана подпись: лежит рядом под тем же именем с
 * `paper-src-`. В документ не печатается, но остаётся в системе — вырезка сама
 * не показывает, под чем человек расписался, а после закрытия ведомости лист
 * уже не дозагрузить (прогулка 13.10, Б1).
 */
export function paperSourcePath(signaturePath: string): string {
  return signaturePath.replace(/\/paper-sig-([^/]+)\.[a-z]+$/, "/paper-src-$1.jpg");
}

/**
 * Пропорции рамки обрезки, ширина к высоте. Стартовая — 3:1, под клетку
 * ведомости; но рамка свободная: подпись бывает высокой и узкой (настоящие
 * снимки 13.10 — росчерк вдвое выше своей ширины), и в рамку 3:1 она влезала
 * только вместе с фамилией, линиями бланка и печатью. Пределы отсекают полоску
 * и столбик, в которых подписи быть не может.
 */
export const PAPER_SIGNATURE_ASPECT = 3;
export const PAPER_SIGNATURE_ASPECT_MIN = 0.5;
export const PAPER_SIGNATURE_ASPECT_MAX = 5;
