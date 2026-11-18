// Сторож: ссылка на карточку сотрудника без проверки права.
//
// Карточка `/employees/<id>` открывается только админу, «Персонал» и «Автопарк»
// (`canOpenEmployeeCard`): в ней налоговые номера, IBAN, больничные. Всем остальным
// страница молча уводит на домашний экран. 17.11.2026 прогон нашёл, что карта покрытия
// инструктажей, выбор новичка, «Уведомления» и «Права» рисуют такие ссылки людям без
// права — клик «ничего не делал». Правило: файл, который строит адрес
// `/employees/${…}` (ссылка, router.push, leave.back), либо зовёт `canOpenEmployeeCard`,
// либо стоит в списке ниже с причиной.
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/** Файлы, где ссылка безопасна без собственной проверки. Причина — в значении. */
const ALLOW: Record<string, string> = {
  "src/app/(app)/employees/[id]/page.tsx": "сама карточка: гард страницы — canOpenEmployeeCard",
  "src/app/(app)/fleet/[id]/page.tsx": "ссылку гейтит свой флаг canOpenEmployee",
  "src/components/briefings/hire-whole-picker.tsx": "group-view показывает его только при canOpenEmployeeCard",
  "src/components/briefings/hiring-briefing-form.tsx": "форма живёт внутри карточки; без права есть cardOpen",
  "src/components/scheduling/sick-leave-extra-fields.tsx": "получает cardAccess от /scheduling",
  "src/components/scheduling/calendar-sick-leaves.tsx": "получает cardAccess от /scheduling",
  "src/components/personnel/employee-actions-menu.tsx": "меню внутри карточки",
  "src/components/personnel/employee-vehicle-form.tsx": "форма внутри карточки (адрес возврата)",
  "src/components/personnel/employee-dismissal.tsx": "внутри карточки",
  "src/components/personnel/employee-briefings-section.tsx": "внутри карточки",
  "src/components/personnel/personalfragebogen-block.tsx": "внутри карточки",
  "src/components/personnel/sick-leave-add-form.tsx": "внутри карточки",
  "src/components/personnel/attention-names.tsx": "блок списка /employees, за гардом списка (то же правило)",
  "src/components/fleet/dfz-issue-sheet.tsx": "лист выдачи ikfz: открывается из карточки/списка сотрудников (не проверено отдельно)",
  "src/components/import/import-wizard.tsx": "мастер импорта: ссылка на созданную запись, право на импорт — своё (не проверено отдельно)",
};

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

const BUILDS_CARD_URL = /`\/employees\/\$\{/;

describe("ссылки на карточку сотрудника", () => {
  const offenders = [...walk("src/app"), ...walk("src/components")]
    .filter((f) => BUILDS_CARD_URL.test(readFileSync(f, "utf8")))
    .filter((f) => !readFileSync(f, "utf8").includes("canOpenEmployeeCard"))
    .filter((f) => !(f in ALLOW));

  it("каждая ссылка проверяет canOpenEmployeeCard или стоит в списке с причиной", () => {
    expect(
      offenders,
      `Файл строит адрес /employees/\${…}, но не проверяет canOpenEmployeeCard.\n` +
        `Карточка открыта только админу, «Персонал» и «Автопарк»; остальных страница молча уводит на ` +
        `домашний экран — 17.11.2026 так «не работали» ссылки в инструктажах, уведомлениях и правах.\n` +
        `Либо проверь canOpenEmployeeCard(session) и без права выводи имя текстом, либо добавь файл в ALLOW ` +
        `с причиной, почему он уже за гардом.\nФайлы:\n${offenders.join("\n")}`,
    ).toEqual([]);
  });

  it("список исключений не устарел", () => {
    const stale = Object.keys(ALLOW).filter((f) => {
      try { return !BUILDS_CARD_URL.test(readFileSync(f, "utf8")); } catch { return true; }
    });
    expect(stale, `Убери из ALLOW — файл больше не строит такой адрес:\n${stale.join("\n")}`).toEqual([]);
  });
});
