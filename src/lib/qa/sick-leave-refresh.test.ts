// Сторож: карточка сотрудника обновляется после КАЖДОГО действия с больничным.
//
// 27.09: после «Приложить» и «Закрыть» карточка оставалась прежней до ручной
// перезагрузки. Причина — в прод-сборке Next 16.2 перерисовка большой страницы
// после действия иногда повисает (React приостанавливается на куске потока и не
// получает сигнал «кусок пришёл»); отпускает её любое следующее обновление
// состояния. Подробно — src/components/ui/use-settled-refresh.ts.
//
// Три правила, которые это держат:
//   1. каждое серверное действие с больничным сбрасывает кэш карточки
//      (`revalidatePath(`/employees/${…}`)`) и ленты (`/reminders`);
//   2. каждый клиентский компонент, вызывающий такое действие, после успеха
//      обновляет экран через useSettledRefresh — не голым router.refresh();
//   3. в разделе больничных нет встроенных серверных форм («use server» внутри
//      компонента): такая форма обновляла экран только ответом действия, без
//      подталкивания, — именно так и висело «Закрыть».
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const SICK_ACTIONS = [
  "addSickLeave",
  "attachSickNote",
  "detachSickNote",
  "setSickLeaveNoCertificate",
  "setSickLeaveDates",
  "deleteSickLeave",
  "endSickLeave",
] as const;

const CLIENT_FILES = [
  "src/components/personnel/sick-leave-add-form.tsx",
  "src/components/personnel/sick-leave-cert-controls.tsx",
  "src/components/personnel/sick-leave-row-actions.tsx",
];

const actionsSrc = readFileSync("src/lib/actions/personnel.ts", "utf8");

function bodyOf(name: string): string {
  const start = actionsSrc.indexOf(`export async function ${name}(`);
  if (start < 0) return "";
  const next = actionsSrc.indexOf("\nexport ", start + 1);
  return actionsSrc.slice(start, next < 0 ? undefined : next);
}

describe("больничные: карточка обновляется после действия", () => {
  it.each(SICK_ACTIONS)("%s сбрасывает карточку сотрудника и ленту", (name) => {
    const body = bodyOf(name);
    expect(body, `нет действия ${name} в personnel.ts`).not.toBe("");
    expect(body, `${name}: нет revalidatePath карточки /employees/<id>`).toMatch(/revalidatePath\(`\/employees\/\$\{/);
    expect(body, `${name}: нет revalidatePath("/reminders") — лента «нет скана» отстанет`).toContain(
      'revalidatePath("/reminders")',
    );
  });

  it("каждое действие больничного вызывается хотя бы одним компонентом раздела", () => {
    const all = CLIENT_FILES.map((f) => readFileSync(f, "utf8")).join("\n");
    for (const name of SICK_ACTIONS) expect(all, `${name} не вызывается из раздела больничных`).toContain(`${name}(`);
  });

  it.each(CLIENT_FILES)("%s обновляет экран через useSettledRefresh", (file) => {
    const src = readFileSync(file, "utf8");
    expect(src, `${file}: нужен useSettledRefresh — голый router.refresh() повисает`).toContain("useSettledRefresh()");
    expect(src, `${file}: router.refresh() мимо useSettledRefresh`).not.toMatch(/router\.refresh\(\)/);
  });

  it("в разделе больничных нет встроенных серверных форм", () => {
    const src = readFileSync("src/components/personnel/sick-leave-section.tsx", "utf8");
    expect(src).not.toContain('"use server"');
  });
});
