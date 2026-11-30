"use client";

// Страницы PDF одна под другой по ширине окна (колонка не шире 1000 px — иначе лист A4 на
// iPad в три экрана высотой), счётчик «Стр. N из M», `#page=N` — сразу на этой странице.
// pdf.js рисует страницу в картинку. Рисуем по одной — пик памяти холстов на iOS мал: сначала
// видимую, потом соседние; дальние страницы свои картинки отдают, чтобы документ на сто
// страниц не держал сто картинок. Места под страницы — по их размерам сразу, прокрутка не
// прыгает, пока картинки догружаются.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "@/lib/i18n/context";
import { openPdf, renderWidth, type PdfDoc } from "@/lib/viewer/pdf";
import type { Box } from "@/lib/viewer/zoom";
import { useBoxSize, ZoomPane } from "./zoom-pane";

const MAX_COLUMN = 1000;
const GAP = 8;
const PAD_TOP = 8;
/** Под последней страницей — место для счётчика и полосы «Домой» iPhone. */
const PAD_BOTTOM = 72;
/** Столько страниц по обе стороны от текущей держат готовую картинку. */
const KEEP = 3;
/** Воркер, умерший после открытия, не отвечает вовсе. Предел — как у первой загрузки pdf.js. */
const STALL_MS = 30_000;
const THRESHOLDS = Array.from({ length: 21 }, (_, i) => i / 20);

type Shot = { url: string; width: number } | { failed: true; width: number };
type Loaded = { pdf: PdfDoc; sizes: Box[] };
type Layout = { width: number; tops: number[]; heights: number[]; total: number };

class Stalled extends Error {
  constructor() {
    super("pdf-stalled");
  }
}

function within<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stall = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Stalled()), ms);
  });
  return Promise.race([work, stall]).finally(() => clearTimeout(timer));
}

/** Размеры всех страниц; у страницы без размера — как у предыдущей: место под неё нужно всё равно. */
async function pageSizes(pdf: PdfDoc): Promise<Box[] | null> {
  if (!(pdf.pageCount >= 1)) return null;
  const got = await Promise.all(
    Array.from({ length: pdf.pageCount }, (_, i) => pdf.pageSize(i + 1).catch(() => null)),
  );
  const ok = (s: Box | null): s is Box => s !== null && s.width > 0 && s.height > 0;
  let last = got.find(ok);
  if (!last) return null;
  return got.map((s) => {
    if (ok(s)) last = s;
    return last as Box;
  });
}

/**
 * «Открываю…» — пока файл качается и до первой картинки (спек § 6.4): белые места под
 * страницы со счётчиком поверх выглядели пустым листом. `overlay` — поверх готовящейся панели.
 */
export function Opening({ overlay = false }: { overlay?: boolean }) {
  const { t } = useI18n();
  return (
    <div
      className={`${overlay ? "absolute inset-0" : "size-full"} flex touch-none flex-col items-center justify-center gap-4 px-6 pb-[env(safe-area-inset-bottom)] text-center`}
    >
      <span className="size-6 animate-spin rounded-full border-2 border-white/30 border-t-white" aria-hidden />
      <p role="status">{t("viewerLoading")}</p>
    </div>
  );
}

function layoutPages(sizes: Box[], width: number): Layout {
  const tops: number[] = [];
  const heights: number[] = [];
  let y = PAD_TOP;
  for (const s of sizes) {
    const h = (width * s.height) / s.width;
    tops.push(y);
    heights.push(h);
    y += h + GAP;
  }
  return { width, tops, heights, total: y - GAP + PAD_BOTTOM };
}

export function PdfPane({ file, page, onFail }: { file: File; page: number | null; onFail: () => void }) {
  const { t, tf } = useI18n();
  const rootRef = useRef<HTMLDivElement>(null);
  const box = useBoxSize(rootRef);
  const [doc, setDoc] = useState<Loaded | null>(null);
  const [current, setCurrent] = useState<number | null>(null);
  const [shots, setShots] = useState<Record<number, Shot>>({});
  // Первая страница легла картинкой (или отказом) — до этого вместо панели «Открываю…»
  const [painted, setPainted] = useState(false);

  const count = doc?.sizes.length ?? 0;
  // `#page=N` больше числа страниц — последняя
  const target = count ? Math.min(Math.max(page ?? 1, 1), count) : 1;
  const column = box ? Math.min(box.width, MAX_COLUMN) : 0;
  const layout = useMemo(() => (doc && column > 0 ? layoutPages(doc.sizes, column) : null), [doc, column]);

  const failRef = useRef(onFail);
  useEffect(() => {
    failRef.current = onFail;
  });
  // Что рисовать: читает очередь отрисовки, пишут измерения, IntersectionObserver и увеличение
  const want = useRef({ column: 0, current: 1, visible: new Set<number>(), zoom: 1 });
  const kick = useRef<() => void>(() => {});

  useEffect(() => {
    let alive = true;
    let opened: PdfDoc | null = null;
    void (async () => {
      try {
        // Свежий буфер на каждое открытие: openPdf отдаёт его воркеру, и он пустеет
        const pdf = await openPdf(await file.arrayBuffer());
        if (!alive) {
          void pdf.destroy().catch(() => {});
          return;
        }
        opened = pdf;
        const sizes = await within(pageSizes(pdf), STALL_MS);
        if (!alive) return;
        if (!sizes) throw new Error("pdf-no-pages");
        setDoc({ pdf, sizes });
      } catch {
        if (alive) failRef.current();
      }
    })();
    return () => {
      alive = false;
      // Не ждём: у умершего воркера destroy может не ответить никогда
      if (opened) void opened.destroy().catch(() => {});
    };
  }, [file]);

  useEffect(() => {
    want.current.column = column;
    kick.current();
  }, [column]);

  // Очередь отрисовки: одна страница за раз, по свежему «что нужно» на каждом шаге
  useEffect(() => {
    if (!doc) return;
    want.current.current = target;
    let alive = true;
    let busy = false;
    const have = new Map<number, Shot>();
    const need = (n: number) => {
      const w = want.current;
      const size = doc.sizes[n - 1];
      // Устоявшееся увеличение от 2× — видимая страница резче (в пределах холста iOS)
      const scale = n === w.current && w.zoom >= 2 ? w.zoom : 1;
      return renderWidth(w.column * scale, window.devicePixelRatio || 1, size.width, size.height);
    };
    const next = (): { n: number; width: number } | null => {
      const w = want.current;
      if (!(w.column > 0)) return null;
      const seen = [...w.visible].sort((a, b) => Math.abs(a - w.current) - Math.abs(b - w.current));
      for (const n of [w.current, ...seen, w.current + 1, w.current - 1]) {
        if (n < 1 || n > doc.sizes.length) continue;
        const width = need(n);
        if (have.get(n)?.width !== width) return { n, width };
      }
      return null;
    };
    const evict = () => {
      const w = want.current;
      for (const [n, shot] of have) {
        if (Math.abs(n - w.current) <= KEEP || w.visible.has(n)) continue;
        if ("url" in shot) URL.revokeObjectURL(shot.url);
        have.delete(n);
      }
    };
    const pump = async () => {
      if (busy) return;
      busy = true;
      try {
        for (let job = next(); job; job = next()) {
          let shot: Shot;
          try {
            const blob = await within(doc.pdf.renderPage(job.n, job.width), STALL_MS);
            if (!alive) return;
            shot = { url: URL.createObjectURL(blob), width: job.width };
          } catch (e) {
            if (!alive) return;
            // Воркер не отвечает — дальше не нарисуется ни одна: весь просмотр в «не получилось»
            if (e instanceof Stalled) {
              failRef.current();
              return;
            }
            shot = { failed: true, width: job.width };
          }
          const old = have.get(job.n);
          if (old && "url" in old) URL.revokeObjectURL(old.url);
          have.set(job.n, shot);
          evict();
          setShots(Object.fromEntries(have));
          if ("failed" in shot) setPainted(true);
        }
      } finally {
        busy = false;
      }
    };
    kick.current = () => void pump();
    void pump();
    return () => {
      alive = false;
      kick.current = () => {};
      for (const shot of have.values()) if ("url" in shot) URL.revokeObjectURL(shot.url);
    };
  }, [doc, target]);

  // Счётчик и очередь — по странице, которой на экране больше всех
  useEffect(() => {
    const root = rootRef.current;
    if (!layout || !root || typeof IntersectionObserver === "undefined") return;
    const heights = new Map<number, number>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const n = Number((e.target as HTMLElement).dataset.page);
          if (e.isIntersecting && e.intersectionRect.height > 0) heights.set(n, e.intersectionRect.height);
          else heights.delete(n);
        }
        let best = 0;
        let most = 0;
        for (const [n, h] of heights) {
          if (h > most || (h === most && n < best)) {
            best = n;
            most = h;
          }
        }
        want.current.visible = new Set(heights.keys());
        if (best) {
          want.current.current = best;
          setCurrent(best);
        }
        kick.current();
      },
      { root: root.querySelector("[data-zoom-pane]"), threshold: THRESHOLDS },
    );
    for (const el of root.querySelectorAll("[data-page]")) io.observe(el);
    return () => io.disconnect();
  }, [layout]);

  // Первый раз — к странице из адреса; после поворота и Split View — к той, что была на экране.
  // Прокруткой самого окна просмотра: scrollIntoView листает и предков — страницу под просмотром
  const placed = useRef(false);
  useLayoutEffect(() => {
    const pane = rootRef.current?.querySelector<HTMLElement>("[data-zoom-pane]");
    if (!layout || !pane) return;
    const first = !placed.current;
    placed.current = true;
    const n = first ? target : want.current.current;
    if (first && n <= 1) return;
    pane.scrollTop = layout.tops[n - 1] - PAD_TOP;
  }, [layout, target]);

  const onZoomSettled = (scale: number) => {
    want.current.zoom = scale;
    kick.current();
  };

  return (
    <div ref={rootRef} className="relative size-full">
      {doc && layout && (
        // Невидимая панель уже разложена: прокрутка к странице и очередь идут, пока на экране «Открываю…»
        <div className={painted ? "size-full" : "invisible size-full"}>
          <ZoomPane contentSize={{ width: layout.width, height: layout.total }} onZoomSettled={onZoomSettled}>
            {doc.sizes.map((_, i) => {
              const n = i + 1;
              const shot = shots[n];
              return (
                <div
                  key={n}
                  data-page={n}
                  className="absolute left-0 overflow-hidden bg-white"
                  style={{ top: layout.tops[i], width: layout.width, height: layout.heights[i] }}
                >
                  {shot && "url" in shot ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={shot.url}
                      alt={tf("rptPageOf", { n, total: count })}
                      draggable={false}
                      className="block size-full select-none [-webkit-touch-callout:none]"
                      onLoad={() => setPainted(true)}
                      onError={() => setPainted(true)}
                    />
                  ) : shot ? (
                    <p className="flex size-full items-center justify-center p-4 text-center text-sm text-neutral-500">
                      {t("viewerCantShow")}
                    </p>
                  ) : Math.abs(n - (current ?? target)) <= KEEP ? (
                    // Страница вот-вот нарисуется — крутилка, а не пустой лист
                    <span
                      className="absolute left-1/2 top-1/2 size-6 -translate-x-1/2 -translate-y-1/2 animate-spin rounded-full border-2 border-neutral-300 border-t-neutral-500"
                      aria-hidden
                    />
                  ) : null}
                </div>
              );
            })}
          </ZoomPane>
          {painted && (
            <p className="pointer-events-none absolute bottom-[max(1rem,env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-black/60 px-3 py-1 text-sm tabular-nums text-white">
              {tf("rptPageOf", { n: current ?? target, total: count })}
            </p>
          )}
        </div>
      )}
      {!painted && <Opening overlay />}
    </div>
  );
}
