// Сторож: данные топлива читаются и пишутся только под головой компании (230).
//
// С 06.10 восемь таблиц данных топлива (выписки, заправки, счета и их слагаемые, цены,
// станции, находки и настройки аудита) лежат в ГОЛОВНОЙ организации — из какой бы
// локации человек ни работал. Ошибка здесь тихая наполовину: запись с id депо база
// отклонит громко (триггер `fuel_data_head_only`), а вот ЧТЕНИЕ с `session.organization.id`
// в депо просто вернёт ноль строк — пустой экран «заправок нет» без единой ошибки. Ровно
// так выглядела бы забытая правка одного запроса.
//
// Правило по тексту: у каждой цепочки `.from("<таблица топлива>")` фильтр
// `.eq("organization_id", X)` и поле `organization_id: X` в самой цепочке берут X
//   • прямым вызовом `fuelOrgId(…)` / `fuelHeadOf(…)`, или
//   • переменной `fuelOrg` / `head` в файле, который эти помощники зовёт (так названо
//     везде, где приведение к голове сделано), или
//   • переменной с любым другим именем, если КАЖДОЕ её объявление в файле — из помощника
//     и параметров с таким именем в файле нет;
// иначе — в список исключений ниже с причиной (и, где можно, проверкой вызывающих).
// `.in("organization_id", …)` по таблицам топлива запрещён вовсе: «топливо нескольких
// локаций» после 230 не бывает. Полезная нагрузка, собранная вне цепочки (массив строк до
// `.insert(rows)`), этим сторожем не видна — её держит триггер базы.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { execSync } from "node:child_process";

const FUEL_DATA = [
  "fuel_statements",
  "fuel_transactions",
  "fuel_invoices",
  "fuel_invoice_parts",
  "fuel_prices",
  "fuel_stations",
  "fuel_audit_findings",
  "fuel_audit_settings",
  // Журнал месяцев аудита — тоже в голове (спек аудита по месяцам, § 3.3).
  "fuel_audit_month_events",
];
const HELPER = /\b(fuelOrgId|fuelHeadOf)\(/;
const VOCABULARY = ["fuelOrg", "head"];

/**
 * Исключения: файл → имя переменной → почему это голова. `callers` — где проверить, что
 * её действительно передают головой (текст, который обязан встретиться).
 */
const ALLOWED: Record<string, Record<string, { why: string; callers?: [file: string, text: string][] }>> = {
  "src/lib/fuel-audit/override-server.ts": {
    orgId: {
      why: "параметр writeVehicleOverride; оба вызывающих передают fuelOrgId(session)",
      callers: [
        ["src/lib/actions/fuel-transactions.ts", "const orgId = fuelOrgId(session)"],
        ["src/lib/actions/fuel-audit.ts", "writeVehicleOverride(session, fuelOrgId(session),"],
      ],
    },
  },
  "src/lib/fuel-audit/station-merge.ts": {
    head: {
      why: "параметр mergeAndMapStations; загрузки выписки и счёта передают fuelOrgId(session)",
      callers: [
        ["src/lib/actions/fuel-statements.ts", "mergeAndMapStations(supabase, fuelOrg,"],
        ["src/lib/actions/fuel-invoices.ts", "mergeAndMapStations(supabase, fuelOrg,"],
      ],
    },
  },
  "src/lib/demo/seed-fuel.ts": {
    companyId: {
      why: "демо-сид: companyId — головная организация демо (её создаёт reset.ts без parent_id); строку депо отклонил бы триггер",
      callers: [["src/lib/demo/seed.ts", "seedDemoFuel(admin, { companyId, depotId,"]],
    },
  },
  "src/lib/demo/year/acts.ts": {
    companyId: {
      why: "демо-сид «год работы»: YearCtx.companyId — головная организация демо-фирмы (reset.ts и seed-showcase.ts создают её без parent_id); читает заправки, чтобы акты не расходились с топливом",
      callers: [
        ["src/lib/demo/reset.ts", "loadYearContext(admin, { companyId, ownerUserId,"],
        ["scripts/seed-showcase.ts", "loadYearContext(admin, { companyId, ownerUserId,"],
      ],
    },
  },
};

type Hit = { file: string; table: string; kind: "eq" | "in" | "payload"; expr: string };

function fuelFilters(): Hit[] {
  const files = execSync(
    `grep -rlE --include=*.ts --include=*.tsx '\\.from\\("(${FUEL_DATA.join("|")})"\\)' src || true`,
    { encoding: "utf8" },
  ).split("\n").filter((f) => f && !f.includes(".test."));
  const hits: Hit[] = [];
  for (const file of files) {
    const src = readFileSync(file, "utf8");
    // Цепочка — до ближайшего `;` или следующего `.from(` (как в сторожe unbounded-select).
    for (const m of src.matchAll(/\.from\(\s*"([a-z_]+)"\s*\)((?:(?!\.from\()[\s\S])*?)(?=;|\.from\()/g)) {
      const [, table, chain] = m;
      if (!FUEL_DATA.includes(table)) continue;
      for (const e of chain.matchAll(/\.(eq|in)\(\s*"organization_id",\s*/g)) {
        const rest = chain.slice(e.index! + e[0].length);
        const expr = (rest.match(/^[^,)]*(\([^)]*\))?/) ?? [""])[0].trim();
        hits.push({ file, table, kind: e[1] as "eq" | "in", expr });
      }
      for (const e of chain.matchAll(/organization_id:\s*([^,}\n]+)/g)) {
        hits.push({ file, table, kind: "payload", expr: e[1].trim() });
      }
    }
  }
  return hits;
}

function violation(h: Hit): string | null {
  const where = `${h.file} ${h.table} ${h.kind}(${h.expr})`;
  if (h.kind === "in") return `${where}: топливо нескольких организаций после 230 не бывает`;
  if (HELPER.test(h.expr)) return null;
  const id = h.expr;
  if (!/^[A-Za-z_$][\w$]*$/.test(id)) return `${where}: не помощник и не переменная (session.organization.id?)`;
  if (ALLOWED[h.file]?.[id]) return null;
  const src = readFileSync(h.file, "utf8");
  if (VOCABULARY.includes(id) && HELPER.test(src)) return null;
  const decls = [...src.matchAll(new RegExp(String.raw`(?:const|let|var)\s+${id}\s*(?::[^=;]+)?=\s*([^;\n]+)`, "g"))].map((d) => d[1]);
  const params = [...src.matchAll(new RegExp(String.raw`[(,]\s*${id}\??\s*:\s*string`, "g"))];
  if (decls.length > 0 && params.length === 0 && decls.every((d) => HELPER.test(d))) return null;
  return `${where}: «${id}» не выведен из fuelOrgId/fuelHeadOf`;
}

describe("данные топлива — только под головой компании (230)", () => {
  const hits = fuelFilters();

  it("сторож что-то находит, а не молчит вхолостую", () => {
    expect(hits.length).toBeGreaterThan(30);
    expect(hits.some((h) => h.file === "src/lib/fuel-audit/query.ts")).toBe(true);
  });

  it("каждый фильтр и каждое поле organization_id таблиц топлива — голова", () => {
    const bad = hits.map(violation).filter((v): v is string => v !== null);
    expect(
      bad,
      "Данные топлива с 230 лежат в головной организации. Возьми id из fuelOrgId(session) " +
        "(действие с сессией) или await fuelHeadOf(orgId) (функция, которую зовут с id локации). " +
        "Если это и так голова — добавь исключение с причиной в ALLOWED.",
    ).toEqual([]);
  });

  it("исключения не протухли: файл и имя ещё встречаются, вызывающие передают голову", () => {
    const used = new Set(hits.map((h) => `${h.file}|${h.expr}`));
    for (const [file, names] of Object.entries(ALLOWED)) {
      for (const [name, rule] of Object.entries(names)) {
        expect(used.has(`${file}|${name}`), `исключение ${file} → ${name} больше не нужно`).toBe(true);
        for (const [caller, text] of rule.callers ?? []) {
          expect(readFileSync(caller, "utf8"), `${caller}: ${rule.why}`).toContain(text);
        }
      }
    }
  });

  it("правило ловит забытое приведение (проверка самого сторожа)", () => {
    expect(violation({ file: "src/lib/fuel-audit/query.ts", table: "fuel_transactions", kind: "eq", expr: "session.organization.id" })).not.toBeNull();
    expect(violation({ file: "src/lib/fuel-audit/query.ts", table: "fuel_transactions", kind: "in", expr: "companyIds" })).not.toBeNull();
    expect(violation({ file: "src/lib/fuel-audit/query.ts", table: "fuel_transactions", kind: "eq", expr: "orgId" })).not.toBeNull();
    expect(violation({ file: "src/lib/fuel-audit/query.ts", table: "fuel_transactions", kind: "eq", expr: "fuelOrgId(session)" })).toBeNull();
  });
});
