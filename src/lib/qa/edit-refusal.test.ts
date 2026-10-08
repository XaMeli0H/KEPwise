// Сторож: отказ гарда правки в «Все локации» говорит «выбери локацию», а не «нет прав».
//
// /qa 08.10 (U3): вкладка, открытая в одной локации, пока в соседней включили
// общий вид (кука одна на браузер), при сохранении получала «На этот раздел у
// тебя нет прав… выдаёт администратор» — неправду: права есть, правку закрыл
// режим. Гард на `canEditModule`/`hasModuleEditRight` в общем режиме всегда
// ложен, поэтому его отказ обязан идти через `refuseEdit(session)` /
// `editRefusalCode(session)` из `@/lib/auth/session` — они в общем режиме дают
// `allLocPickToEdit`, в обычном — прежний код.
//
// Правило: литеральный отказ ("Forbidden" / "forbidden" / "errNoRightsHere"),
// перед которым (в той же строке или до 4 строк выше) стоит проверка права
// правки, — нарушение. Исключение — когда до отказа безусловно вызван
// `assertCanWrite(session)` или проверен `isAllScope(session)`: они сами
// называют режим первыми.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const REFUSAL =
  /(ActionError\("(Forbidden|forbidden|errNoRightsHere)"\)|error: "(Forbidden|forbidden)"|fail\((\d+, )?"(Forbidden|forbidden|errNoRightsHere)"|Response\.json\(\{ error: "(Forbidden|forbidden)" \})/;
const EDIT_CHECK = /\b(canEditModule|hasModuleEditRight|canEditUsage)\(/;
/** Безусловный вызов в начале строки — не `if (…) assertCanWrite(…)`. */
const MODE_FIRST = /^\s*(assertCanWrite\(|if \(isAllScope\()/;

function walk(dir: string, out: string[]) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) out.push(full);
  }
}

export function editRefusalViolations(src: string): number[] {
  const lines = src.split("\n");
  const bad: number[] = [];
  lines.forEach((line, i) => {
    if (!REFUSAL.test(line)) return;
    // Окно — до 4 строк выше, но не дальше предыдущего `throw`/`return`: проверка
    // перед ним относится к своему отказу, а не к этому. Режим, названный в тех
    // же 4 строках (`assertCanWrite`, `if (isAllScope(…))`), — исключение всегда.
    if (lines.slice(Math.max(0, i - 4), i + 1).some((l) => MODE_FIRST.test(l))) return;
    let from = i;
    while (from > Math.max(0, i - 4) && !/\b(throw|return)\b/.test(lines[from - 1])) from--;
    if (!lines.slice(from, i + 1).some((l) => EDIT_CHECK.test(l))) return;
    bad.push(i + 1);
  });
  return bad;
}

describe("отказ гарда правки называет общий режим", () => {
  it("правило ловит голый отказ и пропускает переведённый", () => {
    expect(editRefusalViolations(`  if (!canEditModule(session, "fleet")) throw new ActionError("Forbidden");`)).toEqual([1]);
    expect(
      editRefusalViolations(
        [`  const ok =`, `    canEditModule(session, "fleet") ||`, `    canEditModule(session, "hr");`, `  if (!ok) throw new ActionError("Forbidden");`].join("\n"),
      ),
    ).toEqual([4]);
    expect(
      editRefusalViolations(
        [`  if (!canEditModule(session, "x")) {`, `    if (hasModuleEditRight(session, "x")) assertCanWrite(session);`, `    throw new ActionError("errNoRightsHere");`].join("\n"),
      ),
    ).toEqual([3]);
    expect(editRefusalViolations(`  if (!canEditModule(session, "fleet")) throw refuseEdit(session);`)).toEqual([]);
    expect(
      editRefusalViolations([`  if (!canEditModule(session, "x")) {`, `    assertCanWrite(session);`, `    throw new ActionError("Forbidden");`].join("\n")),
    ).toEqual([]);
  });

  it("в src нет литерального отказа сразу за проверкой права правки", () => {
    const files: string[] = [];
    walk("src", files);
    const bad: string[] = [];
    for (const f of files) {
      for (const n of editRefusalViolations(readFileSync(f, "utf8"))) bad.push(`${f}:${n}`);
    }
    expect(
      bad,
      "В «Все локации» право правки снял режим, а не администратор: кидай refuseEdit(session) / " +
        "верни editRefusalCode(session, код) из @/lib/auth/session — иначе устаревшая вкладка скажет «нет прав».",
    ).toEqual([]);
  });
});
