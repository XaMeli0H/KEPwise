// Сторож 289: колонка с путём объекта в Storage не остаётся без ограничения формы.
//
// 12.11 проверка безопасности нашла около тридцати колонок (`file_path`, `signature_path`,
// `photo_path`, `*_paths`), где база не проверяла, КУДА указывает путь. Сотрудник с правом
// записи в таблицу вписывал в строку путь файла другого модуля или другой фирмы, а код,
// который подписывает «файл этой строки», выдавал его. Миграция 289 поставила ограничение
// `<таблица>_<колонка>_shape` на каждую такую колонку. Ошибка тихая: новая таблица с
// колонкой пути без ограничения работает, выглядит нормально и снова открывает ту же дыру.
//
// Тест читает миграции и требует для каждой найденной колонки пути одно из трёх:
//   1. ограничение `<таблица>_<колонка>_shape` в миграциях, и в его тексте есть эта колонка;
//   2. ограничение с другим именем, записанное в EXISTING_SHAPES (оно появилось раньше 289);
//   3. запись в EXCLUDED с причиной — колонка хранит не путь в Storage.
// Ограничение, которое просто есть в миграциях, но колонку не проверяет, тест не засчитает.

import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const DIR = "supabase/migrations";

/** Ограничения формы, созданные до 289 под другими именами: колонка → имя ограничения. */
const EXISTING_SHAPES: Record<string, string> = {
  "import_runs.file_path": "import_runs_file_path_shape",
  "accident_photos.file_path": "accident_photos_path_own",
  "sick_leave_certificates.file_path": "sick_leave_certificates_path_shape",
  "workshop_equipment_files.file_path": "workshop_equipment_files_path_check",
  "workshop_invoice_files.file_path": "workshop_invoice_files_path_check",
};

/** Колонки, которые похожи на путь, но не путь в Storage (или недоступны фирме). */
const EXCLUDED: Record<string, string> = {
  "presence.path": "маршрут страницы приложения («где я сейчас»), не файл",
  "usage_events.path": "маршрут страницы приложения для статистики, не файл",
  "perf_samples.path": "маршрут страницы для замеров скорости, не файл",
  "briefing_templates.storage_path":
    "библиотека образцов платформы: у таблицы нет политик, пишет только платформа сервисным ключом по своим колонкам",
};

/** Имя колонки, похожее на путь в Storage. */
function looksLikePath(column: string): boolean {
  return /(path|paths)$/.test(column) || /^(photo|file|image|scan|document|attachment|signature)_urls?$/.test(column);
}

/** Текст без комментариев и без содержимого строковых литералов (запятые и скобки в них не мешают). */
function clean(sql: string): string {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/--[^\n]*/g, "")
    .replace(/'(?:[^']|'')*'/g, "''");
}

const strip = (name: string) => name.replace(/^public\./i, "").replace(/"/g, "").toLowerCase();

interface Found {
  /** `таблица.колонка` по ПОСЛЕДНЕМУ имени таблицы (с учётом переименований). */
  key: string;
  table: string;
  column: string;
}

function discover(files: string[]): { columns: Found[]; sqlAll: string } {
  // таблица → колонки-пути; переименования и удаления применяются по порядку файлов
  const tables = new Map<string, Set<string>>();
  let sqlAll = "";
  for (const f of files) {
    const sql = clean(readFileSync(join(DIR, f), "utf8"));
    sqlAll += "\n" + sql;

    for (const m of sql.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?([a-z_."0-9]+)\s*\(/gi)) {
      const table = strip(m[1]);
      // тело до закрывающей скобки на нулевой глубине
      let depth = 1;
      let i = (m.index ?? 0) + m[0].length;
      const start = i;
      for (; i < sql.length && depth > 0; i++) {
        if (sql[i] === "(") depth++;
        else if (sql[i] === ")") depth--;
      }
      const body = sql.slice(start, i - 1);
      // верхний уровень: разбиваем по запятым вне скобок
      const items: string[] = [];
      let d = 0;
      let cur = "";
      for (const ch of body) {
        if (ch === "(") d++;
        if (ch === ")") d--;
        if (ch === "," && d === 0) {
          items.push(cur);
          cur = "";
        } else cur += ch;
      }
      items.push(cur);
      const set = tables.get(table) ?? new Set<string>();
      for (const item of items) {
        const c = /^\s*([a-z_0-9]+)\s+text(\[\])?(?![a-z_0-9])/i.exec(item);
        if (c && looksLikePath(c[1].toLowerCase())) set.add(c[1].toLowerCase());
      }
      tables.set(table, set);
    }

    for (const stmt of sql.split(";")) {
      const alter = /^\s*alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?([a-z_."0-9]+)\s+([\s\S]*)$/i.exec(stmt);
      if (!alter) continue;
      const table = strip(alter[1]);
      const rest = alter[2];
      const rename = /^rename\s+to\s+([a-z_"0-9]+)/i.exec(rest);
      if (rename) {
        const set = tables.get(table);
        if (set) {
          tables.delete(table);
          tables.set(strip(rename[1]), set);
        }
        continue;
      }
      for (const a of rest.matchAll(/add\s+column\s+(?:if\s+not\s+exists\s+)?([a-z_0-9]+)\s+text(\[\])?(?![a-z_0-9])/gi)) {
        if (looksLikePath(a[1].toLowerCase())) {
          const set = tables.get(table) ?? new Set<string>();
          set.add(a[1].toLowerCase());
          tables.set(table, set);
        }
      }
      for (const d of rest.matchAll(/drop\s+column\s+(?:if\s+exists\s+)?([a-z_0-9]+)/gi)) {
        tables.get(table)?.delete(d[1].toLowerCase());
      }
    }
    for (const m of sql.matchAll(/drop\s+table\s+(?:if\s+exists\s+)?([a-z_."0-9]+)/gi)) {
      tables.delete(strip(m[1]));
    }
  }
  const columns: Found[] = [];
  for (const [table, set] of tables) {
    for (const column of set) columns.push({ key: `${table}.${column}`, table, column });
  }
  return { columns: columns.sort((a, b) => a.key.localeCompare(b.key)), sqlAll };
}

/** Текст ограничения `name`: от его имени до конца оператора (или 2500 знаков) — в нём должна быть колонка. */
function constraintText(sqlAll: string, name: string): string | null {
  const at = sqlAll.search(new RegExp(`constraint\\s+${name}\\b(?!\\s*;)`, "i"));
  if (at < 0) return null;
  const rest = sqlAll.slice(at, at + 2500);
  const semi = rest.indexOf(";");
  return semi >= 0 ? rest.slice(0, semi) : rest;
}

const files = readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort();
const { columns, sqlAll } = discover(files);

describe("колонки с путём в Storage: форма пути закреплена (289)", () => {
  it("разбор миграций находит колонки путей (иначе сторож слеп)", () => {
    expect(columns.length).toBeGreaterThanOrEqual(40);
    for (const known of ["employee_documents.file_path", "feedback_messages.photo_paths", "ma_documents.file_path"]) {
      expect(columns.map((c) => c.key), `не нашёл ${known}`).toContain(known);
    }
  });

  for (const col of columns) {
    it(`${col.key}: есть ограничение формы или причина исключения`, () => {
      if (EXCLUDED[col.key]) return;
      const name = EXISTING_SHAPES[col.key] ?? `${col.table}_${col.column}_shape`;
      const text = constraintText(sqlAll, name);
      expect(
        text,
        `${col.key}: нет ограничения ${name}. Колонка хранит путь объекта в Storage — добавьте check, который ` +
          `закрепляет папку модуля, id родителя и одно имя файла (образцы: 186, 185, 289). Если колонка хранит НЕ ` +
          `путь в Storage, внесите её в EXCLUDED этого теста с причиной.`,
      ).not.toBeNull();
      expect(text, `${col.key}: в тексте ограничения ${name} нет самой колонки`).toMatch(
        new RegExp(`\\b${col.column}\\b`),
      );
    });
  }

  it("списки EXISTING_SHAPES и EXCLUDED не устарели: каждая запись — реальная колонка", () => {
    const keys = new Set(columns.map((c) => c.key));
    for (const k of [...Object.keys(EXISTING_SHAPES), ...Object.keys(EXCLUDED)]) {
      expect(keys.has(k), `${k} нет среди колонок путей в миграциях — уберите запись`).toBe(true);
    }
  });

  it("исключения не покрыты ограничением заодно (запись лишняя)", () => {
    for (const k of Object.keys(EXCLUDED)) {
      const [table, column] = k.split(".");
      expect(constraintText(sqlAll, `${table}_${column}_shape`), `${k} исключена, но ограничение есть`).toBeNull();
    }
  });
});
