// Сторож: выход из формы или шторки не портит историю, по которой идёт стрелка «назад».
//
// Стрелка «назад» оболочки идёт по истории вкладки (`useGoBack`), и ломали её не
// сама стрелка, а выходы из форм (17.10, владелец: «по мастерской стрелку назад так
// и не поправили» — правка 16.10 трогала фильтры, а не выходы):
//   • «Сохранить» с `router.push(карточка)` или `redirect()` в server action (это тоже
//     push) оставлял под карточкой заполненную форму — «назад» открывал её снова;
//   • «Отмена» и закрытие шторки, открытой переходом, через `router.replace(экран)`
//     клали экран в историю второй раз — первое «назад» стояло на месте.
// Как правильно — `useLeave()` из src/components/layout/use-leave.ts (`back` — закрыть,
// `to` — сохранение открыло новый экран, `backTo` — вернуться с отметкой в адресе),
// для серверной формы — `LeaveForm`, для кнопки на серверной странице — `LeaveButton`.
// Правило и причина — src/lib/layout/leave.ts.

import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const WHY =
  "выход из формы или шторки должен уходить из истории, а не добавлять в неё: закрыть — `useLeave().back(…)`, " +
  "сохранение открыло новый экран — `useLeave().to(…)`, серверная форма — `LeaveForm` (src/lib/layout/leave.ts). " +
  "push после сохранения оставляет форму под экраном («назад» открывает её снова), replace на экран под шторкой " +
  "кладёт его в историю второй раз («назад» стоит на месте).";

function files(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...files(path));
    else if (/\.(tsx?|jsx?)$/.test(name) && !name.includes(".test.")) out.push(path);
  }
  return out;
}

const SOURCES = [...files("src/app"), ...files("src/components")];
const read = (f: string) => readFileSync(f, "utf8");

function hits(re: RegExp): string[] {
  const out: string[] = [];
  for (const path of SOURCES) {
    const src = read(path);
    for (const m of src.matchAll(re)) out.push(`${path}:${src.slice(0, m.index).split("\n").length}`);
  }
  return out.sort();
}

// push — только переход ВПЕРЁД на другой экран, куда «назад» и должно вернуть.
const PUSH_ALLOWED: Record<string, string> = {
  // Мастерская: фильтр кладётся в историю, «Назад» его снимает (владелец 16.10).
  "src/components/workshop/repairs-filters.tsx": "фильтр мастерской",
  "src/components/workshop/model-filter.tsx": "фильтр склада",
  // Хаб повреждений машины → карточка ДТП: «назад» возвращает в хаб.
  "src/components/fleet/damage-hub.tsx": "переход в карточку ДТП",
  // Выбор машины в карточке сотрудника открывает мастер замены: «назад» — в карточку.
  "src/components/personnel/employee-vehicle-form.tsx": "вход в мастер замены",
  // Из пачки распознавания — в созданный документ: «назад» возвращает к пачке за следующим.
  "src/components/marktzugang/document-form.tsx": "документ из пачки",
  // Вход по коду 2FA: уводит из экрана входа, история приложения начинается здесь.
  "src/components/auth/two-factor.tsx": "вход",
};

// Шторки инвентаря открываются ссылкой с replace (`?a=…`) — и закрываются так же: пара согласована.
const REPLACE_BASE_ALLOWED: Record<string, string> = {
  "src/components/inventory/restore-dialog.tsx": "открыта replace",
  "src/components/inventory/missing-dialog.tsx": "открыта replace",
  "src/components/inventory/dispose-dialog.tsx": "открыта replace",
  "src/components/inventory/book-dialog.tsx": "открыта replace",
  "src/components/inventory/move-dialog.tsx": "открыта replace",
  // Правка цены открывается ссылкой с replace (?edit=…) и закрывается так же.
  "src/components/fuel-audit/price-form.tsx": "открыта replace",
};

describe("выход из формы не портит историю «назад» (17.10)", () => {
  it("router.push — только переход вперёд, не выход из формы после сохранения", () => {
    const bad = hits(/\brouter\.push\(/g).filter((h) => !PUSH_ALLOWED[h.split(":")[0]]);
    expect(bad, WHY).toEqual([]);
  });

  it("шторка, открытая переходом, не закрывается заменой адреса на экран под ней", () => {
    const bad = hits(/\brouter\.replace\((basePath|base)\b/g).filter((h) => !REPLACE_BASE_ALLOWED[h.split(":")[0]]);
    expect(bad, WHY).toEqual([]);
  });

  it("server action страницы не уводит redirect'ом-push после записи", () => {
    // `"use server"` внутри страницы или компонента: redirect в нём — push. Разрешены вход
    // (/login) и замена адреса с причиной отказа (`RedirectType.replace`).
    const bad: string[] = [];
    for (const path of SOURCES) {
      const src = read(path);
      if (!src.includes('"use server"')) continue;
      for (const m of src.matchAll(/\bredirect\(([^;\n]*)\);/g)) {
        const args = m[1];
        if (/^["`]\/login/.test(args) || /homePath\(/.test(args) || args.includes("RedirectType.replace")) continue;
        bad.push(`${path}:${src.slice(0, m.index).split("\n").length}`);
      }
    }
    expect(bad.sort(), WHY).toEqual([]);
  });

  it("действия, которые раньше уводили redirect'ом, его больше не делают", () => {
    const actions = read("src/lib/actions/employees.ts");
    const save = actions.slice(actions.indexOf("export async function saveEmployeeCard"));
    expect(save.slice(0, save.indexOf("\n}\n")).includes("redirect("), `saveEmployeeCard: ${WHY}`).toBe(false);
  });

  it("исключения ещё существуют (иначе список протух)", () => {
    for (const path of [...Object.keys(PUSH_ALLOWED), ...Object.keys(REPLACE_BASE_ALLOWED)]) {
      expect(() => statSync(path), path).not.toThrow();
    }
  });
});

describe("Мастерская: «Назад» снимает фильтр и вкладку (владелец 16.10)", () => {
  // Фильтры мастерской кладутся в историю. Ссылка с replace рядом с ними («Сбросить
  // фильтр», «Показать все», «Архив») ставила в историю второй такой же экран: первое
  // «Назад» стояло на месте, а из архива склада уводило сразу в меню мастерской.
  it("в мастерской нет ссылок с replace", () => {
    const bad = SOURCES.filter((f) => f.includes("/workshop/") || f.includes("components/workshop"))
      .flatMap((path) => {
        const src = read(path);
        return [...src.matchAll(/<Link\b(?:[^>]|=>)*\sreplace[\s>=]/g)].map(
          (m) => `${path}:${src.slice(0, m.index).split("\n").length}`,
        );
      });
    expect(bad, WHY).toEqual([]);
  });
});
