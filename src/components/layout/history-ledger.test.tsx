// Обёртки истории в браузере (jsdom): ключ в history.state, книга в sessionStorage.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  installHistoryLedger,
  LEDGER_STATE_KEY,
  LEDGER_STORAGE_KEY,
  readLedger,
  uninstallHistoryLedger,
} from "./history-ledger";

const origin = window.location.origin;
const key = () => (window.history.state as Record<string, unknown> | null)?.[LEDGER_STATE_KEY] as string | undefined;

beforeEach(() => {
  window.sessionStorage.clear();
  // Как Next после гидратации: state уже с его ключом, адрес — экран входа.
  window.history.replaceState({ __NA: true }, "", "/login");
});

afterEach(() => uninstallHistoryLedger());

describe("книга истории в браузере", () => {
  it("до установки — null: решать по-старому", () => {
    expect(readLedger()).toBeNull();
  });

  it("при установке текущая запись получает ключ, ключи Next остаются", () => {
    installHistoryLedger();
    expect(key()).toBeTypeOf("string");
    expect((window.history.state as { __NA?: boolean }).__NA).toBe(true);
    expect(readLedger()).toEqual({ entries: [`${origin}/login`], index: 0 });
  });

  it("pushState — новая запись с новым ключом; чужой state в записи сохраняется", () => {
    installHistoryLedger();
    const k0 = key();
    window.history.pushState({ kwBulk: true }, "", "/employees");
    expect(key()).not.toBe(k0);
    expect((window.history.state as { kwBulk?: boolean }).kwBulk).toBe(true);
    expect(readLedger()).toEqual({ entries: [`${origin}/login`, `${origin}/employees`], index: 1 });
  });

  it("replaceState — ключ прежний, адрес новый (фильтр, отметка ?held=1)", () => {
    installHistoryLedger();
    window.history.pushState(null, "", "/fleet/v1");
    const k1 = key();
    window.history.replaceState(null, "", "/fleet/v1?held=1");
    expect(key()).toBe(k1);
    expect(readLedger()).toEqual({ entries: [`${origin}/login`, `${origin}/fleet/v1?held=1`], index: 1 });
  });

  it("popstate на запись с известным ключом — книга встаёт на неё", () => {
    installHistoryLedger();
    const s0 = window.history.state;
    window.history.pushState(null, "", "/tools");
    window.history.pushState(null, "", "/complaints");
    window.dispatchEvent(new PopStateEvent("popstate", { state: s0 }));
    expect(readLedger()).toEqual({ entries: [`${origin}/login`], index: 0 });
  });

  it("popstate без ключа на тот же адрес (переход по якорю) — новая запись поверх текущей", () => {
    // jsdom адрес при popstate не меняет, поэтому здесь проверяется ветка «якорь»;
    // ветка «запись старше книги» — в тестах чистой функции (history-ledger.test.ts).
    installHistoryLedger();
    window.history.pushState(null, "", "/tools");
    window.dispatchEvent(new PopStateEvent("popstate", { state: null }));
    expect(readLedger()).toEqual({ entries: [`${origin}/login`, `${origin}/tools`, `${origin}/tools`], index: 2 });
  });

  it("книга лежит в sessionStorage и переживает перезагрузку: ключ в state находит свою запись", () => {
    installHistoryLedger();
    window.history.pushState(null, "", "/fleet");
    window.history.pushState(null, "", "/fleet/v1");
    const stateAtV1 = window.history.state;
    expect(window.sessionStorage.getItem(LEDGER_STORAGE_KEY)).toContain("/fleet/v1");
    uninstallHistoryLedger();
    // Перезагрузка: state записи и sessionStorage на месте, модуль стартует заново.
    window.history.replaceState(stateAtV1, "", "/fleet/v1");
    installHistoryLedger();
    expect(readLedger()).toEqual({ entries: [`${origin}/login`, `${origin}/fleet`, `${origin}/fleet/v1`], index: 2 });
  });

  it("повторная установка ничего не ломает", () => {
    installHistoryLedger();
    const push = window.history.pushState;
    installHistoryLedger();
    expect(window.history.pushState).toBe(push);
  });
});
