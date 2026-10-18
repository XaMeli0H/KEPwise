import { describe, expect, it } from "vitest";
import {
  EMPTY_LEDGER,
  LEDGER_MAX,
  ledgerPush,
  ledgerReplace,
  ledgerStart,
  ledgerTraverse,
  ledgerView,
  parseLedger,
  serializeLedger,
  type Ledger,
} from "./history-ledger";

const o = "https://kepwise.de";
const book = (...urls: string[]): Ledger => ({
  entries: urls.map((u, i) => ({ key: `k${i}`, url: o + u })),
  index: urls.length - 1,
});
const urls = (l: Ledger) => l.entries.map((e) => e.url.slice(o.length));

describe("книга истории — записи вкладки без Navigation API", () => {
  it("push кладёт запись поверх текущей и стирает записи впереди, как браузер", () => {
    const l = { ...book("/tools", "/complaints", "/complaints/c1"), index: 1 };
    const next = ledgerPush(l, "n", `${o}/complaints/new`);
    expect(urls(next)).toEqual(["/tools", "/complaints", "/complaints/new"]);
    expect(next.index).toBe(2);
  });

  it("replace меняет адрес текущей записи, ключ — тот же", () => {
    const next = ledgerReplace(book("/fleet", "/fleet/v1"), "k1", `${o}/fleet/v1?held=1`);
    expect(urls(next)).toEqual(["/fleet", "/fleet/v1?held=1"]);
    expect(next.entries[1].key).toBe("k1");
    expect(next.index).toBe(1);
  });

  it("replace в пустую книгу — первая запись", () => {
    const next = ledgerReplace(EMPTY_LEDGER, "a", `${o}/login`);
    expect(urls(next)).toEqual(["/login"]);
    expect(next.index).toBe(0);
  });

  it("книга не растёт без предела", () => {
    let l = EMPTY_LEDGER;
    for (let i = 0; i < LEDGER_MAX + 10; i++) l = ledgerPush(l, `k${i}`, `${o}/p/${i}`);
    expect(l.entries.length).toBe(LEDGER_MAX);
    expect(l.index).toBe(LEDGER_MAX - 1);
    expect(l.entries[0].url).toBe(`${o}/p/10`);
  });
});

describe("переход по истории (popstate)", () => {
  it("известный ключ — встаём на запись; адреса не теряются", () => {
    const l = book("/workshop", "/workshop/repairs?stage=new", "/workshop/repairs/r1");
    const { ledger, key } = ledgerTraverse(l, "k1", `${o}/workshop/repairs?stage=new`, "fresh");
    expect(ledger.index).toBe(1);
    expect(key).toBe("k1");
    expect(urls(ledger)).toEqual(["/workshop", "/workshop/repairs?stage=new", "/workshop/repairs/r1"]);
  });

  it("два шага назад (history.go(-2)) — индекс на два ниже", () => {
    const l = book("/tools", "/complaints?tab=stats", "/complaints/c1", "/complaints/c1/edit");
    expect(ledgerTraverse(l, "k1", `${o}/complaints?tab=stats`, "f").ledger.index).toBe(1);
  });

  it("запись без ключа с тем же адресом без # — якорь: новая запись поверх текущей", () => {
    const l = book("/employees", "/employees/e1");
    const { ledger, key } = ledgerTraverse(l, null, `${o}/employees/e1#documents`, "f");
    expect(key).toBe("f");
    expect(urls(ledger)).toEqual(["/employees", "/employees/e1", "/employees/e1#documents"]);
    expect(ledger.index).toBe(2);
  });

  it("незнакомая запись (вкладка открыта до выпуска) — ниже всего известного, под ней пусто", () => {
    const l = book("/fleet", "/fleet/v1");
    const { ledger } = ledgerTraverse(l, null, `${o}/old-screen`, "f");
    expect(urls(ledger)).toEqual(["/old-screen", "/fleet", "/fleet/v1"]);
    expect(ledger.index).toBe(0);
    expect(ledgerView(ledger, 5)).toEqual({ entries: [`${o}/old-screen`], index: 0 });
  });

  it("незнакомый ключ (книга потеряна) — ключ записи сохраняется, не выдумывается", () => {
    const { ledger, key } = ledgerTraverse(EMPTY_LEDGER, "lost", `${o}/tools`, "f");
    expect(key).toBe("lost");
    expect(ledger.entries[0].key).toBe("lost");
  });
});

describe("загрузка документа", () => {
  it("первая загрузка — одна запись, под ней пусто", () => {
    const { ledger, key } = ledgerStart(EMPTY_LEDGER, null, `${o}/login`, "f");
    expect(key).toBe("f");
    expect(ledgerView(ledger, 1)).toEqual({ entries: [`${o}/login`], index: 0 });
  });

  it("перезагрузка: ключ в history.state пережил её — встаём на свою запись", () => {
    const l = { ...book("/tools", "/fleet", "/fleet/v1"), index: 1 };
    const { ledger, key } = ledgerStart(l, "k1", `${o}/fleet`, "f");
    expect(key).toBe("k1");
    expect(ledger.index).toBe(1);
  });

  it("полный переход (выход на /login) — документ поверх последней известной записи", () => {
    const { ledger } = ledgerStart(book("/tools", "/settings"), null, `${o}/login`, "f");
    expect(urls(ledger)).toEqual(["/tools", "/settings", "/login"]);
    expect(ledger.index).toBe(2);
  });
});

describe("что видит логика «назад»", () => {
  it("адреса до текущей и индекс — в форме navigation.entries()", () => {
    const l = { ...book("/tools", "/complaints", "/complaints/c1", "/complaints/c1/edit"), index: 2 };
    expect(ledgerView(l, 10)).toEqual({
      entries: [`${o}/tools`, `${o}/complaints`, `${o}/complaints/c1`],
      index: 2,
    });
  });

  it("history.length ограничивает записи под текущей: книга из window.open не врёт о новой вкладке", () => {
    const l = book("/tools", "/fleet", "/fleet/v1/report");
    expect(ledgerView(l, 1)).toEqual({ entries: [`${o}/fleet/v1/report`], index: 0 });
    expect(ledgerView(l, 2)).toEqual({ entries: [`${o}/fleet`, `${o}/fleet/v1/report`], index: 1 });
  });

  it("пустая книга — null: решать по-старому", () => {
    expect(ledgerView(EMPTY_LEDGER, 3)).toBeNull();
  });
});

describe("хранение в sessionStorage", () => {
  it("туда и обратно без потерь", () => {
    const l = { ...book("/tools", "/fleet"), index: 0 };
    expect(parseLedger(serializeLedger(l))).toEqual(l);
  });

  it("мусор, не та форма, индекс вне книги — пустая книга", () => {
    expect(parseLedger(null)).toEqual(EMPTY_LEDGER);
    expect(parseLedger("{")).toEqual(EMPTY_LEDGER);
    expect(parseLedger('{"entries":[{"key":1,"url":"x"}],"index":0}')).toEqual(EMPTY_LEDGER);
    expect(parseLedger('{"entries":[{"key":"a","url":"x"}],"index":4}')).toEqual(EMPTY_LEDGER);
    expect(parseLedger('{"entries":"no","index":0}')).toEqual(EMPTY_LEDGER);
  });
});
