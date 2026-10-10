// src/lib/activity/perf-split.ts — замеры скорости, разделённые на «переход» и
// «открытие приложения» (02.10). С 10.10 переход меряется до ГОТОВОГО экрана
// (нет пометок data-kw-loading), а не до смены адреса — ряд до этой даты ниже.
//
// Трекер пишет в perf_samples оба случая: переход по клику (ttfb_ms пуст, nav_ms —
// от нажатия до смены страницы) и открытие с нуля (ttfb_ms есть, nav_ms — полная
// загрузка). В одной полоске они смешивались: стартовая страница «Автопарк» на
// телефоне показывала p95 2,1 с из-за холодных запусков, а переходы на неё шли за
// 34–48 мс.

export type PerfSampleRow = { path: string; device: string; ttfb_ms: number | null; nav_ms: number };

export type PerfStat = { samples: number; p50: number | null; p95: number | null };
export type PerfNavRow = PerfStat & { path: string; device: string };
export type PerfOpenRow = PerfStat & { device: string };

/** Процентиль с интерполяцией — как percentile_cont в базе. */
export function percentile(sorted: readonly number[], q: number): number | null {
  if (!sorted.length) return null;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return Math.round(sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo));
}

function stat(values: number[]): PerfStat {
  const sorted = [...values].sort((a, b) => a - b);
  return { samples: sorted.length, p50: percentile(sorted, 0.5), p95: percentile(sorted, 0.95) };
}

/**
 * Переходы — по странице и устройству (медленнее сверху); открытия — по устройству:
 * время холодного старта почти не зависит от того, какая страница стартовая.
 */
export function splitPerf(rows: readonly PerfSampleRow[]): { nav: PerfNavRow[]; open: PerfOpenRow[] } {
  const nav = new Map<string, number[]>();
  const open = new Map<string, number[]>();
  for (const r of rows) {
    if (r.ttfb_ms == null) {
      const key = `${r.path}\u0000${r.device}`;
      (nav.get(key) ?? nav.set(key, []).get(key)!).push(r.nav_ms);
    } else {
      (open.get(r.device) ?? open.set(r.device, []).get(r.device)!).push(r.nav_ms);
    }
  }
  return {
    nav: [...nav]
      .map(([key, v]) => {
        const [path, device] = key.split("\u0000");
        return { path, device, ...stat(v) };
      })
      .sort((a, b) => (b.p95 ?? 0) - (a.p95 ?? 0)),
    open: [...open].map(([device, v]) => ({ device, ...stat(v) })).sort((a, b) => a.device.localeCompare(b.device)),
  };
}
