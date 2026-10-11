import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NotRevertedPoint } from "@/lib/actions/repairs";
import {
  NOT_REVERTED_FLASH_KEY,
  dismissNotReverted,
  notRevertedServerSnapshot,
  notRevertedSnapshot,
  resetNotRevertedForTest,
  stashNotReverted,
  subscribeNotReverted,
  takeNotReverted,
} from "./not-reverted-flash";

function fakeStore(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
}

const counter: NotRevertedPoint = { itemId: null, kind: "counter", title: "", why: "counter_changed" };
const belt: NotRevertedPoint = { itemId: "i1", kind: "plan_item", title: "Ремень", why: "moved_by_other" };

beforeEach(() => {
  // Память модуля общая на файл: каждый тест начинает как свежая вкладка.
  resetNotRevertedForTest();
});

describe("список «не откатилось» после удаления ремонта", () => {
  it("положили — баннер видит список, пока его не закроют; после «Понятно» пусто везде", () => {
    const store = fakeStore();
    stashNotReverted([counter, belt], store);
    expect(notRevertedSnapshot(store)).toEqual([counter, belt]);
    // Снимок стабилен: React не перерисовывает баннер без причины.
    expect(notRevertedSnapshot(store)).toBe(notRevertedSnapshot(store));
    dismissNotReverted(store);
    expect(notRevertedSnapshot(store)).toEqual([]);
    expect(store.data.has(NOT_REVERTED_FLASH_KEY)).toBe(false);
  });

  it("takeNotReverted: забрали один раз, второе чтение пустое", () => {
    const store = fakeStore();
    stashNotReverted([counter, belt], store);
    expect(takeNotReverted(store)).toEqual([counter, belt]);
    expect(takeNotReverted(store)).toEqual([]);
    expect(store.data.has(NOT_REVERTED_FLASH_KEY)).toBe(false);
  });

  it("пустой список не оставляет следа и стирает прежний", () => {
    const store = fakeStore();
    stashNotReverted([belt], store);
    stashNotReverted([], store);
    expect(store.data.has(NOT_REVERTED_FLASH_KEY)).toBe(false);
    expect(notRevertedSnapshot(store)).toEqual([]);
  });

  it("после перезагрузки вкладки (память пуста) список читается из хранилища — и запись сразу стирается", () => {
    const store = fakeStore({ [NOT_REVERTED_FLASH_KEY]: JSON.stringify([belt]) });
    expect(notRevertedSnapshot(store)).toEqual([belt]);
    // Из хранилища — один раз: вторая перезагрузка баннер уже не вернёт.
    expect(store.data.has(NOT_REVERTED_FLASH_KEY)).toBe(false);
    expect(notRevertedSnapshot(store)).toEqual([belt]);
    resetNotRevertedForTest();
    expect(notRevertedSnapshot(store)).toEqual([]);
  });

  it("хранилище недоступно — список доезжает в памяти", () => {
    stashNotReverted([belt], null);
    expect(notRevertedSnapshot(null)).toEqual([belt]);
  });

  it("хранилище бросает — не падаем, список в памяти", () => {
    const broken = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("quota");
      },
      removeItem: () => {
        throw new Error("denied");
      },
    };
    expect(() => stashNotReverted([belt], broken)).not.toThrow();
    expect(notRevertedSnapshot(broken)).toEqual([belt]);
    expect(() => dismissNotReverted(broken)).not.toThrow();
    expect(notRevertedSnapshot(broken)).toEqual([]);
    resetNotRevertedForTest();
    expect(notRevertedSnapshot(broken)).toEqual([]);
  });

  it("мусор в хранилище — пусто, а не исключение; чужие поля отсекаются", () => {
    expect(notRevertedSnapshot(fakeStore({ [NOT_REVERTED_FLASH_KEY]: "{not json" }))).toEqual([]);
    resetNotRevertedForTest();
    expect(notRevertedSnapshot(fakeStore({ [NOT_REVERTED_FLASH_KEY]: JSON.stringify({ a: 1 }) }))).toEqual([]);
    resetNotRevertedForTest();
    const mixed = JSON.stringify([belt, { itemId: 5 }, "x", null]);
    expect(notRevertedSnapshot(fakeStore({ [NOT_REVERTED_FLASH_KEY]: mixed }))).toEqual([belt]);
  });

  it("подписчик узнаёт о новом списке и о закрытии; на сервере списка нет", () => {
    const store = fakeStore();
    const listener = vi.fn();
    const off = subscribeNotReverted(listener);
    stashNotReverted([belt], store);
    dismissNotReverted(store);
    expect(listener).toHaveBeenCalledTimes(2);
    off();
    stashNotReverted([belt], store);
    expect(listener).toHaveBeenCalledTimes(2);
    expect(notRevertedServerSnapshot()).toEqual([]);
  });
});
