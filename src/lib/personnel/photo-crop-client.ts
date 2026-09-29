"use client";

// Фото сотрудника: браузер сам вырезает квадрат по выбранному фокусу, ужимает
// до 400×400 JPEG (~30–80 КБ) и кладёт в бакет — мимо server action, у которого
// лимит тела 2 МБ (фото с телефона весит 2–6 МБ). HEIC с iPhone декодирует тот
// же `toBitmap`, что у фото повреждений; поворот по EXIF браузер учитывает сам
// (`createImageBitmap`, imageOrientation: from-image).
import { toBitmap } from "@/lib/fleet/photo-upload";
import { checkUploadFile } from "@/lib/storage/upload-rules";
import { PHOTO_SIDE, squareCrop } from "@/lib/personnel/photo-crop";

export async function cropPhotoToJpeg(file: File, focusX: number, focusY: number): Promise<Blob> {
  const problem = checkUploadFile(file, "image");
  if (problem) throw new Error(problem);
  let bitmap: ImageBitmap;
  try {
    bitmap = await toBitmap(file);
  } catch (e) {
    console.error("[photo] decode failed:", file.type || "(no type)", file.size, e);
    throw new Error("compress_failed");
  }
  const { left, top, side } = squareCrop(bitmap.width, bitmap.height, focusX, focusY);
  const canvas = document.createElement("canvas");
  canvas.width = PHOTO_SIDE;
  canvas.height = PHOTO_SIDE;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("compress_failed");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, left, top, side, side, 0, 0, PHOTO_SIDE, PHOTO_SIDE);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
  if (!blob) throw new Error("compress_failed");
  return blob;
}

/**
 * Превью для кадрирования — из УЖЕ раскодированной картинки, а не из исходного
 * файла: Chrome не показывает HEIC с iPhone (в том числе с именем «.jpeg»), и
 * человек кадрировал пустой квадрат (29.09). Не раскодировалось — отказ сразу при
 * выборе файла, а не «попробуй ещё раз» после нажатия.
 */
export async function photoPreviewUrl(file: File): Promise<string> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await toBitmap(file);
  } catch (e) {
    console.error("[photo] decode failed:", file.type || "(no type)", file.size, e);
    throw new Error("compress_failed");
  }
  const scale = Math.min(1, 800 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("compress_failed");
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
  if (!blob) throw new Error("compress_failed");
  return URL.createObjectURL(blob);
}
