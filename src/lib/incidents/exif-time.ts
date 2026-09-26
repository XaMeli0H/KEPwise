// src/lib/incidents/exif-time.ts — время съёмки из EXIF JPEG (находка прогулки A2).
//
// Зачем: `compressImage` перерисовывает снимок через canvas, и EXIF пропадает.
// Кадровик грузит снимки из мессенджера водителя назавтра, и без этого бланк
// печатал бы время загрузки как время снимка — страховая сравнивает его с
// временем ДТП. Поэтому время читается из ИСХОДНОГО файла, до сжатия.
//
// Только JPEG (Safari при выборе из галереи сам перекодирует HEIC в JPEG и
// EXIF сохраняет). HEIC в Chrome и файлы без метаданных — `null`, и это честно:
// бланк тогда пишет «hochgeladen», а не выдумывает «aufgenommen».
//
// Чистая функция над байтами: ни DOM, ни часовых поясов. Пояс применяет сервер
// (localToUtcIso в поясе фирмы), если в EXIF нет OffsetTimeOriginal.

export interface ExifMoment {
  /** Локальная минута съёмки: `2026-09-26T08:41`. */
  local: string;
  /** Смещение из OffsetTimeOriginal (`+02:00`), если камера его записала. */
  offset: string | null;
}

const TAG_EXIF_IFD = 0x8769;
const TAG_DATETIME = 0x0132;
const TAG_DATETIME_ORIGINAL = 0x9003;
const TAG_OFFSET_ORIGINAL = 0x9011;

/** Сколько байт начала файла достаточно: APP1 с EXIF стоит сразу за SOI. */
export const EXIF_HEAD_BYTES = 256 * 1024;

export function readExifMoment(buf: ArrayBuffer): ExifMoment | null {
  try {
    return parse(new DataView(buf));
  } catch {
    // Битый EXIF — не повод отказать в загрузке снимка: время просто неизвестно.
    return null;
  }
}

function parse(v: DataView): ExifMoment | null {
  if (v.byteLength < 4 || v.getUint16(0) !== 0xffd8) return null;
  let pos = 2;
  while (pos + 4 <= v.byteLength) {
    if (v.getUint8(pos) !== 0xff) return null;
    const marker = v.getUint8(pos + 1);
    // SOS / EOI — дальше сжатые данные, EXIF уже не встретится.
    if (marker === 0xda || marker === 0xd9) return null;
    const size = v.getUint16(pos + 2);
    if (marker === 0xe1 && isExifHeader(v, pos + 4)) {
      return readTiff(v, pos + 10, Math.min(v.byteLength, pos + 2 + size));
    }
    pos += 2 + size;
  }
  return null;
}

function isExifHeader(v: DataView, at: number): boolean {
  if (at + 6 > v.byteLength) return false;
  // «Exif\0\0»
  return (
    v.getUint32(at) === 0x45786966 && v.getUint16(at + 4) === 0x0000
  );
}

function readTiff(v: DataView, tiff: number, end: number): ExifMoment | null {
  const order = v.getUint16(tiff);
  const le = order === 0x4949; // «II» — Intel
  if (!le && order !== 0x4d4d) return null;
  const u16 = (o: number) => v.getUint16(o, le);
  const u32 = (o: number) => v.getUint32(o, le);
  if (u16(tiff + 2) !== 42) return null;

  const ifd = (offset: number) => {
    const tags = new Map<number, { type: number; count: number; valueAt: number }>();
    const start = tiff + offset;
    if (start + 2 > end) return tags;
    const n = u16(start);
    for (let i = 0; i < n; i++) {
      const e = start + 2 + i * 12;
      if (e + 12 > end) break;
      const type = u16(e + 2);
      const count = u32(e + 4);
      // ASCII длиннее 4 байт лежит по смещению, короче — прямо в записи.
      const valueAt = type === 2 && count > 4 ? tiff + u32(e + 8) : e + 8;
      tags.set(u16(e), { type, count, valueAt });
    }
    return tags;
  };

  const ascii = (tag: { type: number; count: number; valueAt: number } | undefined) => {
    if (!tag || tag.type !== 2 || tag.valueAt + tag.count > end) return null;
    let s = "";
    for (let i = 0; i < tag.count; i++) {
      const c = v.getUint8(tag.valueAt + i);
      if (c === 0) break;
      s += String.fromCharCode(c);
    }
    return s;
  };

  const ifd0 = ifd(u32(tiff + 4));
  const exifPtr = ifd0.get(TAG_EXIF_IFD);
  const exif = exifPtr ? ifd(u32(exifPtr.valueAt)) : new Map();
  const raw = ascii(exif.get(TAG_DATETIME_ORIGINAL)) ?? ascii(ifd0.get(TAG_DATETIME));
  const local = raw ? exifDateToLocal(raw) : null;
  if (!local) return null;
  const off = ascii(exif.get(TAG_OFFSET_ORIGINAL));
  return { local, offset: off && /^[+-]\d{2}:\d{2}$/.test(off) ? off : null };
}

/** `2026:09:26 08:41:07` → `2026-09-26T08:41`; нули камеры без часов — `null`. */
export function exifDateToLocal(raw: string): string | null {
  const m = raw.trim().match(/^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2})/);
  if (!m) return null;
  const [, y, mo, d, h, mi] = m;
  if (y === "0000" || Number(mo) < 1 || Number(mo) > 12 || Number(d) < 1 || Number(d) > 31) return null;
  if (Number(h) > 23 || Number(mi) > 59) return null;
  return `${y}-${mo}-${d}T${h}:${mi}`;
}
