#!/usr/bin/env node
// scripts/qa-cloud.mjs — какие миграции ещё не в облаке.
//
// Прод-секретов у агента нет, поэтому сверка идёт в два хода: пользователь
// выполняет запрос в SQL Editor Supabase Cloud, вставляет ответ сюда, скрипт
// сравнивает с файлами в supabase/migrations/ и печатает разницу.
//
// Зачем: миграция 065 два дня считалась применённой, пока учёт расхода ИИ
// молча стоял. «Применена» — это ответ базы, а не память разговора.
//
// Запуск:
//   npm run qa:cloud                 # печатает запрос для SQL Editor
//   pbpaste | npm run qa:cloud       # сверяет вставленный ответ (macOS)
//   npm run qa:cloud < versions.txt  # то же из файла
//
// Ответ SQL Editor принимается в любом виде: по строке на версию, CSV, JSON
// с полем version — из текста вынимаются все 14-значные метки времени.

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const QUERY = `select version, name from supabase_migrations.schema_migrations order by version;`;
const dir = join(process.cwd(), "supabase", "migrations");
const stateFile = join(process.cwd(), "supabase", "CLOUD.md");

const local = readdirSync(dir)
  .filter((f) => f.endsWith(".sql"))
  .map((f) => ({ file: f, version: f.slice(0, 14) }))
  .sort((a, b) => a.version.localeCompare(b.version));

if (process.stdin.isTTY) {
  console.log("Выполни в SQL Editor облака и вставь ответ: pbpaste | npm run qa:cloud\n");
  console.log(QUERY);
  process.exit(0);
}

const input = readFileSync(0, "utf8");
const cloud = new Set(input.match(/\b\d{14}\b/g) ?? []);
if (!cloud.size) {
  console.error("В вводе нет ни одной версии вида 20260911100000. Это точно ответ на запрос?");
  process.exit(2);
}

const missing = local.filter((m) => !cloud.has(m.version));
const unknown = [...cloud].filter((v) => !local.some((m) => m.version === v)).sort();

console.log(`Локально: ${local.length} миграций. В облаке: ${cloud.size}.`);
if (unknown.length) {
  console.log(`\nВ облаке есть, в репозитории нет (${unknown.length}) — проверить, не переименована ли:`);
  for (const v of unknown) console.log(`  ${v}`);
}
if (missing.length) {
  console.log(`\nНЕ В ОБЛАКЕ (${missing.length}) — отдать пользователю текстом до пуша зависимого кода:`);
  for (const m of missing) console.log(`  ${m.file}`);
} else {
  const last = local[local.length - 1];
  const today = new Date().toISOString().slice(0, 10);
  writeFileSync(
    stateFile,
    `# Состояние облачной базы\n\n` +
      `Обновляется только скриптом \`npm run qa:cloud\` по ответу базы, не руками.\n\n` +
      `- **Применено по:** \`${last.file}\`\n` +
      `- **Сверено:** ${today}\n` +
      `- **Как сверить:** выполнить в SQL Editor\n\n\`\`\`sql\n${QUERY}\n\`\`\`\n\n` +
      `и \`pbpaste | npm run qa:cloud\`.\n`,
  );
  console.log(`\nВсе миграции в облаке. Записано в supabase/CLOUD.md.`);
}
process.exit(missing.length ? 1 : 0);
