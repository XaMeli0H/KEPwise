"use client";

// Шторка со свободной высотой: тянут за шапку (указатель — палец, мышь, перо)
// или за список (касание, только когда список наверху или не прокручивается),
// отпускают — шторка остаётся там. Арифметика — в `sheet-drag.ts`.
//
// Почему так устроено (60 кадров):
//  - во время жеста шторка ставится на полную высоту и едет `transform`
//    раз в кадр (`requestAnimationFrame`) — ни одного пересчёта раскладки
//    на кадр; высота в раскладке меняется один раз — после отпускания;
//  - React во время жеста не перерисовывается: высота живёт в ref, в
//    состояние попадает только итог (для aria, кнопок и карты);
//  - «доезд» после отпускания — CSS-переход того же `transform`, длительность
//    под скорость пальца (`settleDuration`); при `prefers-reduced-motion` —
//    без перехода и без инерции;
//  - карточки внутри шторки — без своего стекла (globals.css, `.app-sheet
//    .bg-card`): три-четыре десятка слоёв с размытием на iPhone и были
//    «рывками», хотя главный поток простаивал.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import {
  clampHeight,
  DRAG_SLOP_PX,
  isCollapsed,
  parseStoredFraction,
  releaseHeight,
  rubberband,
  settleDuration,
  sheetBounds,
  stepHeight,
  toggleHeight,
  velocityFrom,
  decideListGesture,
  heightPercent,
  type DragSample,
  type SheetBounds,
} from "./sheet-drag";

const SETTLE_MS = 260;
const SETTLE_EASE = "cubic-bezier(0.2, 0.8, 0.2, 1)";

export interface SheetDragOptions {
  /** Область, в которой живёт шторка (её высота — 100 %). */
  areaRef: RefObject<HTMLElement | null>;
  /** Сама шторка: ей ставятся height/transform. */
  sheetRef: RefObject<HTMLElement | null>;
  /** Прокручиваемое тело шторки: жест вниз у его верха двигает шторку. */
  scrollRef: RefObject<HTMLElement | null>;
  /** Низ этого элемента — минимальная высота (ручка + одна строка). */
  peekRef: RefObject<HTMLElement | null>;
  /** Ключ sessionStorage для высоты на сессию. */
  storageKey: string;
  /** Доля области при первом открытии. */
  defaultFraction?: number;
  /** Зазор сверху при полной высоте. */
  topGapPx?: number;
}

export interface SheetDrag {
  /** Итоговая высота в px; null — ещё не измерили (первый кадр). */
  height: number | null;
  bounds: SheetBounds | null;
  /** Высота области карты (для отступов карты). */
  areaHeight: number;
  collapsed: boolean;
  percent: number;
  /** Плавно поставить высоту (px); без анимации при reduced motion. */
  animateTo: (px: number) => void;
  /** Высота долей области: 0.5 — половина. */
  animateToFraction: (fraction: number) => void;
  /** Обработчики указателя для шапки шторки. */
  headerHandlers: {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => void;
  };
  /** Вешается на шторку: гасит «клик» в конце перетаскивания. */
  onClickCapture: (e: React.MouseEvent) => void;
  /** Ручка: клавиатура и нажатие. */
  handleProps: {
    onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => void;
    onClick: () => void;
  };
}

function readStored(key: string): number | null {
  try {
    return parseStoredFraction(window.sessionStorage.getItem(key));
  } catch {
    return null;
  }
}

function writeStored(key: string, fraction: number) {
  try {
    window.sessionStorage.setItem(key, fraction.toFixed(4));
  } catch {
    // Приватный режим или запрет хранилища — просто не помним.
  }
}

function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

interface Gesture {
  source: "pointer" | "touch";
  pointerId: number;
  startX: number;
  startY: number;
  startH: number;
  active: boolean;
  /** Касание в списке: решение «шторка или прокрутка» принимается один раз. */
  mode: "sheet" | "scroll" | null;
  samples: DragSample[];
}

export function useSheetDrag(opts: SheetDragOptions): SheetDrag {
  const { areaRef, sheetRef, scrollRef, peekRef, storageKey, defaultFraction = 0.5, topGapPx = 8 } = opts;
  const [height, setHeight] = useState<number | null>(null);
  const [bounds, setBounds] = useState<SheetBounds | null>(null);
  const [areaHeight, setAreaHeight] = useState(0);

  const boundsRef = useRef<SheetBounds | null>(null);
  const areaRef2 = useRef(0);
  const heightRef = useRef<number | null>(null);
  const fractionRef = useRef<number | null>(null);
  const lastOpenRef = useRef<number | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const raf = useRef(0);
  const liveH = useRef(0);
  const settling = useRef<{ timer: number; done: () => void } | null>(null);
  const suppressClick = useRef(false);

  const commit = useCallback(
    (h: number) => {
      heightRef.current = h;
      setHeight(h);
      const b = boundsRef.current;
      if (b && !isCollapsed(h, b)) lastOpenRef.current = h;
      if (areaRef2.current > 0) {
        const f = h / areaRef2.current;
        fractionRef.current = f;
        writeStored(storageKey, f);
      }
    },
    [storageKey],
  );

  // ── Замер области: ResizeObserver, до первой отрисовки ──────────────────
  useLayoutEffect(() => {
    const area = areaRef.current;
    if (!area) return;
    const measure = () => {
      const areaH = area.clientHeight;
      const peek = peekRef.current;
      const sheet = sheetRef.current;
      // Минимум — низ «строки подглядывания» внутри шторки + небольшой запас.
      const minPx = peek && sheet ? peek.offsetTop + peek.offsetHeight + 6 : 96;
      const b = sheetBounds(areaH, minPx, topGapPx);
      areaRef2.current = areaH;
      boundsRef.current = b;
      setAreaHeight(areaH);
      setBounds(b);
      // Во время жеста или доезда не дёргаем: итог и так пересчитается.
      if (gesture.current?.active || settling.current) return;
      if (fractionRef.current === null) fractionRef.current = readStored(storageKey) ?? defaultFraction;
      const h = clampHeight(fractionRef.current * areaH, b);
      heightRef.current = h;
      if (!isCollapsed(h, b) && lastOpenRef.current === null) lastOpenRef.current = h;
      setHeight(h);
      if (sheet) sheet.style.height = `${h}px`;
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(area);
    return () => ro.disconnect();
  }, [areaRef, peekRef, sheetRef, storageKey, defaultFraction, topGapPx]);

  // ── Кадр: только transform ───────────────────────────────────────────────
  const paint = useCallback(() => {
    raf.current = 0;
    const el = sheetRef.current;
    const b = boundsRef.current;
    if (!el || !b) return;
    el.style.transform = `translate3d(0, ${Math.round((b.max - liveH.current) * 10) / 10}px, 0)`;
  }, [sheetRef]);

  const schedule = useCallback(
    (h: number) => {
      liveH.current = h;
      if (!raf.current) raf.current = requestAnimationFrame(paint);
    },
    [paint],
  );

  /** Перевести шторку в режим «полная высота + сдвиг» с текущей высоты. */
  const lift = useCallback(() => {
    const el = sheetRef.current;
    const b = boundsRef.current;
    if (!el || !b) return;
    const from = heightRef.current ?? b.min;
    liveH.current = from;
    el.style.transition = "none";
    el.style.willChange = "transform";
    el.style.height = `${b.max}px`;
    el.style.transform = `translate3d(0, ${b.max - from}px, 0)`;
  }, [sheetRef]);

  const finish = useCallback(
    (target: number) => {
      const el = sheetRef.current;
      if (raf.current) {
        cancelAnimationFrame(raf.current);
        raf.current = 0;
      }
      settling.current = null;
      if (el) {
        el.style.transition = "";
        el.style.transform = "";
        el.style.willChange = "";
        el.style.height = `${target}px`;
      }
      commit(target);
    },
    [sheetRef, commit],
  );

  const settle = useCallback(
    (target: number, velocity?: number) => {
      const el = sheetRef.current;
      const b = boundsRef.current;
      if (!el || !b) return;
      if (settling.current) {
        window.clearTimeout(settling.current.timer);
        settling.current = null;
      }
      if (raf.current) {
        cancelAnimationFrame(raf.current);
        raf.current = 0;
      }
      if (prefersReducedMotion() || Math.abs(target - liveH.current) < 1) {
        finish(target);
        return;
      }
      // После жеста — длительность под скорость пальца (стык без рывка);
      // клавиатура и нажатие на ручку — ровный доезд.
      const ms = velocity === undefined ? SETTLE_MS : settleDuration(target - liveH.current, velocity);
      el.style.transition = `transform ${ms}ms ${SETTLE_EASE}`;
      el.style.transform = `translate3d(0, ${b.max - target}px, 0)`;
      liveH.current = target;
      const done = () => finish(target);
      const onEnd = (e: TransitionEvent) => {
        if (e.target !== el || e.propertyName !== "transform") return;
        el.removeEventListener("transitionend", onEnd);
        if (settling.current?.done === done) {
          window.clearTimeout(settling.current.timer);
          done();
        }
      };
      el.addEventListener("transitionend", onEnd);
      // Страховка: transitionend не приходит, если вкладку свернули.
      const timer = window.setTimeout(() => {
        el.removeEventListener("transitionend", onEnd);
        if (settling.current?.done === done) done();
      }, ms + 80);
      settling.current = { timer, done };
    },
    [sheetRef, finish],
  );

  const animateTo = useCallback(
    (px: number) => {
      const el = sheetRef.current;
      const b = boundsRef.current;
      if (!el || !b || gesture.current?.active) return;
      const target = clampHeight(px, b);
      if (heightRef.current !== null && Math.abs(target - heightRef.current) < 1 && !settling.current) return;
      if (prefersReducedMotion()) {
        finish(target);
        return;
      }
      if (!settling.current) {
        lift();
        // Одно чтение раскладки на дискретное действие (не на кадр): без него
        // браузер склеит «откуда» и «куда», и перехода не будет.
        void el.offsetHeight;
      }
      settle(target);
    },
    [sheetRef, lift, settle, finish],
  );

  const animateToFraction = useCallback(
    (fraction: number) => {
      if (areaRef2.current > 0) animateTo(fraction * areaRef2.current);
    },
    [animateTo],
  );

  // ── Жест: общее для указателя и касания ─────────────────────────────────
  const begin = useCallback(() => {
    const g = gesture.current;
    if (!g) return;
    if (settling.current) {
      // Схватили во время доезда — берём с той высоты, куда он ехал.
      window.clearTimeout(settling.current.timer);
      settling.current = null;
      const el = sheetRef.current;
      if (el) el.style.transition = "none";
      g.startH = liveH.current;
    } else {
      lift();
      g.startH = heightRef.current ?? g.startH;
    }
    g.active = true;
    suppressClick.current = true;
  }, [lift, sheetRef]);

  const move = useCallback(
    (dy: number, t: number) => {
      const g = gesture.current;
      const b = boundsRef.current;
      if (!g || !b) return;
      const h = rubberband(g.startH - dy, b);
      g.samples.push({ t, h });
      if (g.samples.length > 24) g.samples.splice(0, g.samples.length - 24);
      schedule(h);
    },
    [schedule],
  );

  const end = useCallback(
    (cancelled: boolean, at?: number) => {
      const g = gesture.current;
      gesture.current = null;
      const b = boundsRef.current;
      if (!g?.active || !b) return;
      // Палец замер перед отпусканием — событий движения нет, поэтому момент
      // отпускания добавляем замером: пауза даёт ноль, а не последний рывок.
      if (at !== undefined) g.samples.push({ t: at, h: liveH.current });
      const v = cancelled ? 0 : velocityFrom(g.samples);
      settle(releaseHeight(liveH.current, v, b, { reducedMotion: prefersReducedMotion() }), v);
    },
    [settle],
  );

  // ── Шапка: события указателя (палец, мышь, перо) ────────────────────────
  // Нажатие ловит шапка, а движение и отпускание — окно: быстрый рывок
  // мыши за кадр уходит с шапки на карту, и без этого жест терялся бы
  // (захват указателя до порога сломал бы нажатия на вкладки и чипы —
  // «клик» ушёл бы шапке, а не кнопке).
  const detachWindow = useRef<(() => void) | null>(null);

  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      // Касание в списке уже ведёт жест — второй палец на шапке его не перехватывает.
      if (gesture.current?.source === "touch") return;
      // Прошлый жест указателя не закрылся (отпустили за окном) — довести его.
      detachWindow.current?.();
      if (gesture.current?.active) end(true);
      gesture.current = null;
      suppressClick.current = false;
      const header = e.currentTarget;
      const g: Gesture = {
        source: "pointer",
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        startH: heightRef.current ?? 0,
        active: false,
        mode: "sheet",
        samples: [],
      };
      gesture.current = g;

      const onMove = (ev: PointerEvent) => {
        if (ev.pointerId !== g.pointerId || gesture.current !== g) return;
        const dx = ev.clientX - g.startX;
        const dy = ev.clientY - g.startY;
        if (!g.active) {
          if (Math.abs(dx) >= DRAG_SLOP_PX && Math.abs(dx) > Math.abs(dy)) {
            // Горизонталь — это лента чипов/вкладок, не шторка.
            detach();
            gesture.current = null;
            return;
          }
          if (Math.abs(dy) < DRAG_SLOP_PX) return;
          try {
            // Жест начался — дальше указатель принадлежит шапке (нажатия уже не будет).
            header.setPointerCapture(ev.pointerId);
          } catch {
            // Указатель уже ушёл — жест всё равно доведём до конца.
          }
          begin();
          g.samples.push({ t: ev.timeStamp, h: g.startH });
        }
        if (ev.cancelable) ev.preventDefault();
        move(dy, ev.timeStamp);
      };
      const onUp = (ev: PointerEvent) => {
        if (ev.pointerId !== g.pointerId) return;
        detach();
        if (gesture.current === g) end(ev.type === "pointercancel", ev.timeStamp);
      };
      const detach = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        if (detachWindow.current === detach) detachWindow.current = null;
      };
      window.addEventListener("pointermove", onMove, { passive: false });
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
      detachWindow.current = detach;
    },
    [begin, move, end],
  );

  // ── Список: касания (прокрутка родная, шторка — только у верха) ─────────
  useEffect(() => {
    const body = scrollRef.current;
    if (!body) return;
    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) {
        if (gesture.current?.source === "touch") end(true);
        return;
      }
      if (gesture.current) return;
      const tch = e.touches[0];
      suppressClick.current = false;
      gesture.current = {
        source: "touch",
        pointerId: tch.identifier,
        startX: tch.clientX,
        startY: tch.clientY,
        startH: heightRef.current ?? 0,
        active: false,
        mode: null,
        samples: [],
      };
    };
    const onMove = (e: TouchEvent) => {
      const g = gesture.current;
      if (!g || g.source !== "touch" || g.mode === "scroll") return;
      const tch = Array.from(e.touches).find((x) => x.identifier === g.pointerId);
      if (!tch) return;
      const dx = tch.clientX - g.startX;
      const dy = tch.clientY - g.startY;
      if (g.mode === null) {
        if (Math.abs(dy) < 1 && Math.abs(dx) < 1) return;
        if (Math.abs(dx) > Math.abs(dy)) {
          g.mode = "scroll";
          return;
        }
        g.mode = decideListGesture({ dy, scrollTop: body.scrollTop, scrollable: body.scrollHeight > body.clientHeight + 1 });
        if (g.mode === "scroll") return;
      }
      // Решено: едет шторка — родную прокрутку (и цепочку к странице) гасим.
      if (e.cancelable) e.preventDefault();
      if (!g.active) {
        if (Math.abs(dy) < DRAG_SLOP_PX) return;
        begin();
        g.samples.push({ t: e.timeStamp, h: g.startH });
      }
      move(dy, e.timeStamp);
    };
    const onEnd = (e: TouchEvent) => {
      const g = gesture.current;
      if (!g || g.source !== "touch") return;
      if (Array.from(e.touches).some((x) => x.identifier === g.pointerId)) return;
      end(e.type === "touchcancel", e.timeStamp);
    };
    body.addEventListener("touchstart", onStart, { passive: true });
    body.addEventListener("touchmove", onMove, { passive: false });
    body.addEventListener("touchend", onEnd);
    body.addEventListener("touchcancel", onEnd);
    return () => {
      body.removeEventListener("touchstart", onStart);
      body.removeEventListener("touchmove", onMove);
      body.removeEventListener("touchend", onEnd);
      body.removeEventListener("touchcancel", onEnd);
    };
  }, [scrollRef, begin, move, end]);

  useEffect(
    () => () => {
      detachWindow.current?.();
      if (raf.current) cancelAnimationFrame(raf.current);
      if (settling.current) window.clearTimeout(settling.current.timer);
    },
    [],
  );

  const onClickCapture = useCallback((e: React.MouseEvent) => {
    if (!suppressClick.current) return;
    suppressClick.current = false;
    e.stopPropagation();
    e.preventDefault();
  }, []);

  // ── Ручка: клавиатура и нажатие ─────────────────────────────────────────
  const onKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLElement>) => {
      const b = boundsRef.current;
      const h = heightRef.current;
      if (!b || h === null) return;
      const step = Math.max(32, (b.max - b.min) / 10);
      let target: number | null = null;
      switch (e.key) {
        case "ArrowUp":
        case "ArrowRight":
          target = stepHeight(h, 1, b, step);
          break;
        case "ArrowDown":
        case "ArrowLeft":
          target = stepHeight(h, -1, b, step);
          break;
        case "PageUp":
          target = stepHeight(h, 1, b, step * 3);
          break;
        case "PageDown":
          target = stepHeight(h, -1, b, step * 3);
          break;
        case "Home":
          target = b.min;
          break;
        case "End":
          target = b.max;
          break;
        case "Enter":
        case " ":
          target = toggleHeight(h, b, lastOpenRef.current);
          break;
      }
      if (target === null) return;
      e.preventDefault();
      animateTo(target);
    },
    [animateTo],
  );

  const onHandleClick = useCallback(() => {
    const b = boundsRef.current;
    const h = heightRef.current;
    if (!b || h === null) return;
    animateTo(toggleHeight(h, b, lastOpenRef.current));
  }, [animateTo]);

  return {
    height,
    bounds,
    areaHeight,
    collapsed: height !== null && bounds !== null && isCollapsed(height, bounds),
    percent: height !== null && bounds !== null ? heightPercent(height, bounds) : 50,
    animateTo,
    animateToFraction,
    headerHandlers: { onPointerDown },
    onClickCapture,
    handleProps: { onKeyDown, onClick: onHandleClick },
  };
}
