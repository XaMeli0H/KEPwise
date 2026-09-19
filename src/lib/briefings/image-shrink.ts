"use client";

// Сжатие фото бумажной подписи прямо в браузере, до отправки.
//
// Зачем: скан едет data URL'ом через server action, а у него потолок
// `bodySizeLimit: 2mb` (next.config.ts), причём base64 ещё на треть больше
// файла. Фото с телефона — 5–30 МБ, и человек упирался в «файл слишком
// большой» на каждом листе. Уменьшать снимок руками посреди обхода никто не
// будет, поэтому уменьшает программа.
//
// Качество: лист с подписью читается с запасом при длинной стороне 2000 px,
// это 300–700 КБ в JPEG. Если не уложились — уменьшаем сторону и качество
// ступенями, пока не влезем. Белая заливка под изображением: PNG с телефона
// бывает с прозрачностью, а в JPEG она станет чёрной.

/** Вписать размеры в квадрат `max`, сохранив пропорции. Чистая функция. */
export function fitSize(w: number, h: number, max: number): { w: number; h: number } {
  if (w <= 0 || h <= 0) return { w: 1, h: 1 };
  if (w <= max && h <= max) return { w, h };
  const k = w >= h ? max / w : max / h;
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

/** Ступени «сторона × качество»: сначала щадящие, дальше жёстче. */
const STEPS: { side: number; quality: number }[] = [
  { side: 2000, quality: 0.82 },
  { side: 2000, quality: 0.7 },
  { side: 1600, quality: 0.7 },
  { side: 1280, quality: 0.62 },
  { side: 1000, quality: 0.55 },
];

async function decode(file: File): Promise<ImageBitmap | HTMLImageElement> {
  if (typeof createImageBitmap === "function") return createImageBitmap(file);
  // Запасной путь для старых браузеров.
  const url = URL.createObjectURL(file);
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("image_decode_failed"));
      img.src = url;
    });
  } finally {
    // Отзываем после загрузки: сам объект уже в памяти.
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

/**
 * Возвращает data URL сжатого JPEG, влезающий в `maxLength` символов
 * (сравниваем длину строки — ровно её и проверяет сервер).
 * Бросает `image_too_large`, если не уложились даже на последней ступени.
 */
export async function shrinkImageToDataUrl(file: File, maxLength: number): Promise<string> {
  const source = await decode(file);
  const width = "width" in source ? source.width : 0;
  const height = "height" in source ? source.height : 0;

  try {
    let last = "";
    for (const step of STEPS) {
      const size = fitSize(width, height, step.side);
      const canvas = document.createElement("canvas");
      canvas.width = size.w;
      canvas.height = size.h;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("canvas_unavailable");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, size.w, size.h);
      ctx.drawImage(source as CanvasImageSource, 0, 0, size.w, size.h);
      last = canvas.toDataURL("image/jpeg", step.quality);
      if (last.length <= maxLength) return last;
    }
    throw new Error("image_too_large");
  } finally {
    if ("close" in source && typeof source.close === "function") source.close();
  }
}
