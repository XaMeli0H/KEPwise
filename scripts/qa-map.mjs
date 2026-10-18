#!/usr/bin/env node
// scripts/qa-map.mjs — карта приложения для проверок.
//
// Смысл: список того, что нужно проверить, нельзя вести руками. Он устаревает
// в тот же день, когда появляется новый модуль, и дыры в нём не видно — ровно
// поэтому нас находит клиент, а не проверка.
//
// Поэтому карта СОБИРАЕТСЯ ИЗ КОДА: маршруты, серверные действия, таблицы,
// модули. Появился новый вертикальный срез — он сам оказался в карте, и всё,
// что его не покрыло, видно сразу. Карту читают и сторожа (npm run qa:*), и
// агенты-ревьюеры (/qa).
//
// Запуск: npm run qa:map [--json]

import { readdirSync, readFileSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { join, relative } from "node:path";

const APP_DIR = "src/app/(app)";
const ACTIONS_DIR = "src/lib/actions";
const MIGRATIONS_DIR = "supabase/migrations";
const LIB_DIR = "src/lib";

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

const read = (p) => readFileSync(p, "utf8");

// ——— Маршруты: каждая страница приложения ———
function collectRoutes() {
  return walk(APP_DIR)
    .filter((p) => p.endsWith("page.tsx"))
    .map((file) => {
      const src = read(file);
      const route =
        "/" +
        relative(APP_DIR, file)
          .replace(/\/page\.tsx$/, "")
          .replace(/\(.*?\)\//g, "");
      // Параметры адреса, которыми открываются отдельные экраны (?add=, ?edit=).
      const params = [...new Set([...src.matchAll(/sp\.(\w+)\s*===?/g)].map((m) => m[1]))];
      const modules = [...new Set([...src.matchAll(/(?:hasModuleAccess|canEditModule)\(\s*session\s*,\s*["'](\w+)["']/g)].map((m) => m[1]))];
      // Мастерская (246): права на неё решает одна функция на фирму, модуль не пишется
      // литералом: `workshopPageRights(session)`, `requireWorkshopAccess()`,
      // `requireWorkshopEdit()` — всё это модуль «maintenance». `repairMenuRights(` —
      // чистая раскладка меню карточки машины, права она не проверяет: не считаем.
      if (/\b(?:workshopPageRights|requireWorkshopAccess|requireWorkshopEdit)\(/.test(src) && !modules.includes("maintenance")) {
        modules.push("maintenance");
      }
      return {
        route: route === "/" ? "/" : route.replace(/\/$/, ""),
        file,
        params,
        modules,
        redirects: /redirect\(/.test(src),
      };
    })
    .sort((a, b) => a.route.localeCompare(b.route));
}

// ——— Серверные действия: что они трогают и чем защищены ———
function collectActions() {
  const out = [];
  for (const file of readdirSync(ACTIONS_DIR).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))) {
    const src = read(join(ACTIONS_DIR, file));
    // Тело действия — от его объявления до следующего экспорта.
    const parts = src.split(/\nexport async function /).slice(1);
    for (const part of parts) {
      const name = part.match(/^(\w+)/)?.[1];
      if (!name) continue;
      const tables = [...new Set([...part.matchAll(/\.from\(\s*["'`]([a-z0-9_]+)["'`]\s*\)/g)].map((m) => m[1]))];
      const ops = [];
      if (/\.insert\(/.test(part)) ops.push("insert");
      if (/\.update\(/.test(part)) ops.push("update");
      if (/\.delete\(\s*\)/.test(part)) ops.push("delete");
      // Гарды KEPgeo (`firmContext`, `vehicleContext` из kepgeo-guard) — те же
      // require*, только с контекстом: без них все действия карты числились
      // «без гарда», а `listZones` — «делегирует:run» (стыки 26.09).
      // Действия ДО сессии или над своей же сессией (вход, выход, сброс пароля,
      // ссылка-приглашение) гарда прав не имеют по устройству — их защита в
      // капче, лимите и проверке токена. Такое действие помечает себя строкой
      // `// qa-map: public — <почему>` в теле: пометка видна на ревью, и
      // «гард не найден» остаётся списком настоящих вопросов (хвосты 18.10).
      const publicNote = part.split(/\nexport /)[0].match(/\/\/\s*qa-map:\s*public\b/);
      const guard =
        part.match(/await\s+(require\w+|getSessionContext|load\w+|firmContext|vehicleContext)\(/)?.[1] ??
        (publicNote ? "публичное" : null);
      // Помощники (первым аргументом идёт клиент базы) действиями не являются:
      // их зовёт другое действие, которое уже прошло гард.
      const helper = /^\w+\(\s*\n?\s*supabase\s*:/.test(part) || /^\w+\(\s*\n?\s*supabase\b/.test(part);
      out.push({ name, file, tables, ops, guard, helper });
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

// ——— Таблицы: из миграций, вместе с признаком RLS ———
function collectTables() {
  const created = new Map();
  const rls = new Set();
  for (const file of readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort()) {
    const src = read(join(MIGRATIONS_DIR, file));
    for (const m of src.matchAll(/create table (?:if not exists )?public\.(\w+)/gi)) {
      if (!created.has(m[1])) created.set(m[1], file);
    }
    for (const m of src.matchAll(/alter table public\.(\w+)\s+enable row level security/gi)) rls.add(m[1]);
  }
  return [...created]
    .map(([name, migration]) => ({ name, migration, rls: rls.has(name) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

// ——— Чистая логика: есть ли рядом тест ———
function collectPureLogic() {
  const skip = /\/(actions|supabase)\//;
  return walk(LIB_DIR)
    .filter((p) => p.endsWith(".ts") && !p.endsWith(".test.ts") && !p.endsWith(".d.ts") && !skip.test(p))
    .map((file) => ({ file, tested: walkHasTest(file) }))
    .sort((a, b) => a.file.localeCompare(b.file));
}
const allFiles = new Set(walk(LIB_DIR));
const walkHasTest = (file) => allFiles.has(file.replace(/\.ts$/, ".test.ts"));

const routes = collectRoutes();
const actions = collectActions();
const tables = collectTables();
const pure = collectPureLogic();

// ——— Дыры, которые видно прямо из карты ———
const inserts = new Set(actions.filter((a) => a.ops.includes("insert")).flatMap((a) => a.tables));
const deletes = new Set(actions.filter((a) => a.ops.includes("delete")).flatMap((a) => a.tables));

// Делегирование считается гардом: действие зовёт соседнее, а оно уже проверило
// права. Иначе список «без гарда» состоит из ложных срабатываний и его перестают
// читать — а вместе с ним и настоящие находки.
const guarded = new Set(actions.filter((a) => a.guard).map((a) => a.name));
// Плюс местные помощники файла: `resolveMemberUser` не экспортируется, но внутри
// зовёт requireAdmin — значит, зовущее его действие защищено.
for (const file of readdirSync(ACTIONS_DIR).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))) {
  const src = read(join(ACTIONS_DIR, file));
  for (const m of src.matchAll(/(?:async function|const)\s+(\w+)\s*[=(]/g)) {
    const body = src.slice(m.index, m.index + 1200);
    // Гарды KEPgeo зовут и внутри `Promise.all([vehicleContext(…), firmContext(…)])`
    // (история машины) — там `await` стоит перед Promise.all, а не перед гардом.
    if (/await\s+(require\w+|getSessionContext)\(|\b(firmContext|vehicleContext)\(/.test(body)) guarded.add(m[1]);
  }
}
for (const a of actions) {
  if (a.guard || a.helper) continue;
  const src = read(join(ACTIONS_DIR, a.file));
  const body = src.split(new RegExp(`\\nexport async function ${a.name}\\b`))[1] ?? "";
  const head = body.split(/\nexport /)[0];
  // `return helper(…)` без await — тоже делегирование (`approveSupportRequest` →
  // `decideSupportRequest`, `moveVehicleToLocation` → `moveTo`): промис уходит
  // наружу как есть, гард помощника срабатывает до любой записи.
  const delegate = [...head.matchAll(/(?:await|return)\s+(\w+)\(/g)].map((m) => m[1]).find((n) => guarded.has(n));
  if (delegate) a.guard = `делегирует:${delegate}`;
}

const gaps = {
  // Не вердикт, а список на ручную сверку: разбор по коду не видит гард,
  // спрятанный за нестандартным помощником.
  actionsGuardUnclear: actions.filter((a) => !a.guard && !a.helper).map((a) => `${a.file}:${a.name}`),
  tablesWithoutRls: tables.filter((t) => !t.rls).map((t) => t.name),
  pureWithoutTests: pure.filter((p) => !p.tested).map((p) => p.file),
  // Не вердикт, а вопрос к ручному прогону: запись заводится, а убрать её нечем.
  // Ровно этот случай дал застрявшую историю занятости (107 → 113).
  tablesWithoutUndo: [...inserts].filter((t) => !deletes.has(t)).sort(),
};

mkdirSync("qa", { recursive: true });
const map = { generatedAt: new Date().toISOString(), routes, actions, tables, pure, gaps };
writeFileSync("qa/map.json", JSON.stringify(map, null, 2) + "\n");

if (process.argv.includes("--json")) {
  console.log(JSON.stringify(map, null, 2));
} else {
  console.log(`Карта приложения → qa/map.json`);
  console.log(`  маршрутов: ${routes.length}`);
  console.log(`  серверных действий: ${actions.length}`);
  console.log(`  таблиц: ${tables.length} (без RLS: ${gaps.tablesWithoutRls.length})`);
  console.log(`  модулей чистой логики: ${pure.length} (без тестов: ${gaps.pureWithoutTests.length})`);
  console.log("");
  if (gaps.actionsGuardUnclear.length) {
    console.log(`⚠ действий, где гард не найден разбором — сверить руками: ${gaps.actionsGuardUnclear.length}`);
    for (const a of gaps.actionsGuardUnclear.slice(0, 10)) console.log(`    ${a}`);
  }
  if (gaps.tablesWithoutRls.length) {
    console.log(`⚠ таблиц без RLS: ${gaps.tablesWithoutRls.join(", ")}`);
  }
  console.log(`ℹ таблиц, куда пишем, но откуда не удаляем: ${gaps.tablesWithoutUndo.length}`);
  console.log(`    (проверить обратный путь руками: ${gaps.tablesWithoutUndo.slice(0, 8).join(", ")}${gaps.tablesWithoutUndo.length > 8 ? " …" : ""})`);
}
