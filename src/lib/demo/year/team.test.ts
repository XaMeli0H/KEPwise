// Сторож состава демо: лицо, имя и пол — одна запись.
//
// На кадрах App Store от 19.10 владелица стояла с мужским портретом, а трое разных людей
// в чате — с одним лицом: фото раздавались по порядку списка, отдельно от имён. Здесь это
// нельзя повторить молча: один файл — одному человеку, женский портрет — женскому имени,
// и файл обязан лежать в public/demo-assets (иначе у человека на проде тихо нет фото).
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { DEMO_ASSETS_DIR } from "../assets";
import { DEMO_OWNER_NAME } from "../constants";
import { DEMO_FACES, DEMO_TEAM, DEMO_WOMEN } from "./team";

describe("демо: люди с лицом", () => {
  it("один портрет — одному человеку", () => {
    const files = Object.values(DEMO_FACES);
    expect(new Set(files).size).toBe(files.length);
  });

  it("женский портрет — у женского имени, мужской — у мужского", () => {
    for (const [name, key] of Object.entries(DEMO_FACES)) {
      const female = /^faces\/w\d+\./.test(key);
      const male = /^faces\/m\d+\./.test(key);
      expect(female || male, `${key}: имя файла должно начинаться с m или w`).toBe(true);
      expect(female, `${name} ← ${key}`).toBe(DEMO_WOMEN.has(name));
    }
  });

  it("файл каждого портрета лежит в public/demo-assets", () => {
    for (const key of Object.values(DEMO_FACES)) {
      expect(existsSync(resolve(process.cwd(), "public", DEMO_ASSETS_DIR, key)), key).toBe(true);
    }
  });

  it("у владельца и у каждого аккаунта состава есть лицо: они пишут в чат", () => {
    for (const name of [DEMO_OWNER_NAME, ...DEMO_TEAM.map((a) => a.name)]) {
      expect(DEMO_FACES[name], name).toBeTruthy();
    }
  });

  it("ключи почты аккаунтов не повторяются", () => {
    const keys = DEMO_TEAM.map((a) => a.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
