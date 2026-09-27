// Чистая часть шторки со свободной высотой (карта KEPgeo, просьба владельца
// 27.09): человек тянет шторку за ручку, шапку или список и отпускает где
// угодно — она остаётся там. Никаких трёх положений: только мягкое
// прилипание у самых краёв и короткий «доезд» по скорости пальца.
//
// Здесь только арифметика — без DOM и без React, чтобы её можно было
// проверить тестом. Высота везде — в пикселях от низа области карты;
// скорость — в пикселях за миллисекунду, «+» значит «шторка растёт»
// (палец идёт вверх).

export interface SheetBounds {
  /** Свёрнута: видна ручка и одна строка — карта почти целиком. */
  min: number;
  /** Развёрнута: до верха области, с небольшим зазором. */
  max: number;
}

/** Ближе этого к краю — шторка доезжает до края сама (не «застревает» в 6 px от низа). */
export const EDGE_SNAP_PX = 24;
/** Резкий взмах — сразу до края в сторону взмаха, как у Apple Maps. */
export const FLICK_PX_PER_MS = 1.1;
/** Лёгкая инерция: сколько миллисекунд «доезда» даёт скорость пальца… */
export const GLIDE_MS = 90;
/** …и не дальше этого — шторка остаётся примерно там, где её отпустили. */
export const GLIDE_MAX_PX = 120;
/** Насколько можно утянуть ниже минимума (с сопротивлением) до отпускания. */
export const OVERDRAG_PX = 48;
/** Считаем скорость по последним N миллисекундам движения. */
export const VELOCITY_WINDOW_MS = 100;
/** Движение меньше этого — ещё нажатие, а не перетаскивание. */
export const DRAG_SLOP_PX = 6;

export function sheetBounds(areaHeight: number, minPx: number, topGapPx: number): SheetBounds {
  const area = Math.max(0, areaHeight);
  const max = Math.max(0, area - topGapPx);
  return { min: Math.min(Math.max(0, minPx), max), max };
}

export function clampHeight(h: number, b: SheetBounds): number {
  if (!Number.isFinite(h)) return b.min;
  return Math.min(b.max, Math.max(b.min, h));
}

/**
 * Высота во время перетаскивания. Выше максимума — жёсткий упор (шторка
 * не отрывается от низа экрана), ниже минимума — пружина: тянется, но всё
 * туже, и не дальше `OVERDRAG_PX`.
 */
export function rubberband(h: number, b: SheetBounds, limit = OVERDRAG_PX): number {
  if (h >= b.min) return Math.min(h, b.max);
  const over = b.min - h;
  return b.min - limit * (1 - 1 / (1 + over / limit));
}

/** У самого края — к краю; в середине — ровно там, где отпустили. */
export function snapNearEdges(h: number, b: SheetBounds, threshold = EDGE_SNAP_PX): number {
  const c = clampHeight(h, b);
  if (c - b.min <= threshold) return b.min;
  if (b.max - c <= threshold) return b.max;
  return c;
}

/**
 * Где шторка остановится после отпускания. Резкий взмах — к краю; иначе
 * короткий доезд по скорости (без него при `reducedMotion`), зажим и
 * прилипание у краёв.
 */
export function releaseHeight(h: number, velocity: number, b: SheetBounds, opts: { reducedMotion?: boolean } = {}): number {
  const v = Number.isFinite(velocity) ? velocity : 0;
  if (Math.abs(v) >= FLICK_PX_PER_MS) return v > 0 ? b.max : b.min;
  const glide = opts.reducedMotion ? 0 : Math.max(-GLIDE_MAX_PX, Math.min(GLIDE_MAX_PX, v * GLIDE_MS));
  return snapNearEdges(h + glide, b);
}

export interface DragSample {
  /** Время события, мс. */
  t: number;
  /** Высота шторки в этот момент. */
  h: number;
}

/**
 * Скорость по последним `VELOCITY_WINDOW_MS`: сравниваем последний замер с
 * самым ранним в окне. Пауза пальца перед отпусканием даёт ноль — шторка
 * остаётся где стоит, а не «вспоминает» давний рывок.
 */
export function velocityFrom(samples: readonly DragSample[], windowMs = VELOCITY_WINDOW_MS): number {
  if (samples.length < 2) return 0;
  const last = samples[samples.length - 1];
  let first = last;
  for (let i = samples.length - 2; i >= 0; i--) {
    if (last.t - samples[i].t > windowMs) break;
    first = samples[i];
  }
  const dt = last.t - first.t;
  if (dt <= 0) return 0;
  return (last.h - first.h) / dt;
}

/** Шаг клавиатуры: стрелка меняет высоту на долю диапазона, у краёв — до края. */
export function stepHeight(h: number, dir: 1 | -1, b: SheetBounds, step: number): number {
  return snapNearEdges(h + dir * step, b, Math.min(EDGE_SNAP_PX, step / 2));
}

/** Свёрнута ли шторка (с допуском на округление). */
export function isCollapsed(h: number, b: SheetBounds): boolean {
  return h <= b.min + 4;
}

/**
 * Нажатие на ручку: свёрнутая — раскрыть до последней открытой высоты
 * (или до середины), открытая — свернуть.
 */
export function toggleHeight(h: number, b: SheetBounds, lastOpen: number | null): number {
  if (!isCollapsed(h, b)) return b.min;
  const target = lastOpen !== null && lastOpen > b.min + 4 ? lastOpen : (b.min + b.max) / 2;
  return clampHeight(target, b);
}

/** Для `aria-valuenow`: 0 — свёрнута, 100 — развёрнута. */
export function heightPercent(h: number, b: SheetBounds): number {
  const span = b.max - b.min;
  if (span <= 0) return 100;
  return Math.round(((clampHeight(h, b) - b.min) / span) * 100);
}

/** Высоту на сессию храним долей области: с плашкой сверху область ниже, доля — та же. */
export function parseStoredFraction(raw: string | null | undefined): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0 || n > 1) return null;
  return n;
}

/**
 * Жест в списке шторки (как у Apple Maps): тянут вниз, а список уже в самом
 * верху — едет шторка; список не прокручивается вовсе — едет шторка в обе
 * стороны; иначе — обычная прокрутка списка.
 */
export function decideListGesture(input: { dy: number; scrollTop: number; scrollable: boolean }): "sheet" | "scroll" {
  if (!input.scrollable) return "sheet";
  if (input.dy > 0 && input.scrollTop <= 0) return "sheet";
  return "scroll";
}

/**
 * Палец замер дольше этого перед отпусканием — скорости нет: шторка остаётся,
 * где её отпустили, а не «вспоминает» движение до паузы (iPhone 27.09: после
 * паузы шторка вдруг прыгала на 40–50 px).
 */
export const RELEASE_STALE_MS = 50;

/** Скорость в момент отпускания `at` (px/мс, «+» — шторка растёт). */
export function releaseVelocity(samples: readonly DragSample[], at: number, staleMs = RELEASE_STALE_MS): number {
  if (samples.length < 2) return 0;
  const last = samples[samples.length - 1];
  if (Number.isFinite(at) && at - last.t > staleMs) return 0;
  return velocityFrom(samples);
}

/**
 * Жёсткость пружины доезда (1/мс). Критическое затухание: без колебаний,
 * 95 % пути — за ~215 мс, до полпикселя с 300 px — за ~400 мс.
 */
export const SPRING_OMEGA = 0.022;
/** Кадр по умолчанию (мс): первый шаг доезда — сразу, а не «пустой» кадр. */
export const FRAME_MS = 1000 / 60;

/**
 * Доезд — пружина с критическим затуханием, а не CSS-переход: она стартует с
 * той точки и с той скоростью, где палец отпустил шторку, и время у неё идёт
 * от первого нарисованного кадра. CSS-переход на iPhone стартует по часам
 * главного потока: пока слой доезжает до экрана (2–3 кадра), время уже идёт,
 * и первый видимый кадр — рывок (разбор записи экрана владельца 27.09).
 *
 * `x0` — отклонение от цели (высота − цель), `v0` — скорость (px/мс),
 * `t` — мс с начала. Возвращает отклонение и скорость в момент `t`.
 */
export function springAt(x0: number, v0: number, t: number, omega = SPRING_OMEGA): { x: number; v: number } {
  const time = Math.max(0, t);
  const b = v0 + omega * x0;
  const e = Math.exp(-omega * time);
  return { x: (x0 + b * time) * e, v: (b - omega * (x0 + b * time)) * e };
}

/** Доехала: ближе полупикселя и почти без скорости. */
export function springSettled(x: number, v: number): boolean {
  return Math.abs(x) < 0.5 && Math.abs(v) < 0.02;
}
