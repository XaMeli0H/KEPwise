// Сторож: политика вставки в бакет `reports` снята и не возвращена.
//
// Отдельным файлом от `stored-html-served-safely.test.ts` намеренно: миграция 287
// выпускается ПОСЛЕ кода (сначала на прод уходит код, который кладёт снимки актов
// сервисным ключом, потом миграция снимает у людей право вставки). Этот тест читает
// папку миграций и поэтому уходит в репозиторий вместе с файлом 287, вторым шагом.

import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const POLICY = "org members upload reports";

describe("в бакет reports пишет только сервер (миграции)", () => {
  it("политика вставки для людей снята и не возвращена более поздней миграцией", () => {
    const dir = "supabase/migrations";
    let created = "";
    let dropped = "";
    for (const file of readdirSync(dir).sort()) {
      const sql = readFileSync(join(dir, file), "utf8");
      if (new RegExp(`create policy "${POLICY}"`, "i").test(sql)) created = file;
      if (new RegExp(`drop policy if exists "${POLICY}"`, "i").test(sql)) dropped = file;
    }
    expect(created, "политика когда-то создавалась — иначе сторож смотрит не туда").not.toBe("");
    expect(
      dropped > created,
      `политика «${POLICY}» создана в ${created} позже, чем снята (${dropped || "нигде"}): ` +
        "любой с правом записи в автопарк снова может подложить свой HTML под именем акта.",
    ).toBe(true);
  });
});
