// src/lib/briefings/paper-signature-server.ts — фото подписи с бумаги (13.10).
//
// Вырезку делает браузер (рамка 3:1), но верить ему нельзя: старый или
// подделанный клиент пришлёт под видом подписи лист A4 — и в клетке ведомости
// снова будет серое пятно, от которого ушли 05.10. Поэтому размеры сверяет
// сервер, а перед печатью бумага приводится к белому.
import sharp from "sharp";
import { assertRasterBytes } from "@/lib/storage/raster-bytes";
import { PAPER_SIGNATURE_ASPECT_MAX, PAPER_SIGNATURE_ASPECT_MIN } from "./paper-scan";

/** Допуск пропорции: округление canvas даёт доли пикселя. */
const ASPECT_MIN = PAPER_SIGNATURE_ASPECT_MIN * 0.97;
const ASPECT_MAX = PAPER_SIGNATURE_ASPECT_MAX * 1.03;
/** Стороны вырезки, px: браузер отдаёт длинную сторону 900. */
const MIN_SIDE = 120;
const MAX_SIDE = 1600;
/**
 * Длинная сторона картинки в документе. Клетка ~130 pt: 420 px — это 230 точек
 * на дюйм при печати, а файл втрое легче, чем при 600 (ведомость на 60 фото
 * подписей весила 6 МБ и не уходила почтой — /qa 13.10).
 */
const PRINT_WIDTH = 420;
/** Цветов в палитре: бумага белая, чернила — один оттенок с переходами. */
const PRINT_COLOURS = 24;
/** Усиление контраста вокруг белого: 1 — без изменений. */
const INK_CONTRAST = 1.7;
/** Поля для оценки фона у края вырезки, px. */
const PAD = 64;

/**
 * Разброс яркости, ниже которого в рамке только бумага. Чистый лист даёт 1–3
 * (шум и сжатие), росчерк ручкой — от 8 и выше.
 */
const MIN_INK_STDEV = 5;

export type PaperSignatureCheck = "ok" | "not_signature" | "empty";

/**
 * Что прислали под видом подписи: вырезка разумного размера и пропорции (не
 * исходный снимок на несколько тысяч пикселей), и на ней есть росчерк, а не
 * пустая бумага — рамка съехала мимо подписи, и в ведомости стояла бы
 * «подпись», которой нет. Лист целиком по пропорции от высокой подписи не
 * отличить: от него защищает рамка в браузере, а не эта проверка.
 */
export async function checkPaperSignature(buf: Buffer): Promise<PaperSignatureCheck> {
  try {
    assertRasterBytes(buf); // файл от человека: только растровый формат (raster-bytes.ts)
    const { width, height } = await sharp(buf).metadata();
    if (!width || !height) return "not_signature";
    const aspect = width / height;
    if (Math.min(width, height) < MIN_SIDE || Math.max(width, height) > MAX_SIDE) return "not_signature";
    if (aspect < ASPECT_MIN || aspect > ASPECT_MAX) return "not_signature";
    const stats = await sharp(buf).greyscale().stats();
    return stats.channels[0].stdev < MIN_INK_STDEV ? "empty" : "ok";
  } catch {
    return "not_signature";
  }
}

/**
 * Картинка для клетки ведомости — только для показа, файл в хранилище не
 * меняется. Бумага приводится к белому делением на собственный размытый фон:
 * тень от руки, желтизна и неровный свет лампы в депо гаснут по всей вырезке, а
 * не только «в среднем» (общий `normalise` оставлял серый угол рядом с чистыми
 * подписями пальцем). Росчерк тонкий и на размытый фон почти не влияет; цвет
 * чернил сохраняется — синяя ручка отличает оригинал от копии.
 * PNG — рендерер читает его размеры.
 */
export async function preparePaperSignature(input: Buffer): Promise<Buffer> {
  assertRasterBytes(input); // файл от человека: только растровый формат (raster-bytes.ts)
  const base = await sharp(input)
    .rotate()
    .flatten({ background: "#ffffff" })
    .toColourspace("srgb")
    .resize(PRINT_WIDTH, PRINT_WIDTH, { fit: "inside", withoutEnlargement: true })
    .png()
    .toBuffer();
  // «colour-dodge» с негативом фона — это деление на фон: бумага → белый.
  // Поля зеркалом на время размытия: у самого края фон иначе оценивается по
  // половине окна, и после усиления контраста там остаётся серая дымка.
  const { width = PRINT_WIDTH, height = PRINT_WIDTH / 3 } = await sharp(base).metadata();
  const background = await sharp(
    await sharp(base).extend({ top: PAD, bottom: PAD, left: PAD, right: PAD, extendWith: "mirror" }).blur(28).toBuffer(),
  )
    .extract({ left: PAD, top: PAD, width, height })
    .negate({ alpha: false })
    .toBuffer();
  return sharp(base)
    .composite([{ input: background, blend: "colour-dodge" }])
    .removeAlpha()
    // Белое остаётся белым, чернила темнеют: после деления на фон росчерк
    // ручкой бледнее подписи пальцем, а в клетке он всего два сантиметра.
    .linear(INK_CONTRAST, 255 * (1 - INK_CONTRAST))
    .png({ compressionLevel: 9, palette: true, colours: PRINT_COLOURS, dither: 0 })
    .toBuffer();
}
