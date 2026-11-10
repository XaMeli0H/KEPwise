// src/lib/demo/assets.ts — откуда засев демо берёт файлы (лица, фото вещей и машин).
//
// Файлы лежат в `public/demo-assets/` и уезжают на прод вместе с сайтом. Ночной сброс идёт
// в функции Vercel, где диска с репозиторием нет, — поэтому там файл берётся по HTTP со
// своего же сайта. Скрипты на машине разработчика читают тот же каталог с диска (свой
// загрузчик — в scripts/showcase/assets.ts). Нет файла или сети — возвращаем null: карточка
// остаётся без фото, сброс не падает.
import type { DemoAssetLoader } from "./year/context";

/** Каталог файлов демо внутри `public/` и он же — путь на сайте. */
export const DEMO_ASSETS_DIR = "demo-assets";

/** Загрузчик по HTTP: `<сайт>/demo-assets/<ключ>`; ответы запоминаются на время одного сброса. */
export function httpDemoAssets(siteUrl: string): DemoAssetLoader {
  const base = siteUrl.replace(/\/+$/, "");
  const cache = new Map<string, Promise<Buffer | null>>();
  return (key) => {
    // Ключ — только из кода частей, но в адрес он попадает как путь: чужое не пропускаем.
    if (!/^[a-z0-9][a-z0-9/_.-]*$/i.test(key) || key.includes("..")) return Promise.resolve(null);
    let hit = cache.get(key);
    if (!hit) {
      hit = (async () => {
        try {
          const res = await fetch(`${base}/${DEMO_ASSETS_DIR}/${key}`, { signal: AbortSignal.timeout(15_000) });
          if (!res.ok) return null;
          return Buffer.from(await res.arrayBuffer());
        } catch {
          return null;
        }
      })();
      cache.set(key, hit);
    }
    return hit;
  };
}
