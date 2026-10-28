// Проверки каталога витрин. Две из них стерегут не код, а согласованность с
// базой: выдуманная колонка и забытая витрина ломаются молча — модель напишет
// запрос, база ответит ошибкой, а человек увидит «не смог посчитать».
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ModuleAccess } from "@/types/database";
import { DATASETS, catalogText, closedModulesFor, datasetsFor } from "./datasets";

const ROOT = join(import.meta.dirname, "..", "..", "..");
const MIGRATIONS = join(ROOT, "supabase", "migrations");

/**
 * Имена витрин, которые живут в базе после всех миграций по порядку: создание
 * добавляет, `drop view` без пересоздания в той же миграции убирает. До 02.10
 * сверка шла только с 105, и витрины из поздних миграций (216) она не видела.
 */
function viewsInMigration(): Set<string> {
  const names = new Set<string>();
  for (const file of readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort()) {
    const sql = readFileSync(join(MIGRATIONS, file), "utf8").replace(/--[^\n]*/g, "");
    const events = [...sql.matchAll(/\b(create(?: or replace)? view|drop view(?: if exists)?)\s+ai\.([a-z_]+)/gi)];
    for (const m of events) {
      if (m[1].toLowerCase().startsWith("drop")) names.delete(`ai.${m[2]}`);
      else names.add(`ai.${m[2]}`);
    }
  }
  if (names.size === 0) throw new Error(`В ${MIGRATIONS} не найдено ни одного представления ai.*`);
  return names;
}

const full = (): ModuleAccess => ({
  fleet: "edit",
  fuel: "view",
  inspection: "view",
  maintenance: "edit",
  claims: "view",
  hr: "view",
  scheduling: "edit",
  insurance: "view",
  // Витрина Marktzugang — на своём праве с 207, не на compliance.
  marktzugang: "view",
  compliance: "view",
  incidents: "view",
});

describe("каталог витрин", () => {
  it("совпадает с тем, что создано миграциями", () => {
    const inMigration = viewsInMigration();
    const inCatalog = new Set(DATASETS.map((d) => d.name));

    const missing = [...inMigration].filter((n) => !inCatalog.has(n)).sort();
    const extra = [...inCatalog].filter((n) => !inMigration.has(n)).sort();

    expect(
      missing,
      `Витрина есть в базе, но модель о ней не знает: ${missing.join(", ")}.\n` +
        "Добавил представление в миграцию — добавь строку в DATASETS.",
    ).toEqual([]);
    expect(
      extra,
      `В каталоге есть витрины, которых в базе нет: ${extra.join(", ")}.\n` +
        "Модель напишет по ним запрос и получит ошибку базы.",
    ).toEqual([]);
  });

  it("у каждой витрины есть модуль, однострочное назначение и колонки", () => {
    for (const d of DATASETS) {
      expect(d.name, `${d.name}: имя должно начинаться с ai.`).toMatch(/^ai\.[a-z_]+$/);
      expect(d.purpose.trim(), `${d.name}: пустое назначение`).not.toBe("");
      expect(d.purpose, `${d.name}: назначение — одна строка`).not.toContain("\n");
      expect(d.columns, `${d.name}: колонки не перечислены`).toMatch(/\w+ (text|int|numeric|date|bool|uuid)/);
    }
  });

  it("у админа доступны все двадцать семь", () => {
    const all = datasetsFor({}, true);
    expect(all).toHaveLength(27);
    expect(all).toHaveLength(DATASETS.length);
    expect(closedModulesFor({}, true)).toEqual([]);
  });

  it("права читаются как у инструментов: view и edit открывают, отсутствие — нет", () => {
    const names = datasetsFor({ fuel: "view", maintenance: "edit" }, false).map((d) => d.name);
    expect(names).toEqual(["ai.fuel_fills", "ai.fuel", "ai.fuel_cards", "ai.repairs", "ai.stock", "ai.stock_lots", "ai.equipment"]);
  });

  it("в тексте только доступные витрины, закрытых имён нет", () => {
    const access: ModuleAccess = { fuel: "view", scheduling: "view" };
    const text = catalogText(datasetsFor(access, false), closedModulesFor(access, false));

    expect(text).toContain("ai.fuel");
    expect(text).toContain("ai.absences");
    // Именно этого и добиваемся: о закрытой витрине модель не знает и запроса
    // по ней не напишет — оборот на отказ шлюза не тратится.
    for (const d of DATASETS.filter((x) => x.module !== "fuel" && x.module !== "scheduling")) {
      expect(text, `в каталоге просочилась закрытая витрина ${d.name}`).not.toContain(d.name);
    }
  });

  it("колонки доступной витрины видны модели целиком", () => {
    const text = catalogText(datasetsFor({ fuel: "view" }, false), []);
    expect(text).toContain("l_per_100km");
    expect(text).toContain("norm_l_per_100km");
  });

  it("закрытые разделы названы по-человечески, а не ключом модуля", () => {
    const access: ModuleAccess = { fleet: "view" };
    const text = catalogText(datasetsFor(access, false), closedModulesFor(access, false));

    expect(text).toContain("«Страховки»");
    expect(text).toContain("«Мастерская»");
    expect(text).toContain("«Marktzugang»");

    // Ключей модулей в перечислении быть не должно: человек их нигде не видит.
    // Сверяем именно строку перечисления — слово insurance законно встречается
    // среди значений doc_type в доступной витрине документов.
    const closedLine = text.split("\n").find((l) => l.startsWith("ЗАКРЫТЫЕ РАЗДЕЛЫ")) ?? "";
    for (const key of ["insurance", "compliance", "maintenance", "hr", "claims"]) {
      expect(closedLine, `в списке закрытых разделов оказался ключ модуля ${key}`).not.toContain(key);
    }
  });

  it("открытый раздел в списке закрытых не оказывается", () => {
    const access: ModuleAccess = { insurance: "view" };
    expect(closedModulesFor(access, false)).not.toContain("insurance");
    const text = catalogText(datasetsFor(access, false), closedModulesFor(access, false));
    expect(text).not.toContain("«Страховки»");
  });

  it("прав нет вовсе: витрин нет, но все одиннадцать разделов названы", () => {
    const text = catalogText(datasetsFor({}, false), closedModulesFor({}, false));

    expect(closedModulesFor({}, false)).toHaveLength(11);
    expect(text).not.toContain("ai.");
    for (const label of [
      "«Автопарк»",
      "«Топливо»",
      "«Осмотр авто»",
      "«Мастерская»",
      "«Жалобы»",
      "«Сотрудники»",
      "«Отпуска»",
      "«Страховки»",
      "«Marktzugang»",
      "«Compliance»",
      "«ДТП и штрафы»",
    ]) {
      expect(text, `не назван закрытый раздел ${label}`).toContain(label);
    }
  });

  it("у полного доступа закрытых разделов нет и упоминания о них тоже", () => {
    const access = full();
    const text = catalogText(datasetsFor(access, false), closedModulesFor(access, false));
    expect(datasetsFor(access, false)).toHaveLength(27);
    expect(text).not.toContain("ЗАКРЫТЫЕ РАЗДЕЛЫ");
  });
});
