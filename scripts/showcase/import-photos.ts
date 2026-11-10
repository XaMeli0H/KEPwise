/**
 * npm run showcase:photos — забрать новые фото владельца в файлы демо.
 *
 *   ~/Desktop/kepwise-faces/with-logo/m5.jpg, w4.png …  → public/demo-assets/faces/<ключ>.webp (480×480)
 *   ~/Desktop/kepwise-faces/scenes/van-front.jpg …       → public/demo-assets/scenes/<ключ>.jpg (до 1600 px)
 *
 * Папку можно задать: SHOWCASE_PHOTOS_DIR=/путь. Скрипт только раскладывает файлы и говорит,
 * что осталось сделать руками: новое ЛИЦО надо привязать к человеку в DEMO_FACES
 * (src/lib/demo/year/team.ts) — имя, лицо и пол связывает человек, а не порядок файлов
 * (на кадрах стора от 19.10 владелица стояла с мужским портретом именно из-за порядка).
 * Снимки сцен части «год работы» подхватывают сами по имени файла.
 */
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { basename, extname, resolve } from "node:path";
import sharp from "sharp";
import { DEMO_ASSETS_DIR } from "../../src/lib/demo/assets";
import { DEMO_FACES } from "../../src/lib/demo/year/team";
import { SHOWCASE_FALLBACK_FACES } from "./cast";

/** Снимки сцен, которые части ждут (ctx.asset("scenes/<ключ>.jpg")). */
const SCENES = [
  "van-front",
  "van-rear",
  "van-left",
  "van-right",
  "van-dashboard",
  "van-cargo",
  "damage-scratch-door",
  "damage-dent-bumper",
  "damage-mirror",
  "damage-wheel-arch",
  "damage-windshield",
  "accident-scene",
  "accident-own",
  "accident-other",
  "parcel-wet",
];

const IMAGE = /\.(jpe?g|png|webp|heic)$/i;
const source = process.env.SHOWCASE_PHOTOS_DIR ?? resolve(homedir(), "Desktop/kepwise-faces");
const target = resolve(process.cwd(), "public", DEMO_ASSETS_DIR);

async function main() {
  // ── Лица ──
  const facesDir = resolve(source, "with-logo");
  const faces = existsSync(facesDir) ? readdirSync(facesDir).filter((f) => IMAGE.test(f) && /^[mw]\d+\./i.test(f)) : [];
  mkdirSync(resolve(target, "faces"), { recursive: true });
  const mapped = new Set(Object.values(DEMO_FACES));
  const fresh: string[] = [];
  for (const file of faces) {
    const key = basename(file, extname(file)).toLowerCase();
    const out = resolve(target, "faces", `${key}.webp`);
    await sharp(resolve(facesDir, file)).resize(480, 480, { fit: "cover", position: "top" }).webp({ quality: 82 }).toFile(out);
    if (!mapped.has(`faces/${key}.webp`)) fresh.push(key);
  }
  console.log(`Лица: ${faces.length} файлов → public/${DEMO_ASSETS_DIR}/faces/`);
  if (fresh.length) {
    const waiting = Object.keys(SHOWCASE_FALLBACK_FACES);
    console.log(`  Новые, ещё никому не назначены: ${fresh.join(", ")}`);
    console.log("  Назначь каждое человеку в DEMO_FACES (src/lib/demo/year/team.ts): m… — мужчине, w… — женщине.");
    console.log(`  Своего лица ждут: ${waiting.join(", ")}`);
    console.log("  Назначенного убери из SHOWCASE_FALLBACK_FACES (scripts/showcase/cast.ts); женщину добавь в DEMO_WOMEN и переименуй в составе (seed.ts).");
  }

  // ── Сцены ──
  const scenesDir = resolve(source, "scenes");
  const files = existsSync(scenesDir) ? readdirSync(scenesDir).filter((f) => IMAGE.test(f)) : [];
  mkdirSync(resolve(target, "scenes"), { recursive: true });
  const done: string[] = [];
  const unknown: string[] = [];
  for (const file of files) {
    const key = basename(file, extname(file)).toLowerCase();
    if (!SCENES.includes(key)) {
      unknown.push(file);
      continue;
    }
    await sharp(resolve(scenesDir, file))
      .rotate()
      .resize(1600, 1600, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 82 })
      .toFile(resolve(target, "scenes", `${key}.jpg`));
    done.push(key);
  }
  const have = SCENES.filter((k) => existsSync(resolve(target, "scenes", `${k}.jpg`)));
  console.log(`Сцены: взято ${done.length}, всего есть ${have.length} из ${SCENES.length}`);
  const missing = SCENES.filter((k) => !have.includes(k));
  if (missing.length) console.log(`  Ещё нет: ${missing.join(", ")}`);
  if (unknown.length) console.log(`  Не узнал по имени (нужны имена из списка выше): ${unknown.join(", ")}`);
  console.log("\nДальше: npm run screenshots — пересобрать фирму и переснять кадры.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
