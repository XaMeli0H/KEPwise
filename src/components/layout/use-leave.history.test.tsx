// useLeave на модели истории вкладки: что останется в истории после выхода из формы.
// Каждый сценарий — случай из ревью 17.10, где первое «назад» стояло на месте или вело
// на удалённую карточку. Запись `to`/`backTo` в старом виде даёт дубль — это и проверяем.
//
// Сценарии гоняются дважды: с Navigation API (Chrome, Safari с iOS 26.2) и без него — по
// книге истории (`HistoryLedger`, WebKit до iOS 26.2). Результат обязан совпадать (18.10:
// «на старой iOS часть правок „назад“ работает по-старому»).
import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installHistoryLedger, uninstallHistoryLedger } from "./history-ledger";

type Mode = "Navigation API" | "книга истории (без Navigation API)";
let mode: Mode = "Navigation API";

/** История вкладки: записи и текущая. back/go — как браузер, с popstate. */
const tab = { stack: [] as string[], states: [] as unknown[], i: 0 };
function go(n: number) {
  tab.i = Math.max(0, Math.min(tab.stack.length - 1, tab.i + n));
  // Книга читает ключ записи из state события — как в браузере.
  window.dispatchEvent(new PopStateEvent("popstate", { state: tab.states[tab.i] ?? null }));
}
const router = {
  back: vi.fn(() => go(-1)),
  replace: vi.fn((href: string) => {
    tab.stack[tab.i] = href;
    if (mode !== "Navigation API") {
      window.history.replaceState({ __NA: true }, "", href);
      tab.states[tab.i] = window.history.state;
    }
  }),
  push: vi.fn((href: string) => {
    tab.stack = [...tab.stack.slice(0, tab.i + 1), href];
    tab.i++;
    if (mode !== "Navigation API") {
      window.history.pushState({ __NA: true }, "", href);
      tab.states[tab.i] = window.history.state;
    }
  }),
  refresh: vi.fn(),
};
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const { useLeave } = await import("./use-leave");

/** Видимая история: от первой записи до текущей (вперёд «назад» не ведёт). */
const behind = () => tab.stack.slice(0, tab.i + 1);

function open(...urls: string[]) {
  tab.stack = urls;
  tab.i = urls.length - 1;
  tab.states = [];
  if (mode === "Navigation API") return;
  // Книга: первая запись — как после гидратации, остальные — переходы приложения.
  uninstallHistoryLedger();
  window.sessionStorage.clear();
  window.history.replaceState({ __NA: true }, "", urls[0]);
  installHistoryLedger();
  tab.states[0] = window.history.state;
  for (let i = 1; i < urls.length; i++) {
    window.history.pushState({ __NA: true }, "", urls[i]);
    tab.states[i] = window.history.state;
  }
}

describe.each<Mode>(["Navigation API", "книга истории (без Navigation API)"])("%s", (m) => {
  beforeEach(() => {
    mode = m;
    router.back.mockClear();
    router.replace.mockClear();
    const origin = window.location.origin;
    if (m === "Navigation API") {
      Object.defineProperty(window, "navigation", {
        configurable: true,
        value: {
          get canGoBack() {
            return tab.i > 0;
          },
          get currentEntry() {
            return { index: tab.i };
          },
          entries: () => tab.stack.map((u) => ({ url: origin + u })),
        },
      });
    } else {
      Object.defineProperty(window, "navigation", { configurable: true, value: undefined });
    }
    vi.spyOn(window.history, "go").mockImplementation((n?: number) => go(n ?? 0));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    uninstallHistoryLedger();
    Object.defineProperty(window, "navigation", { configurable: true, value: undefined });
  });

  describe("мастер выдачи машины, статус удержан открытым ремонтом (?held=1)", () => {
    it("из карточки машины: в истории одна карточка с отметкой, не «карточка, карточка?held=1»", () => {
      open("/fleet", "/fleet/v1", "/fleet/handover?vehicle=v1");
      const { result } = renderHook(() => useLeave());
      result.current.returnTo("/fleet/v1?held=1", { maxSteps: 1 });
      expect(behind()).toEqual(["/fleet", "/fleet/v1?held=1"]);
    });

    it("так было: to оставлял под карточкой ту же карточку — первое «назад» стояло на месте", () => {
      open("/fleet", "/fleet/v1", "/fleet/handover?vehicle=v1");
      const { result } = renderHook(() => useLeave());
      result.current.to("/fleet/v1?held=1");
      expect(behind()).toEqual(["/fleet", "/fleet/v1", "/fleet/v1?held=1"]);
    });

    it("из карточки сотрудника: она остаётся, карточка машины встаёт вместо мастера", () => {
      open("/employees", "/employees/e1", "/fleet/handover?vehicle=v1&back=%2Femployees%2Fe1");
      const { result } = renderHook(() => useLeave());
      result.current.returnTo("/fleet/v1?held=1", { maxSteps: 1 });
      expect(behind()).toEqual(["/employees", "/employees/e1", "/fleet/v1?held=1"]);
    });
  });

  describe("мастер с удержанным статусом: промежуточная карточка не теряется (maxSteps 1)", () => {
    it("машина → сотрудник → мастер: карточка сотрудника остаётся, go(-2) её не съедает", () => {
      open("/fleet/v1", "/employees/e1", "/fleet/handover?vehicle=v1&back=%2Femployees%2Fe1");
      const { result } = renderHook(() => useLeave());
      result.current.returnTo("/fleet/v1?held=1", { maxSteps: 1 });
      expect(behind()).toEqual(["/fleet/v1", "/employees/e1", "/fleet/v1?held=1"]);
    });
  });

  describe("удалённый ремонт с невыполненными откатами (баннер в списке)", () => {
    it("из списка с фильтром: шаг назад к нему, без второго списка", () => {
      open("/workshop", "/workshop/repairs?stage=new", "/workshop/repairs/r1");
      const { result } = renderHook(() => useLeave());
      result.current.returnTo("/workshop/repairs", { unknown: "backTo" });
      expect(behind()).toEqual(["/workshop", "/workshop/repairs?stage=new"]);
    });

    it("так было: to давал «список, список»", () => {
      open("/workshop", "/workshop/repairs", "/workshop/repairs/r1");
      const { result } = renderHook(() => useLeave());
      result.current.to("/workshop/repairs");
      expect(behind()).toEqual(["/workshop", "/workshop/repairs", "/workshop/repairs"]);
    });

    it("открыли из машины (списка рядом нет): список вместо удалённой карточки", () => {
      open("/fleet", "/fleet/v1", "/workshop/repairs/r1");
      const { result } = renderHook(() => useLeave());
      result.current.returnTo("/workshop/repairs", { unknown: "backTo" });
      expect(behind()).toEqual(["/fleet", "/fleet/v1", "/workshop/repairs"]);
    });
  });

  describe("удаление рекламации с экрана правки", () => {
    it("через удалённую карточку — сразу к списку с его фильтрами, без второго списка", () => {
      open("/tools", "/complaints?tab=stats", "/complaints/c1", "/complaints/c1/edit");
      const { result } = renderHook(() => useLeave());
      result.current.returnTo("/complaints", { unknown: "backTo" });
      expect(behind()).toEqual(["/tools", "/complaints?tab=stats"]);
    });

    it("так было: backTo оставлял «список, список» (удалённую карточку заменял списком)", () => {
      open("/tools", "/complaints", "/complaints/c1", "/complaints/c1/edit");
      const { result } = renderHook(() => useLeave());
      result.current.backTo("/complaints");
      expect(behind()).toEqual(["/tools", "/complaints", "/complaints"]);
    });
  });

  describe("правка документа Marktzugang (?edit=1)", () => {
    it("«Исправить ↓» открыл правку заменой: карточка остаётся одна", () => {
      open("/marktzugang/documents", "/marktzugang/documents/d1?edit=1");
      const { result } = renderHook(() => useLeave());
      result.current.returnTo("/marktzugang/documents/d1", { maxSteps: 1 });
      expect(behind()).toEqual(["/marktzugang/documents", "/marktzugang/documents/d1"]);
    });

    it("правку открыли переходом: шаг назад к карточке, а не вторая карточка", () => {
      open("/marktzugang/documents", "/marktzugang/documents/d1", "/marktzugang/documents/d1?edit=1");
      const { result } = renderHook(() => useLeave());
      result.current.returnTo("/marktzugang/documents/d1", { maxSteps: 1 });
      expect(behind()).toEqual(["/marktzugang/documents", "/marktzugang/documents/d1"]);
    });

    it("так было: to после перехода давал «список, карточка, карточка»", () => {
      open("/marktzugang/documents", "/marktzugang/documents/d1", "/marktzugang/documents/d1?edit=1");
      const { result } = renderHook(() => useLeave());
      result.current.to("/marktzugang/documents/d1");
      expect(behind()).toEqual(["/marktzugang/documents", "/marktzugang/documents/d1", "/marktzugang/documents/d1"]);
    });
  });

  describe("back и запасной путь", () => {
    it("форма над списком: «назад» после закрытия ведёт туда, откуда пришли к списку", () => {
      open("/workshop", "/workshop/repairs?stage=new", "/workshop/repairs?stage=new&new=1");
      const { result } = renderHook(() => useLeave());
      result.current.back("/workshop/repairs");
      expect(behind()).toEqual(["/workshop", "/workshop/repairs?stage=new"]);
    });

    it("новая запись: форма уходит, карточка встаёт на её место", () => {
      open("/workshop", "/workshop/repairs", "/workshop/repairs?new=1");
      const { result } = renderHook(() => useLeave());
      result.current.to("/workshop/repairs/r1");
      expect(behind()).toEqual(["/workshop", "/workshop/repairs", "/workshop/repairs/r1"]);
    });

    it("под формой /login (вход по ссылке из письма): не туда, а заменой", () => {
      open("/login?next=x", "/workshop/repairs?new=1");
      const { result } = renderHook(() => useLeave());
      result.current.back("/workshop/repairs");
      expect(behind()).toEqual(["/login?next=x", "/workshop/repairs"]);
    });

    it("первая известная запись (ссылка из письма в новой вкладке): назад некуда — заменой", () => {
      open("/workshop/repairs?new=1");
      const { result } = renderHook(() => useLeave());
      result.current.back("/workshop/repairs");
      expect(behind()).toEqual(["/workshop/repairs"]);
      expect(router.back).not.toHaveBeenCalled();
    });
  });
});
