// scripts/showcase/assets.ts — файлы демо с диска: public/demo-assets/<ключ>.
// Тот же каталог функция Vercel читает по HTTP со своего сайта (src/lib/demo/assets.ts).
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DEMO_ASSETS_DIR } from "../../src/lib/demo/assets";
import type { DemoAssetLoader } from "../../src/lib/demo/year/context";

export const fsDemoAssets: DemoAssetLoader = async (key) => {
  const file = resolve(process.cwd(), "public", DEMO_ASSETS_DIR, key);
  return existsSync(file) ? readFileSync(file) : null;
};
