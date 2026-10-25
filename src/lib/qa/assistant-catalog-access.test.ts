// Сторож ассистента: каталог витрин и run_query идут по праву АКТИВНОЙ локации.
//
// Мастерская общая на фирму, и набор инструментов ремонтов ассистент получает по праву в любой
// локации фирмы (`toolAccess`). Но витрины `ai.repairs` / `ai.stock` / `ai.equipment` база
// открывает через `ai.require_org('maintenance')` — по праву в организации запроса. Если в
// каталог попадёт расширенный набор прав, мастеру из другого депо ассистент пообещает данные
// мастерской, а запрос кончится `module_forbidden` (находка проверки 12.10). Пока вход витрин
// не переведён на право фирмы миграцией, эти два набора прав нельзя склеивать.

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const src = readFileSync("src/app/api/assistant/route.ts", "utf8");

describe("ассистент: инструменты по праву фирмы, витрины — по активной локации", () => {
  it("инструменты получают расширенные права", () => {
    expect(src).toMatch(/toolsFor(?:User|Mode)\((?:mode, )?toolAccess,/);
  });

  it("каталог витрин и run_query — права активной локации", () => {
    expect(src).toMatch(/datasetsFor\(access,/);
    expect(src).toMatch(/closedModulesFor\(access,/);
    expect(src).not.toMatch(/(?:datasetsFor|closedModulesFor)\(toolAccess/);
    expect(src).toMatch(/const access = session\.membership\?\.module_access \?\? \{\};/);
    expect(src).toMatch(/executeReadTool\([^)]*\{\s*access,/);
  });
});
