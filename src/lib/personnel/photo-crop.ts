// Кадрирование фото сотрудника в квадрат — чистая арифметика, общая для
// превью (object-position) и для самой обрезки в браузере.
//
// focusX/focusY (0..100) — куда «сдвинуть» квадрат: 0 — влево/вверх,
// 100 — вправо/вниз. Совпадает с `object-position: X% Y%` у превью, поэтому
// человек получает ровно тот кадр, который видел.

/** Сторона готового фото: 400×400 хватает аватару в списке и в карточке. */
export const PHOTO_SIDE = 400;

/** Потолок того, что сервер примет в бакете: квадрат 400 px в JPEG — ~30–80 КБ. */
export const PHOTO_STORED_MAX_BYTES = 1024 * 1024;

export function clampPct(v: number): number {
  return Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : 50;
}

/** Квадрат внутри кадра width×height со смещением по фокусу. */
export function squareCrop(
  width: number,
  height: number,
  focusX = 50,
  focusY = 50,
): { left: number; top: number; side: number } {
  const side = Math.min(width, height);
  return {
    side,
    left: Math.round((width - side) * (clampPct(focusX) / 100)),
    top: Math.round((height - side) * (clampPct(focusY) / 100)),
  };
}
