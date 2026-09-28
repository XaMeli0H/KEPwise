import { describe, expect, it } from "vitest";
import { applicableItems, exemptItemKeys, progressFor, requiredItems, type OnboardingItemDef } from "./onboarding-config";
import type { OnboardingGroupRoles } from "./onboarding-items";
import type { JobRole } from "@/types/database";

function def(key: string, patch: Partial<OnboardingItemDef> = {}): OnboardingItemDef {
  return { key, active: true, ...patch };
}

describe("applicableItems", () => {
  /** Настройка колонок: пусто — колонка положена всем. */
  const groups = (field: JobRole[], office: JobRole[]): OnboardingGroupRoles => ({ field, office });
  const allRoles = groups([], []);
  /** Административная колонка (Ausweis, сканер, тур) — только водителю. */
  const fieldForDrivers = groups(["driver"], []);

  it("колонка без должностей положена каждому", () => {
    const defs = [def("contract", { group: "office" }), def("scanner"), def("tour")];
    expect(applicableItems(defs, "accountant", allRoles).map((d) => d.key)).toEqual(["contract", "scanner", "tour"]);
  });

  it("колонка, ограниченная водителем, у бухгалтера исчезает целиком", () => {
    // Ровно тот случай, ради которого настройку перенесли с пункта на колонку
    // (решение владельца 22.09): выключить бухгалтеру ненужный список.
    const defs = [def("contract", { group: "office" }), def("scanner"), def("tour")];
    expect(applicableItems(defs, "accountant", fieldForDrivers).map((d) => d.key)).toEqual(["contract"]);
    expect(applicableItems(defs, "driver", fieldForDrivers).map((d) => d.key)).toEqual([
      "contract",
      "scanner",
      "tour",
    ]);
  });

  it("должность неизвестна — ограниченная колонка не приписывается", () => {
    const defs = [def("contract", { group: "office" }), def("scanner")];
    expect(applicableItems(defs, null, fieldForDrivers).map((d) => d.key)).toEqual(["contract"]);
  });

  it("пункт без колонки считается административным", () => {
    // `group` необязателен в типе: часть вызовов передаёт пункты без колонки,
    // и молча выбрасывать их значило бы терять их из прогресса.
    const defs = [def("scanner")];
    expect(applicableItems(defs, "driver", fieldForDrivers).map((d) => d.key)).toEqual(["scanner"]);
    expect(applicableItems(defs, "accountant", fieldForDrivers)).toEqual([]);
  });

  it("выключенный пункт не применим никому", () => {
    const defs = [def("scanner", { active: false }), def("tour")];
    expect(applicableItems(defs, "driver", allRoles).map((d) => d.key)).toEqual(["tour"]);
  });

  it("без настройки колонок ведёт себя как раньше — всё всем", () => {
    const defs = [def("contract", { group: "office" }), def("scanner")];
    expect(applicableItems(defs, "accountant").map((d) => d.key)).toEqual(["contract", "scanner"]);
  });

  it("сохраняет порядок из настроек компании", () => {
    // Порядок задаёт конфигуратор, и в карточке он должен быть тот же:
    // человек сверяет список глазами, а не ищет пункт заново каждый раз.
    const defs = [def("tour"), def("contract"), def("card")];
    expect(applicableItems(defs, "driver", allRoles).map((d) => d.key)).toEqual(["tour", "contract", "card"]);
  });
});

describe("progressFor", () => {
  it("считает знаменателем пункты компании, а не восемь", () => {
    const items = [def("contract"), def("id")];
    const p = progressFor({ contract: "2026-09-01", id: true }, items);
    expect(p).toEqual({ done: 2, total: 2, percent: 100, missing: [] });
  });

  it("отметки по удалённым пунктам не считаются, но и не мешают", () => {
    // Старый «training» удалён шаблоном 125: его отметка лежит в jsonb, а в
    // счётчик не попадает — ни в done, ни в total.
    const items = [def("contract"), def("docs")];
    const p = progressFor({ contract: true, training: true }, items);
    expect(p).toEqual({ done: 1, total: 2, percent: 50, missing: ["docs"] });
  });

  it("пустое значение — не выполнено", () => {
    const items = [def("contract"), def("id"), def("tour")];
    const p = progressFor({ contract: "", id: null, tour: false }, items);
    expect(p.done).toBe(0);
    expect(p.missing).toEqual(["contract", "id", "tour"]);
  });

  it("ноль пунктов — 100%, а не деление на ноль", () => {
    expect(progressFor({}, [])).toEqual({ done: 0, total: 0, percent: 100, missing: [] });
  });
});

describe("exemptItemKeys — новые пункты только для новых приёмов (204)", () => {
  const T = "2026-09-28T10:00:00.000Z";
  const at = (iso: string) => ({ at: iso, by: "u1" });
  // Два старых пункта (были всегда) и один новый, появившийся в момент T.
  const items = [def("contract"), def("scanner"), def("contract_change", { introducedAt: T })];

  it("всё прежнее отмечено раньше T — новый пункт не положен, прогресс 100 %", () => {
    const state = { contract: at("2026-09-01T08:00:00Z"), scanner: at("2026-09-02T08:00:00Z") };
    expect([...exemptItemKeys(state, items)]).toEqual(["contract_change"]);
    const p = progressFor(state, requiredItems(items, state));
    expect(p).toMatchObject({ done: 2, total: 2, percent: 100 });
  });

  it("граница: последняя отметка РОВНО в T — ещё не был оформлен, пункт положен", () => {
    const state = { contract: at("2026-09-01T08:00:00Z"), scanner: at(T) };
    expect(exemptItemKeys(state, items).size).toBe(0);
    expect(progressFor(state, requiredItems(items, state))).toMatchObject({ done: 2, total: 3 });
  });

  it("граница: за миллисекунду до T — оформлен", () => {
    const state = { contract: at("2026-09-01T08:00:00Z"), scanner: at("2026-09-28T09:59:59.999Z") };
    expect([...exemptItemKeys(state, items)]).toEqual(["contract_change"]);
  });

  it("не хватало одного прежнего пункта — новый положен, даже если прежний отмечен потом", () => {
    const state = { contract: at("2026-09-01T08:00:00Z"), scanner: at("2026-09-29T08:00:00Z") };
    expect(exemptItemKeys(state, items).size).toBe(0);
  });

  it("новичок без отметок получает полный список", () => {
    expect(requiredItems(items, {}).map((i) => i.key)).toEqual(["contract", "scanner", "contract_change"]);
  });

  it("самые старые галочки (true, дата строкой) считаются поставленными до T", () => {
    const state = { contract: true, scanner: "2026-09-10T08:00:00.000Z" };
    expect([...exemptItemKeys(state, items)]).toEqual(["contract_change"]);
  });

  it("пункты без даты появления (до 204) никого не освобождают", () => {
    const old = [def("contract"), def("scanner")];
    expect(exemptItemKeys({}, old).size).toBe(0);
    expect(exemptItemKeys({ contract: true, scanner: true }, old).size).toBe(0);
  });

  it("новая фирма: весь список появился разом — «до» пусто, никто не освобождён", () => {
    const fresh = [def("contract", { introducedAt: T }), def("scanner", { introducedAt: T })];
    expect(exemptItemKeys({}, fresh).size).toBe(0);
    expect(exemptItemKeys({ contract: at("2026-09-01T00:00:00Z") }, fresh).size).toBe(0);
  });

  it("волны: освобождённый от A не становится «неоформленным» к появлению B", () => {
    const T2 = "2026-10-05T10:00:00.000Z";
    const waves = [...items, def("parenthood_proof", { introducedAt: T2 })];
    const state = { contract: at("2026-09-01T08:00:00Z"), scanner: at("2026-09-02T08:00:00Z") };
    expect([...exemptItemKeys(state, waves)].sort()).toEqual(["contract_change", "parenthood_proof"]);
  });

  it("волны: оформился между T и T2 — A положен, B нет", () => {
    const T2 = "2026-10-05T10:00:00.000Z";
    const waves = [...items, def("parenthood_proof", { introducedAt: T2 })];
    const state = {
      contract: at("2026-09-01T08:00:00Z"),
      scanner: at("2026-09-30T08:00:00Z"),
      contract_change: at("2026-10-01T08:00:00Z"),
    };
    expect([...exemptItemKeys(state, waves)]).toEqual(["parenthood_proof"]);
  });

  it("должность решает раньше времени: чужая колонка не мешает быть оформленным", () => {
    const mixed = [def("contract"), def("scanner", { group: "office" }), def("contract_change", { introducedAt: T })];
    const mine = applicableItems(mixed, "accountant", { field: [], office: ["driver"] });
    const state = { contract: at("2026-09-01T08:00:00Z") };
    expect([...exemptItemKeys(state, mine)]).toEqual(["contract_change"]);
  });

  it("граница полуночи по Берлину: пункт появился в 00:00 28.09 (22:00Z)", () => {
    const T0 = "2026-09-27T22:00:00.000Z";
    const list = [def("contract"), def("card"), def("briefings", { introducedAt: T0 })];
    // Карта выдана 27.09 — 204 пишет полдень по Берлину (10:00Z): раньше полуночи, освобождён.
    const before = { contract: at("2026-09-01T08:00:00Z"), card: { at: "2026-09-27T10:00:00+00:00", by: "u", source: "handover" } };
    expect([...exemptItemKeys(before, list)]).toEqual(["briefings"]);
    // Ручная галочка в 23:59:59 по Берлину — ещё 27.09, освобождён; в 00:00 — уже нет.
    expect([...exemptItemKeys({ ...before, card: at("2026-09-27T21:59:59.999Z") }, list)]).toEqual(["briefings"]);
    expect(exemptItemKeys({ ...before, card: at(T0) }, list).size).toBe(0);
  });

  it("голый день (ранний формат) — середина дня: 27.09 до полуночи 28.09, 28.09 уже нет", () => {
    const T0 = "2026-09-27T22:00:00.000Z";
    const list = [def("card"), def("briefings", { introducedAt: T0 })];
    expect([...exemptItemKeys({ card: { at: "2026-09-27", by: null, source: "handover" } }, list)]).toEqual(["briefings"]);
    expect(exemptItemKeys({ card: { at: "2026-09-28", by: null, source: "handover" } }, list).size).toBe(0);
  });
});

describe("exemptItemKeys — повторная галочка не отнимает освобождение (205)", () => {
  const T = "2026-09-28T10:00:00.000Z";
  const at = (iso: string) => ({ at: iso, by: "u1" });
  const items = [def("contract"), def("scanner"), def("contract_change", { introducedAt: T })];
  const veteran = { contract: at("2025-03-01T08:00:00Z"), scanner: at("2025-03-02T08:00:00Z") };

  it("сняли и снова поставили старую галочку после T — по первому времени всё ещё 100 %", () => {
    const retick = { ...veteran, scanner: at("2026-09-28T12:00:00Z") };
    // Без первого времени — дефект прогона 28.09: освобождение пропадало.
    expect(exemptItemKeys(retick, items).size).toBe(0);
    const firsts = { contract: "2025-03-01T08:00:00Z", scanner: "2025-03-02T08:00:00Z" };
    expect([...exemptItemKeys(retick, items, firsts)]).toEqual(["contract_change"]);
    expect(progressFor(retick, requiredItems(items, retick, firsts))).toMatchObject({ done: 2, total: 2, percent: 100 });
  });

  it("акт откатили и подписали заново сегодня — отметка акта, первое время прежнее", () => {
    const resigned = { ...veteran, scanner: { at: "2026-09-28T12:00:00Z", by: "u2", source: "handover" } };
    expect([...exemptItemKeys(resigned, items, { scanner: "2025-03-02T08:00:00Z" })]).toEqual(["contract_change"]);
  });

  it("первая отметка без даты (JSON null) — «давно», раньше любого пункта", () => {
    const retick = { ...veteran, scanner: at("2026-09-29T08:00:00Z") };
    expect([...exemptItemKeys(retick, items, { scanner: null })]).toEqual(["contract_change"]);
  });

  it("галочка снята — первое время не делает пункт отмеченным: человек не оформлен", () => {
    const unticked = { contract: veteran.contract };
    const firsts = { contract: "2025-03-01T08:00:00Z", scanner: "2025-03-02T08:00:00Z" };
    expect(exemptItemKeys(unticked, items, firsts).size).toBe(0);
    expect(progressFor(unticked, requiredItems(items, unticked, firsts))).toMatchObject({ done: 1, total: 3 });
  });

  it("первое время позже текущего (акт переехал на более ранний) — берём раннее", () => {
    expect([...exemptItemKeys(veteran, items, { scanner: "2026-09-30T08:00:00Z" })]).toEqual(["contract_change"]);
  });

  it("первая отметка тоже после T — новичок остаётся новичком", () => {
    const late = { contract: at("2026-09-29T08:00:00Z"), scanner: at("2026-09-29T09:00:00Z") };
    expect(exemptItemKeys(late, items, { contract: "2026-09-29T08:00:00Z" }).size).toBe(0);
  });
});
