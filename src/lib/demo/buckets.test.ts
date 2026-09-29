// Сторож: каждый бакет Storage из миграций отнесён либо к бакетам организации
// (их чистит ночной сброс демо), либо к общим (их не трогает никто).
//
// Зачем: новый бакет без записи здесь — это файлы демо-компании, которые копятся
// каждую ночь, или, хуже, общий бакет, который однажды начнут «чистить по id».
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ORG_KEYED_BUCKETS, SHARED_BUCKETS } from "./storage-cleanup";

const DIR = "supabase/migrations";

function bucketsFromMigrations(): string[] {
  const ids = new Set<string>();
  for (const file of readdirSync(DIR).filter((f) => f.endsWith(".sql"))) {
    const sql = readFileSync(join(DIR, file), "utf8")
      .split("\n")
      .filter((l) => !l.trim().startsWith("--"))
      .join("\n");
    for (const m of sql.matchAll(/insert\s+into\s+storage\.buckets\b([\s\S]*?);/gi)) {
      const values = m[1].slice(m[1].search(/values/i));
      // Первая строка каждого кортежа — id бакета: ('id', 'name', …).
      for (const t of values.matchAll(/\(\s*'([a-z0-9_-]+)'/gi)) ids.add(t[1]);
    }
  }
  return [...ids].sort();
}

describe("бакеты Storage классифицированы для сброса демо", () => {
  it("миграции создают бакеты (парсер не сломался)", () => {
    expect(bucketsFromMigrations()).toContain("signatures");
    expect(bucketsFromMigrations()).toContain("briefing-templates");
  });

  it("каждый бакет — либо организации, либо общий", () => {
    const known = new Set<string>([...ORG_KEYED_BUCKETS, ...SHARED_BUCKETS]);
    const unknown = bucketsFromMigrations().filter((b) => !known.has(b));
    expect(
      unknown,
      `Новый бакет не отнесён ни к ORG_KEYED_BUCKETS, ни к SHARED_BUCKETS (src/lib/demo/storage-cleanup.ts).\n` +
        `Путь начинается с id организации — в ORG_KEYED_BUCKETS (ночной сброс демо удалит файлы старой компании);\n` +
        `общий для всех фирм — в SHARED_BUCKETS (сброс его не тронет).`,
    ).toEqual([]);
  });

  it("списки не пересекаются и не содержат бакетов, которых нет в миграциях", () => {
    const fromDb = new Set(bucketsFromMigrations());
    const overlap = ORG_KEYED_BUCKETS.filter((b) => (SHARED_BUCKETS as readonly string[]).includes(b));
    expect(overlap).toEqual([]);
    expect([...ORG_KEYED_BUCKETS, ...SHARED_BUCKETS].filter((b) => !fromDb.has(b))).toEqual([]);
  });
});
