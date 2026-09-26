import { describe, expect, it } from "vitest";
import { exifDateToLocal, readExifMoment } from "./exif-time";

/**
 * Минимальный JPEG с APP1/EXIF: IFD0 → (ExifIFD → DateTimeOriginal [+ Offset])
 * или IFD0 → DateTime. Собираем руками, чтобы проверять и порядок байт II/MM.
 */
function jpegWithExif(opts: { le: boolean; original?: string; offset?: string; ifd0DateTime?: string }): ArrayBuffer {
  const bytes: number[] = [];
  const le = opts.le;
  const u16 = (n: number) => (le ? [n & 0xff, (n >> 8) & 0xff] : [(n >> 8) & 0xff, n & 0xff]);
  const u32 = (n: number) =>
    le
      ? [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff]
      : [(n >>> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
  const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0)).concat([0]);

  // TIFF: заголовок 8 байт, IFD0 с 8-го.
  const tiff: number[] = [];
  tiff.push(...(le ? [0x49, 0x49] : [0x4d, 0x4d]), ...u16(42), ...u32(8));
  const ifd0Tags: [number, number, number, number[]][] = []; // tag, type, count, value(4 bytes or data)
  const data: { at: number; bytes: number[] }[] = [];
  const hasExif = Boolean(opts.original);
  const ifd0Count = (hasExif ? 1 : 0) + (opts.ifd0DateTime ? 1 : 0);
  const ifd0Size = 2 + ifd0Count * 12 + 4;
  let cursor = 8 + ifd0Size;
  let exifIfdAt = 0;
  if (opts.ifd0DateTime) {
    const b = ascii(opts.ifd0DateTime);
    data.push({ at: cursor, bytes: b });
    ifd0Tags.push([0x0132, 2, b.length, u32(cursor)]);
    cursor += b.length;
  }
  if (hasExif) {
    exifIfdAt = cursor;
    ifd0Tags.push([0x8769, 4, 1, u32(exifIfdAt)]);
  }
  tiff.push(...u16(ifd0Tags.length));
  for (const [tag, type, count, val] of ifd0Tags.sort((a, b) => a[0] - b[0])) {
    tiff.push(...u16(tag), ...u16(type), ...u32(count), ...val);
  }
  tiff.push(...u32(0));
  for (const d of data) tiff.push(...d.bytes);
  if (hasExif) {
    const exifTags: [number, number[]][] = [[0x9003, ascii(opts.original!)]];
    if (opts.offset) exifTags.push([0x9011, ascii(opts.offset)]);
    const exifSize = 2 + exifTags.length * 12 + 4;
    let dataAt = exifIfdAt + exifSize;
    const tail: number[] = [];
    tiff.push(...u16(exifTags.length));
    for (const [tag, b] of exifTags) {
      tiff.push(...u16(tag), ...u16(2), ...u32(b.length), ...u32(dataAt));
      tail.push(...b);
      dataAt += b.length;
    }
    tiff.push(...u32(0), ...tail);
  }

  const app1 = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
  const len = app1.length + 2;
  bytes.push(0xff, 0xd8, 0xff, 0xe1, (len >> 8) & 0xff, len & 0xff, ...app1, 0xff, 0xd9);
  return new Uint8Array(bytes).buffer;
}

describe("время съёмки из EXIF", () => {
  it("DateTimeOriginal и смещение, порядок Motorola (MM)", () => {
    const buf = jpegWithExif({ le: false, original: "2026:09:26 08:41:07", offset: "+02:00" });
    expect(readExifMoment(buf)).toEqual({ local: "2026-09-26T08:41", offset: "+02:00" });
  });

  it("DateTimeOriginal без смещения, порядок Intel (II) — пояс применит сервер", () => {
    const buf = jpegWithExif({ le: true, original: "2026:09:25 23:50:00" });
    expect(readExifMoment(buf)).toEqual({ local: "2026-09-25T23:50", offset: null });
  });

  it("нет DateTimeOriginal — берём DateTime из IFD0", () => {
    const buf = jpegWithExif({ le: true, ifd0DateTime: "2026:09:20 10:05:00" });
    expect(readExifMoment(buf)).toEqual({ local: "2026-09-20T10:05", offset: null });
  });

  it("не JPEG, пустой и битый файл — null, а не исключение", () => {
    expect(readExifMoment(new Uint8Array([0x89, 0x50, 0x4e, 0x47]).buffer)).toBeNull();
    expect(readExifMoment(new ArrayBuffer(0))).toBeNull();
    expect(readExifMoment(new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x40, 0x45]).buffer)).toBeNull();
  });

  it("нули камеры без часов — неизвестно", () => {
    expect(exifDateToLocal("0000:00:00 00:00:00")).toBeNull();
    expect(exifDateToLocal("2026:13:01 10:00:00")).toBeNull();
    expect(exifDateToLocal("2026:09:26 08:41:07")).toBe("2026-09-26T08:41");
  });
});
