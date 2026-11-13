// Картинка по первым байтам, а не по заявленному типу.
//
// Тип файла в хранилище — то, что назвал браузер при загрузке: под видом `image/jpeg`
// туда можно положить что угодно. sharp формат определяет сам и молча возьмётся за SVG,
// HEIF или TIFF — а именно в их разборщиках (librsvg, libheif) были уязвимости уровня
// «выполнение кода на сервере» (проверка безопасности 12.11, GHSA-wq5f-xc86-pv6w).
// Наш загрузчик кладёт только сжатое фото JPEG, подписи — PNG; WebP оставлен ради старых
// фото, залитых до единого загрузчика. Поэтому всё, что пришло от человека, перед sharp
// сверяется по сигнатуре: ничего, кроме этих трёх растровых форматов, до разборщиков не
// доходит.

export type RasterKind = "jpeg" | "png" | "webp";

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export function rasterKind(bytes: Uint8Array): RasterKind | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  if (bytes.length >= PNG.length && PNG.every((b, i) => bytes[i] === b)) return "png";
  // RIFF....WEBP
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return "webp";
  }
  return null;
}

/** Бросает на всём, что не JPEG, PNG или WebP. Вызывать перед sharp на файле от человека. */
export function assertRasterBytes(bytes: Uint8Array): void {
  if (!rasterKind(bytes)) throw new Error("unsupported image bytes: only JPEG, PNG and WebP are processed");
}
