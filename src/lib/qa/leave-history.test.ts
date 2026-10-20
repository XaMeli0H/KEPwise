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

type Allowed = readonly [file: string, call: string, why: string];

/** Попадание `file:line` разрешено, если в этой строке есть `call` из списка для файла. */
function allowedHit(hit: string, list: readonly Allowed[]): boolean {
  const i = hit.lastIndexOf(":");
  const file = hit.slice(0, i);
  const line = read(file).split("\n")[Number(hit.slice(i + 1)) - 1] ?? "";
  if (/^\s*(\/\/|\*)/.test(line)) return true; // упоминание в комментарии
  return list.some(([f, call]) => f === file && line.includes(call));
}

// push — только переход ВПЕРЁД на другой экран, куда «назад» и должно вернуть. Исключение —
// конкретный вызов, а не файл: новый push в том же файле сторож снова заметит.
const PUSH_ALLOWED: readonly Allowed[] = [
  ["src/components/workshop/repairs-filters.tsx", "router.push(qs ?", "фильтр мастерской: «Назад» его снимает (16.10)"],
  ["src/components/workshop/model-filter.tsx", "router.push(q ?", "фильтр склада: «Назад» его снимает (16.10)"],
  ["src/components/fleet/damage-hub.tsx", "router.push(`/incidents/accidents/${accidentId}?step=damage`)", "хаб повреждений → ДТП"],
  ["src/components/fleet/damage-hub.tsx", "router.push(`/incidents/accidents/${repairAccidentId}?step=damage`)", "хаб повреждений → ДТП"],
  ["src/components/personnel/employee-vehicle-form.tsx", "router.push(`/fleet/replace?", "вход в мастер замены"],
  ["src/components/marktzugang/document-form.tsx", "router.push(`/marktzugang/documents/${res.id}`)", "из пачки в документ: «назад» — к пачке"],
  ["src/components/auth/two-factor.tsx", "router.push(redirectTo)", "вход: история приложения начинается здесь"],
  ["src/components/platform/chat-reports-section.tsx", 'router.push("/chat")', "кабинет → чат фирмы по жалобе: «назад» — к жалобам"],
];

// Шторки инвентаря и правка цены открываются ссылкой с replace — и закрываются так же.
const REPLACE_BASE_ALLOWED: readonly Allowed[] = [
  ["src/components/inventory/restore-dialog.tsx", "router.replace(basePath", "открыта replace"],
  ["src/components/inventory/missing-dialog.tsx", "router.replace(basePath", "открыта replace"],
  ["src/components/inventory/dispose-dialog.tsx", "router.replace(basePath", "открыта replace"],
  ["src/components/inventory/book-dialog.tsx", "router.replace(basePath", "открыта replace"],
  ["src/components/inventory/move-dialog.tsx", "router.replace(basePath", "открыта replace"],
  ["src/components/fuel-audit/price-form.tsx", "router.replace(basePath", "открыта replace"],
];

// replace на готовый адрес — не закрытие формы (закрытие — `useLeave`), а ДРУГОЙ экран вместо
// текущего: созданная запись, следующий шаг, фильтр. Каждый такой вызов назван.
const REPLACE_LITERAL_ALLOWED: readonly Allowed[] = [
  ["src/components/workshop/purchase-form.tsx", "router.replace(`/workshop/purchases?year=${y}&add=1`)", "форма открыта для следующей строки счёта"],
  ["src/components/complaints/driver-stat-filter.tsx", "router.replace(`/complaints?", "фильтр"],
  ["src/components/cards/card-move-form.tsx", "router.replace(`/cards/registry?${q}`)", "карты в этой локации больше нет"],
  ["src/components/platform/auto-submit-form.tsx", "router.replace(`${pathname}?", "фильтр"],
  ["src/components/briefings/hiring-briefing-form.tsx", "router.replace(`/compliance-management/briefings/${first.briefingId}/round`)", "форма → обход ведомости"],
  ["src/components/briefings/briefing-form.tsx", "router.replace(`/compliance-management/briefings/${created.id}`)", "созданная запись вместо формы"],
  ["src/components/team/person-switcher.tsx", "router.replace(`/settings/team/rights?", "фильтр"],
  ["src/components/inventory/count-start-form.tsx", "router.replace(`/inventory/counts/${id}/count`)", "созданный пересчёт вместо формы"],
  ["src/components/inventory/item-form.tsx", "router.replace(`/inventory/${created.id}?created=1", "созданная вещь вместо формы"],
  ["src/components/marktzugang/company-switch.tsx", 'router.replace("/marktzugang")', "смена фирмы"],
  ["src/components/incidents/fine-form.tsx", "router.replace(`/incidents/fines/${id}?scanNotSaved=1`)", "созданный штраф вместо формы"],
  ["src/components/incidents/fine-form.tsx", "router.replace(`/incidents/fines/${id}`)", "созданный штраф вместо формы"],
  ["src/components/incidents/accident-new-form.tsx", "router.replace(`/incidents/accidents/${id}?step=photos`)", "созданное ДТП вместо формы"],
];

// "use server" в src/lib/actions: redirect здесь — вход, выход, смена фирмы или локации, ссылка
// на запись из другой фирмы. Это не выход из формы на экран под ней.
const ACTION_REDIRECT_ALLOWED: Record<string, string> = {
  "src/lib/actions/auth.ts": "вход и восстановление пароля",
  "src/lib/actions/demo-auth.ts": "демо-вход",
  "src/lib/actions/depots.ts": "смена локации или фирмы",
  "src/lib/actions/linked-records.ts": "ссылка на запись из другой фирмы",
  "src/lib/actions/platform.ts": "выход в кабинет платформы",
};
const ACTIONS = files("src/lib/actions");

describe("выход из формы не портит историю «назад» (17.10)", () => {
  it("router.push — только переход вперёд, не выход из формы после сохранения", () => {
    const bad = hits(/\brouter\.push\(/g).filter((h) => !allowedHit(h, PUSH_ALLOWED));
    expect(bad, WHY).toEqual([]);
  });

  it("шторка, открытая переходом, не закрывается заменой адреса на экран под ней", () => {
    const bad = hits(/\brouter\.replace\((basePath|base)\b/g).filter((h) => !allowedHit(h, REPLACE_BASE_ALLOWED));
    expect(bad, WHY).toEqual([]);
  });

  it("форма не закрывается заменой на готовый адрес списка или карточки", () => {
    const bad = hits(/\brouter\.replace\(["`]/g).filter((h) => !allowedHit(h, REPLACE_LITERAL_ALLOWED));
    expect(bad, WHY).toEqual([]);
  });

  it("server action не уводит redirect'ом-push после записи — ни на странице, ни в src/lib/actions", () => {
    // `"use server"`: redirect в нём — push. Разрешены вход (/login), домашний экран роли и
    // замена адреса с причиной отказа (`RedirectType.replace`).
    const bad: string[] = [];
    for (const path of [...SOURCES, ...ACTIONS]) {
      if (ACTION_REDIRECT_ALLOWED[path]) continue;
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
    for (const [file, call] of [...PUSH_ALLOWED, ...REPLACE_BASE_ALLOWED, ...REPLACE_LITERAL_ALLOWED]) {
      expect(read(file).includes(call), `${file}: нет «${call}» — убери исключение`).toBe(true);
    }
    for (const path of Object.keys(ACTION_REDIRECT_ALLOWED)) expect(() => statSync(path), path).not.toThrow();
  });
});

describe("без Navigation API (WebKit до iOS 26.2) «назад» решает по книге истории (18.10)", () => {
  // Записи истории под текущей `useLeave` берёт из Navigation API, а где его нет — из книги
  // истории (`HistoryLedger`, src/lib/layout/history-ledger.ts). Без книги на старой iOS
  // `returnTo` не видел карточку под мастером и клал дубль («назад» стояло на месте), а
  // удалённую карточку оставлял в истории.
  const LEDGER_WHY =
    "записи истории без Navigation API знает только книга истории: `HistoryLedger` стоит в корневом layout, " +
    "а `useLeave` читает её через `readLedger` (src/lib/layout/history-ledger.ts)";

  it("книга истории стоит в корневом layout — на всех страницах, включая /login", () => {
    expect(read("src/app/layout.tsx").includes("<HistoryLedger />"), LEDGER_WHY).toBe(true);
  });

  it("useLeave читает книгу, когда Navigation API нет", () => {
    expect(read("src/components/layout/use-leave.ts").includes("readLedger()"), LEDGER_WHY).toBe(true);
  });

  it("историю вкладки (window.navigation) читает только useLeave — иначе запасной путь не сработает", () => {
    const bad = hits(/\bwindow\.navigation\b|\bnavigation\.(entries|currentEntry|canGoBack)\b/g).filter(
      (h) => !h.startsWith("src/components/layout/use-leave.ts:") && !allowedHit(h, []),
    );
    expect(bad, LEDGER_WHY).toEqual([]);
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
