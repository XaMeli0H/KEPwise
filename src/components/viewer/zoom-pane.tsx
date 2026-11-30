"use client";

// Увеличение щипком и двойным касанием, сдвиг пальцем при увеличении — для просмотра файла
// (фото, страницы PDF) и PhotoViewer. Математика — src/lib/viewer/zoom.ts.
//
// У смещения всегда один хозяин (ревью Task 1). При масштабе 1 высокое содержимое (страницы
// PDF) листается обычной прокруткой, модель стоит в нуле. Жест начался — scrollTop уходит в
// модель (y = −scrollTop), окно переключается на transform; масштаб вернулся ровно к 1 —
// y возвращается в scrollTop, transform снят.
//
// Стили пишем прямо в DOM: перерисовка React на каждый кадр щипка дёргает страницу на
// телефоне. Слушатели касаний пассивные: прокрутку при масштабе 1 ведёт браузер и не ждёт
// главный поток (там pdf.js рисует страницы), а свой щипок и двойное касание у страницы
// отбирает touch-action.

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { stopPageZoom } from "@/lib/viewer/page-zoom";
import { panBy, toggleZoom, zoomBy, ZOOM_MAX, ZOOM_MIN, ZOOM_TAP, type Box, type Zoom } from "@/lib/viewer/zoom";

/** Дольше — это уже не касание, а удержание. Столько же ждём второго касания. */
const TAP_MS = 300;
/** Палец сдвинулся больше — это прокрутка или сдвиг, а не касание. */
const TAP_SLOP = 10;
/** Второе касание дальше от первого — это новое касание, а не двойное. */
const DOUBLE_TAP_SLOP = 30;
/** Щипок отпустили почти в 1 — ставим ровно 1: иначе первое двойное касание — невидимый сброс. */
const SNAP = 1.1;

type Pt = { x: number; y: number };
type Geo = { view: Box; base: Box };

/** Размер окна по ResizeObserver — с ним раскладка пересчитывается при повороте и Split View. */
export function useBoxSize(ref: RefObject<HTMLElement | null>): Box | null {
  const [box, setBox] = useState<Box | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () =>
      setBox((prev) => {
        const width = el.clientWidth;
        const height = el.clientHeight;
        return prev && prev.width === width && prev.height === height ? prev : { width, height };
      });
    if (typeof ResizeObserver === "undefined") {
      const raf = requestAnimationFrame(measure);
      window.addEventListener("resize", measure);
      return () => {
        cancelAnimationFrame(raf);
        window.removeEventListener("resize", measure);
      };
    }
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return box;
}

/** Фото — вписать в окно, крупнее собственного размера не растягивать (как PhotoViewer). */
function fitInto(own: Box, view: Box): Box {
  const s = Math.min(view.width / own.width, view.height / own.height, 1);
  return { width: own.width * s, height: own.height * s };
}

/** Содержимое уже окна по этой оси — стоит по центру; zoom.ts считает от левого верхнего угла. */
const offset = (view: number, content: number, scale: number) => Math.max(0, (view - content * scale) / 2);

class Gestures {
  private z: Zoom = { scale: ZOOM_MIN, x: 0, y: 0 };
  /** true — содержимое двигает transform, false — обычная прокрутка окна. */
  private transformed = false;
  /**
   * Палец двигает увеличенное. Только тогда — will-change: слой с ним браузер не перерисовывает
   * под новый масштаб, и устоявшееся увеличение осталось бы мутным.
   */
  private moving = false;
  private geo: Geo | null = null;
  private pinch: { dist: number; mid: Pt } | null = null;
  private pan: Pt | null = null;
  private focal: Pt = { x: 0, y: 0 };
  private tap: (Pt & { t: number; moved: boolean }) | null = null;
  private lastTap: (Pt & { t: number }) | null = null;

  constructor(
    private readonly view: HTMLElement,
    private readonly content: HTMLElement,
    private readonly settled: (scale: number) => void,
  ) {}

  attach(): () => void {
    const v = this.view;
    const passive = { passive: true } as const;
    // Safari до touch-action увеличивал всю страницу своим щипком — его жест гасим отдельно;
    // уже увеличенную страницу — нет: её надо суметь вернуть к 1 (page-zoom.ts)
    v.addEventListener("touchstart", this.onStart, passive);
    v.addEventListener("touchmove", this.onMove, passive);
    v.addEventListener("touchend", this.onEnd, passive);
    v.addEventListener("touchcancel", this.onCancel, passive);
    v.addEventListener("gesturestart", stopPageZoom);
    v.addEventListener("gesturechange", stopPageZoom);
    return () => {
      v.removeEventListener("touchstart", this.onStart);
      v.removeEventListener("touchmove", this.onMove);
      v.removeEventListener("touchend", this.onEnd);
      v.removeEventListener("touchcancel", this.onCancel);
      v.removeEventListener("gesturestart", stopPageZoom);
      v.removeEventListener("gesturechange", stopPageZoom);
    };
  }

  /** Новая геометрия. Окно измеряем сами: в первом кадре ResizeObserver ещё молчит. */
  setGeometry(base: Box | null) {
    const view = { width: this.view.clientWidth, height: this.view.clientHeight };
    const prev = this.geo;
    const next = base && view.width > 0 && view.height > 0 ? { view, base } : null;
    this.geo = next;
    const reshaped =
      !prev ||
      !next ||
      prev.view.width !== next.view.width ||
      prev.base.width !== next.base.width ||
      prev.base.height !== next.base.height;
    if (!reshaped) {
      // Изменилась только высота окна (панель браузера) — увеличение остаётся, края по новым размерам
      if (this.transformed && next) this.z = panBy(this.z, 0, 0, next.view, next.base);
      this.paint();
      return;
    }
    // Поворот, Split View, другое содержимое — прежние сдвиги не к месту: обратно в 1. Место в
    // документе не теряем: что было у верха окна при увеличении, то и встаёт туда прокруткой
    // (iPad 1024 ↔ 1366: колонка та же 1000, страницу заново никто не ставит)
    const was = this.z.scale;
    const wasTransformed = this.transformed;
    const top = Math.max(0, -this.z.y / this.z.scale);
    this.pinch = this.pan = this.tap = this.lastTap = null;
    this.z = { scale: ZOOM_MIN, x: 0, y: 0 };
    this.transformed = this.moving = false;
    this.paint();
    if (wasTransformed) this.view.scrollTop = top;
    if (was !== ZOOM_MIN) this.settled(ZOOM_MIN);
  }

  private paint() {
    const { view: v, content: c, geo: g } = this;
    if (!this.transformed || !g) {
      c.style.transform = "";
      c.style.willChange = "";
      c.style.marginLeft = g ? `${offset(g.view.width, g.base.width, 1)}px` : "";
      c.style.marginTop = g ? `${offset(g.view.height, g.base.height, 1)}px` : "";
      v.style.overflow = "";
      // Прокрутку высокого содержимого ведёт браузер; щипок и двойное касание — наши
      v.style.touchAction = g && g.base.height > g.view.height ? "pan-y" : "none";
      delete v.dataset.zoomed;
      return;
    }
    const { scale, x, y } = this.z;
    c.style.marginLeft = "0px";
    c.style.marginTop = "0px";
    c.style.willChange = this.moving ? "transform" : "";
    c.style.transform = `translate(${x + offset(g.view.width, g.base.width, scale)}px, ${
      y + offset(g.view.height, g.base.height, scale)
    }px) scale(${scale})`;
    v.style.overflow = "hidden";
    v.style.touchAction = "none";
    if (scale > ZOOM_MIN) v.dataset.zoomed = "true";
    else delete v.dataset.zoomed;
  }

  /** Прокрутка → модель. Одним кадром: transform встаёт на место, scrollTop уходит в 0. */
  private enter() {
    if (this.transformed) return;
    const top = this.view.scrollTop;
    this.z = { scale: ZOOM_MIN, x: 0, y: -top };
    this.transformed = true;
    this.paint();
    this.view.scrollTop = 0;
  }

  /** Модель → прокрутка: ровно 1, y возвращается в scrollTop. */
  private exit() {
    if (!this.transformed) return;
    const top = -this.z.y;
    this.z = { scale: ZOOM_MIN, x: 0, y: 0 };
    this.transformed = false;
    this.paint();
    this.view.scrollTop = top;
  }

  /**
   * Точка под пальцем остаётся под ним и там, где содержимое уже окна и стоит по центру:
   * модель переводим в систему отсчёта нового масштаба, а потом считает zoom.ts.
   */
  private around(f: Pt, target: number, run: (z: Zoom, focal: Pt) => Zoom): Zoom {
    const g = this.geo as Geo;
    const s = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, target));
    const ox = (sc: number) => offset(g.view.width, g.base.width, sc);
    const oy = (sc: number) => offset(g.view.height, g.base.height, sc);
    const z = this.z;
    const shifted = { scale: z.scale, x: z.x + ox(z.scale) - ox(s), y: z.y + oy(z.scale) - oy(s) };
    return run(shifted, { x: f.x - ox(s), y: f.y - oy(s) });
  }

  /** Жест кончился: почти 1 — ровно 1 и обратно в прокрутку; масштаб — наружу. */
  private settle() {
    const g = this.geo;
    this.moving = false;
    if (!g || !this.transformed) return;
    if (this.z.scale > ZOOM_MIN && this.z.scale < SNAP) {
      this.z = this.around(this.focal, ZOOM_MIN, (z, f) => toggleZoom(z, f, g.view, g.base));
    }
    if (this.z.scale === ZOOM_MIN) this.exit();
    else this.paint();
    this.settled(this.z.scale);
  }

  private local(t: { clientX: number; clientY: number }): Pt {
    const r = this.view.getBoundingClientRect();
    return { x: t.clientX - r.left, y: t.clientY - r.top };
  }

  private two(e: TouchEvent): { dist: number; mid: Pt } {
    const a = this.local(e.touches[0]);
    const b = this.local(e.touches[1]);
    return { dist: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
  }

  private onStart = (e: TouchEvent) => {
    if (!this.geo) return;
    if (e.touches.length >= 2) {
      this.tap = this.lastTap = this.pan = null;
      this.moving = true;
      this.enter();
      this.pinch = this.two(e);
      this.focal = this.pinch.mid;
      return;
    }
    if (e.touches.length !== 1) return;
    const p = this.local(e.touches[0]);
    this.tap = { ...p, t: Date.now(), moved: false };
    this.pan = this.transformed ? p : null;
    this.moving = this.transformed;
  };

  private onMove = (e: TouchEvent) => {
    const g = this.geo;
    if (!g) return;
    if (this.pinch && e.touches.length >= 2) {
      const now = this.two(e);
      this.z = panBy(this.z, now.mid.x - this.pinch.mid.x, now.mid.y - this.pinch.mid.y, g.view, g.base);
      const factor = now.dist / this.pinch.dist;
      // 0/0 в начале жеста (пальцы в одной точке) — не множитель: масштаб стал бы NaN
      if (Number.isFinite(factor) && factor > 0) {
        this.z = this.around(now.mid, this.z.scale * factor, (z, f) => zoomBy(z, factor, f, g.view, g.base));
      }
      this.pinch = now;
      this.focal = now.mid;
      this.paint();
      return;
    }
    if (e.touches.length !== 1) return;
    const p = this.local(e.touches[0]);
    if (this.tap && Math.hypot(p.x - this.tap.x, p.y - this.tap.y) > TAP_SLOP) this.tap.moved = true;
    if (this.pan && this.transformed) {
      this.z = panBy(this.z, p.x - this.pan.x, p.y - this.pan.y, g.view, g.base);
      this.pan = p;
      this.focal = p;
      this.paint();
    }
  };

  private onEnd = (e: TouchEvent) => {
    const g = this.geo;
    if (!g) return;
    if (this.pinch) {
      if (e.touches.length >= 2) {
        this.pinch = this.two(e);
        return;
      }
      this.pinch = null;
      // Один палец остался — он продолжает двигать увеличенное
      if (e.touches.length === 1) {
        this.pan = this.local(e.touches[0]);
        return;
      }
    }
    if (e.touches.length > 0) return;
    this.pan = null;
    this.moving = false;
    const t = this.tap;
    this.tap = null;
    const end = e.changedTouches[0];
    const isTap =
      t !== null &&
      !t.moved &&
      Date.now() - t.t < TAP_MS &&
      (!end || Math.hypot(this.local(end).x - t.x, this.local(end).y - t.y) <= TAP_SLOP);
    if (!isTap) {
      this.lastTap = null;
      this.settle();
      return;
    }
    const now = Date.now();
    const prev = this.lastTap;
    if (!prev || now - prev.t > TAP_MS || Math.hypot(t.x - prev.x, t.y - prev.y) > DOUBLE_TAP_SLOP) {
      this.lastTap = { x: t.x, y: t.y, t: now };
      return;
    }
    this.lastTap = null;
    this.enter();
    this.z = this.around(t, this.z.scale > ZOOM_MIN ? ZOOM_MIN : ZOOM_TAP, (z, f) => toggleZoom(z, f, g.view, g.base));
    this.focal = t;
    if (this.z.scale === ZOOM_MIN) this.exit();
    else this.paint();
    this.settled(this.z.scale);
  };

  private onCancel = (e: TouchEvent) => {
    this.pinch = this.pan = this.tap = null;
    if (e.touches.length === 0) this.settle();
  };
}

export function ZoomPane({
  children,
  contentSize,
  onZoomSettled,
  fit = false,
}: {
  children: ReactNode;
  /** Размер содержимого при масштабе 1, px. null — ещё неизвестен: содержимое во всё окно, без увеличения. */
  contentSize: Box | null;
  /** Увеличение устоялось (после щипка, сдвига или двойного касания) — масштаб. */
  onZoomSettled?: (scale: number) => void;
  /** Фото: contentSize — собственный размер картинки, вписываем в окно сами. */
  fit?: boolean;
}) {
  const viewRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const view = useBoxSize(viewRef);
  const base = contentSize && fit ? (view && view.width > 0 && view.height > 0 ? fitInto(contentSize, view) : null) : contentSize;

  const settledRef = useRef(onZoomSettled);
  useEffect(() => {
    settledRef.current = onZoomSettled;
  });

  const gestures = useRef<Gestures | null>(null);
  useLayoutEffect(() => {
    const v = viewRef.current;
    const c = contentRef.current;
    if (!v || !c) return;
    const g = new Gestures(v, c, (scale) => settledRef.current?.(scale));
    gestures.current = g;
    const detach = g.attach();
    return () => {
      detach();
      gestures.current = null;
    };
  }, []);

  const bw = base?.width ?? 0;
  const bh = base?.height ?? 0;
  const vw = view?.width ?? 0;
  const vh = view?.height ?? 0;
  useLayoutEffect(() => {
    gestures.current?.setGeometry(bw > 0 && bh > 0 ? { width: bw, height: bh } : null);
  }, [bw, bh, vw, vh]);

  return (
    <div
      ref={viewRef}
      data-zoom-pane=""
      className="no-scrollbar relative size-full overflow-y-auto overflow-x-hidden overscroll-contain"
    >
      <div
        ref={contentRef}
        className="relative origin-top-left"
        style={base ? { width: base.width, height: base.height } : { width: "100%", height: "100%" }}
      >
        {children}
      </div>
    </div>
  );
}
