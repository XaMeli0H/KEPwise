import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";

// Миграция 283 (Digitaler Fahrzeugschein): переезд машины между локациями —
// security definer `move_vehicle_to_location` (132 → 150 → 162 → 164 → 185 →
// 187 → 249) — переносит organization_id каждой дочерней таблицы поимённым
// списком `update public.<t> set organization_id = p_target`. Новая таблица с
// vehicle_id, забытая в этом списке, после переезда остаётся в старой локации:
// карточка машины в новой локации её не видит, а старая видит строки машины,
// которой у неё нет. Ни сборка, ни тесты этого не ловят — только этот сторож.
//
// Сторож берёт ПОСЛЕДНЕЕ определение функции по всем миграциям и сверяет его
// список update с таблицами, у которых есть organization_id и vehicle_id со
// ссылкой на public.vehicles.
//
// Исключения — только с причиной. Таблицы ниже не переносились и до 283; новая
// таблица сюда попадать не должна — её место в теле функции.
const EXEMPT: Record<string, string> = {
  fuel_transactions:
    "как было до 283: заправки из выписки Hoyer — документ фирмы, лежат там, куда загружена " +
    "выписка (решение владельца, 198: «НЕ едут заправки, выписки, счета и находки аудита»)",
  fuel_audit_findings: "как было до 283: находки аудита топлива — при выписке, не при машине (198)",
  vehicle_positions:
    "как было до 283: строка точки KEPgeo на машину провайдера, перезаписывается кроном " +
    "раз в минуту и сшивается с парком по госномеру (179) — не история машины",
  kepgeo_command_log: "как было до 283: журнал команд KEPgeo (183) — след фирмы, где команду отдали",
  vehicle_day_marks:
    "как было до 283: ручные отметки дня E/W/S (217) — лист депо за прошлые дни, " +
    "не переносился; решение о переносе — отдельно, не в 283",
  odometer_reading_traces:
    "как было до 283: след источника пробега (266) не переносился; решение о переносе — " +
    "отдельно, не в 283",
};

const dir = "supabase/migrations";
const files = readdirSync(dir)
  .filter((f) => f.endsWith(".sql"))
  .sort()
  .map((f) => readFileSync(`${dir}/${f}`, "utf8").replace(/--.*$/gm, ""));

const ident = String.raw`(?:public\.)?"?(\w+)"?`;
const VEHICLE_FK = /(^|[,(\s])"?vehicle_id"?\s+uuid\b[^,]*?\breferences\s+(?:public\.)?"?vehicles"?\s*\(/i;
const ORG_COL = /(^|[,(\s])"?organization_id"?\s+uuid\b/i;

function tableBody(sql: string, from: number): string {
  let depth = 1;
  let i = from;
  for (; i < sql.length && depth > 0; i++) {
    if (sql[i] === "(") depth++;
    else if (sql[i] === ")") depth--;
  }
  return sql.slice(from, i);
}

/** Таблицы с organization_id и vehicle_id → public.vehicles, живые после всех миграций. */
function vehicleChildren(): Set<string> {
  const withOrg = new Set<string>();
  const withVehicle = new Set<string>();
  for (const sql of files) {
    const create = new RegExp(String.raw`create table (?:if not exists )?${ident}\s*\(`, "gi");
    for (let m = create.exec(sql); m; m = create.exec(sql)) {
      const t = m[1].toLowerCase();
      const body = tableBody(sql, create.lastIndex);
      if (ORG_COL.test(body)) withOrg.add(t);
      if (VEHICLE_FK.test(body)) withVehicle.add(t);
    }
    const addOrg = new RegExp(String.raw`alter table (?:if exists )?(?:only )?${ident}[^;]*?add column (?:if not exists )?"?organization_id"?\s+uuid\b`, "gi");
    for (let m = addOrg.exec(sql); m; m = addOrg.exec(sql)) withOrg.add(m[1].toLowerCase());
    const addVehicle = new RegExp(String.raw`alter table (?:if exists )?(?:only )?${ident}[^;]*?add column (?:if not exists )?"?vehicle_id"?\s+uuid\b[^;,]*?references\s+(?:public\.)?"?vehicles"?\s*\(`, "gi");
    for (let m = addVehicle.exec(sql); m; m = addVehicle.exec(sql)) withVehicle.add(m[1].toLowerCase());
    const dropOrg = new RegExp(String.raw`alter table (?:if exists )?(?:only )?${ident}[^;]*?drop column (?:if exists )?"?organization_id"?\b`, "gi");
    for (let m = dropOrg.exec(sql); m; m = dropOrg.exec(sql)) withOrg.delete(m[1].toLowerCase());
    const drop = new RegExp(String.raw`drop table (?:if exists )?${ident}`, "gi");
    for (let m = drop.exec(sql); m; m = drop.exec(sql)) {
      withOrg.delete(m[1].toLowerCase());
      withVehicle.delete(m[1].toLowerCase());
    }
  }
  return new Set([...withVehicle].filter((t) => withOrg.has(t)));
}

/** Тело последнего `create or replace function public.move_vehicle_to_location`. */
function lastMoveBody(): string {
  let body = "";
  const head = /create (?:or replace )?function (?:public\.)?move_vehicle_to_location\s*\([^)]*\)[\s\S]*?\bas\s+(\$\w*\$)/gi;
  for (const sql of files) {
    head.lastIndex = 0;
    for (let m = head.exec(sql); m; m = head.exec(sql)) {
      const tag = m[1];
      const start = head.lastIndex;
      const end = sql.indexOf(tag, start);
      body = sql.slice(start, end);
    }
  }
  return body;
}

function movedTables(body: string): Set<string> {
  const out = new Set<string>();
  const upd = new RegExp(String.raw`update ${ident}(?:\s+\w+)?\s+set\s+organization_id\s*=\s*p_target`, "gi");
  for (let m = upd.exec(body); m; m = upd.exec(body)) out.add(m[1].toLowerCase());
  return out;
}

describe("переезд машины тянет все дочерние таблицы (283)", () => {
  const children = vehicleChildren();
  const body = lastMoveBody();
  const moved = movedTables(body);

  it("каждая таблица с vehicle_id → vehicles есть в move_vehicle_to_location", () => {
    const missing = [...children].filter((t) => !moved.has(t) && !(t in EXEMPT)).sort();
    expect(
      missing,
      "Таблица с vehicle_id не едет за машиной при переезде между локациями. Добавь в своей " +
        "миграции create or replace public.move_vehicle_to_location (полное тело последней " +
        "редакции) со строкой:\n" +
        "  update public.<t> set organization_id = p_target where vehicle_id = p_vehicle;\n" +
        "Или в EXEMPT с причиной, если строка законно остаётся в старой локации.",
    ).toEqual([]);
  });

  it("исключения — реальные дочерние таблицы, которые не переезжают", () => {
    for (const t of Object.keys(EXEMPT)) {
      expect(children.has(t), `${t} больше не дочерняя таблица vehicles — убери исключение`).toBe(true);
      expect(moved.has(t), `${t} уже переносится — исключение лишнее`).toBe(false);
    }
  });

  it("разбор видит функцию и таблицы, а не пустоту", () => {
    expect(body).toContain("kepwise.renumber");
    expect(moved.has("vehicle_documents")).toBe(true);
    expect(moved.has("vehicle_damage_marks")).toBe(true);
    expect(children.has("vehicle_documents")).toBe(true);
    expect(children.size).toBeGreaterThanOrEqual(15);
  });
});
