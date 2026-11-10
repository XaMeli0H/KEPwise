// src/lib/demo/signatures.ts — подписи-картинки публичного демо.
//
// Вынесено из seed.ts: росчерки, кэш PNG и загрузка в бакет signatures по 8 файлов разом. Общий файл
// нужен, потому что подписи ставит и основной засев (акты, передачи,
// инструктажи), и витринное ДТП (seed-accident-case.ts).
import type { SupabaseClient } from "@supabase/supabase-js";
import sharp from "sharp";

/** Сколько разных росчерков: `wave` берётся по модулю. */
export const SIGNATURE_VARIANTS = 24;

/** mulberry32: росчерк номера `wave` всегда один и тот же. */
function prng(seed: number): () => number {
  let a = (seed * 2654435761) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Росчерк «от руки»: высокая петля заглавной, цепочка строчных с убывающим размахом, хвост
 * и у половины — подчёркивание. До 10.11 подписей было четыре, и все — ровные синусоиды:
 * в акте две одинаковые волны под «Fahrer» и «Übergeber» читались как заглушка, а не подпись.
 */
function signaturePath(wave: number): string {
  const r = prng(wave + 7);
  const f = (n: number) => n.toFixed(1);
  const baseY = 100 + (r() - 0.5) * 10;
  const x0 = 34 + r() * 16;
  // Заглавная: высокая петля с возвратом к строке.
  const capH = 50 + r() * 24;
  const capW = 22 + r() * 12;
  let d = `M ${f(x0)} ${f(baseY)}`;
  d += ` c ${f(capW * 0.1)} ${f(-capH)}, ${f(capW * 1.2)} ${f(-capH * 1.05)}, ${f(capW * 0.9)} ${f(-capH * 0.25)}`;
  d += ` c ${f(-capW * 0.25)} ${f(capH * 0.75)}, ${f(-capW * 1.1)} ${f(capH * 0.5)}, ${f(capW * 0.6)} ${f(capH * 0.22)}`;
  // Строчные: дуги и петли, к концу мельче — подпись «затухает».
  const letters = 5 + Math.floor(r() * 4);
  for (let i = 0; i < letters; i++) {
    const fade = 1 - i / (letters * 1.7);
    const tall = r() < 0.22;
    const amp = (tall ? 26 + r() * 12 : 8 + r() * 8) * fade;
    const step = 13 + r() * 9;
    const drift = (r() - 0.5) * 4;
    d +=
      r() < 0.28
        ? ` c ${f(step * 0.9)} ${f(-amp * 1.8)}, ${f(-step * 0.2)} ${f(-amp * 1.7)}, ${f(step)} ${f(drift)}`
        : ` q ${f(step * 0.45)} ${f(-amp * 2)}, ${f(step)} ${f(drift)}`;
  }
  // Хвост и, у половины, подчёркивание.
  d += ` q ${f(18 + r() * 16)} ${f(-(3 + r() * 9))}, ${f(36 + r() * 30)} ${f((r() - 0.7) * 14)}`;
  if (r() < 0.55) {
    const len = 130 + r() * 90;
    d += ` M ${f(x0 + 10 + r() * 24)} ${f(baseY + 20 + r() * 8)} q ${f(len / 2)} ${f(5 + r() * 10)}, ${f(len)} ${f(-6 + r() * 9)}`;
  }
  return d;
}

const pngCache = new Map<number, Promise<Buffer>>();
export function signaturePng(wave: number): Promise<Buffer> {
  const i = ((Math.trunc(wave) % SIGNATURE_VARIANTS) + SIGNATURE_VARIANTS) % SIGNATURE_VARIANTS;
  let p = pngCache.get(i);
  if (!p) {
    const tilt = -5 + (i % 5);
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="160">` +
      `<g transform="rotate(${tilt} 200 90)"><path d="${signaturePath(i)}" stroke="#1b2a55" stroke-width="4.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></g></svg>`;
    p = sharp(Buffer.from(svg)).png().toBuffer();
    pngCache.set(i, p);
  }
  return p;
}

export async function uploadSignatures(
  admin: SupabaseClient,
  files: Array<{ path: string; wave: number }>,
): Promise<void> {
  // Не больше 8 загрузок разом — как прежний pool(files, 8, …) в seed.ts.
  let next = 0;
  const workers = Array.from({ length: Math.min(8, files.length) }, async () => {
    while (next < files.length) {
      const f = files[next++];
      const { error } = await admin.storage
        .from("signatures")
        .upload(f.path, await signaturePng(f.wave), { contentType: "image/png", upsert: true });
      if (error) throw new Error(`signature upload ${f.path}: ${error.message}`);
    }
  });
  await Promise.all(workers);
}
