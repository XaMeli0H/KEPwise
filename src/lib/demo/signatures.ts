// src/lib/demo/signatures.ts — подписи-картинки публичного демо.
//
// Вынесено из seed.ts без изменения поведения: те же четыре «росчерка», тот же
// кэш PNG и та же загрузка в бакет signatures по 8 файлов разом. Общий файл
// нужен, потому что подписи ставит и основной засев (акты, передачи,
// инструктажи), и витринное ДТП (seed-accident-case.ts).
import type { SupabaseClient } from "@supabase/supabase-js";
import sharp from "sharp";

const WAVES = [
  "M 20 110 C 60 30, 95 150, 140 80 S 220 40, 260 95 S 340 130, 385 70",
  "M 20 90 C 70 140, 110 30, 160 100 S 240 140, 290 60 S 360 100, 388 88",
  "M 18 100 C 50 60, 120 60, 150 105 S 230 150, 280 75 S 350 45, 386 105",
  "M 20 105 C 60 40, 100 145, 145 85 S 225 45, 262 98 S 340 128, 385 72",
];

const pngCache = new Map<number, Promise<Buffer>>();
export function signaturePng(wave: number): Promise<Buffer> {
  const i = wave % WAVES.length;
  let p = pngCache.get(i);
  if (!p) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="160"><path d="${WAVES[i]}" stroke="#1e2a4a" stroke-width="5" fill="none" stroke-linecap="round"/></svg>`;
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
