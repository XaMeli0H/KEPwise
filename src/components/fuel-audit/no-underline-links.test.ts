// Сторож вида (07.10): в разделе «Топливо» действие — таблетка (`actionChipClasses`) или
// кнопка (`buttonClasses`), а не синий подчёркнутый текст — владелец назвал его «колхозным».
// Ловит возврат старого класса при правке экрана; подчёркивание при наведении на строку
// списка (`hover:underline`) — не ссылка-действие, его не трогаем.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Каталог могут убрать или перенести — тогда он выпадает из обхода, а не роняет сторож
// ошибкой чтения; что обход не опустел совсем, проверяет первый тест.
const ROOTS = ["src/app/(app)/fuel", "src/components/fuel-audit"].filter((dir) => existsSync(dir));

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return files(p);
    return /\.tsx$/.test(name) && !/\.test\./.test(name) ? [p] : [];
  });
}

describe("топливо: ссылки-действия без синего подчёркивания", () => {
  it("сторож не пустой: экраны топлива для обхода есть", () => {
    expect(ROOTS.flatMap(files).length).toBeGreaterThan(0);
  });

  it("нет класса `text-accent underline`", () => {
    const offenders = ROOTS.flatMap(files).filter((f) => /text-accent[^"`]*\bunderline\b|\bunderline\b[^"`]*text-accent/.test(readFileSync(f, "utf8")));
    expect(offenders, "замени на actionChipClasses() или buttonClasses()").toEqual([]);
  });
});
