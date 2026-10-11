// Иконка и заставка iOS из поставки логотипа (kepwise-logo/NEW2/deliver).
// Запуск: из mobile/ — `npm run icons` (sharp берётся из корневого node_modules).
// App Store не принимает иконку с альфа-каналом — сплющиваем на navy.
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const sharp = createRequire(path.join(root, "package.json"))("sharp");
const NAVY = "#0f1b35";
const src = path.join(root, "kepwise-logo/NEW2/deliver/02-app-icons/ios-1024.png");
const assets = path.join(here, "../ios/App/App/Assets.xcassets");

await sharp(src).flatten({ background: NAVY }).removeAlpha().png()
  .toFile(path.join(assets, "AppIcon.appiconset/AppIcon-512@2x.png"));

// Заставка: знак «K» 600px по центру navy-полотна 2732×2732 (одна картинка на все экраны).
const mark = await sharp(src).resize(600, 600).png().toBuffer();
const splash = await sharp({ create: { width: 2732, height: 2732, channels: 3, background: NAVY } })
  .composite([{ input: mark, gravity: "center" }]).png().toBuffer();
for (const n of ["splash-2732x2732.png", "splash-2732x2732-1.png", "splash-2732x2732-2.png"]) {
  await sharp(splash).toFile(path.join(assets, "Splash.imageset", n));
}
console.log("icons: ok");
