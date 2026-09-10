import { describe, expect, it } from "vitest";
import {
  applicableItems,
  itemsForResponsible,
  progressFor,
  type OnboardingItemDef,
} from "./onboarding-config";

/** Короткая сборка пункта: в тестах интересны два-три поля из четырёх. */
function def(key: string, patch: Partial<OnboardingItemDef> = {}): OnboardingItemDef {
  return { key, roles: [], responsible: null, active: true, ...patch };
}

describe("applicableItems", () => {
  it("пустой список должностей — пункт для всех", () => {
    const defs = [def("contract"), def("id")];
    expect(applicableItems(defs, "accountant").map((d) => d.key)).toEqual(["contract", "id"]);
  });

  it("пункт с должностями достаётся только этим должностям", () => {
    const defs = [def("scanner", { roles: ["driver"] }), def("contract")];
    expect(applicableItems(defs, "driver").map((d) => d.key)).toEqual(["scanner", "contract"]);
    expect(applicableItems(defs, "accountant").map((d) => d.key)).toEqual(["contract"]);
  });

  it("выключенный пункт не применим никому — даже своей должности", () => {
    const defs = [def("scanner", { roles: ["driver"], active: false }), def("tour", { active: false })];
    expect(applicableItems(defs, "driver")).toEqual([]);
  });

  it("сохраняет порядок из настроек компании", () => {
    // Порядок задаёт конфигуратор, и в карточке он должен быть тот же:
    // человек сверяет список глазами, а не ищет пункт заново каждый раз.
    const defs = [def("tour"), def("contract"), def("card")];
    expect(applicableItems(defs, "driver").map((d) => d.key)).toEqual(["tour", "contract", "card"]);
  });

  it("должность без своих пунктов получает только общие", () => {
    // Должность может быть пустой (в карточке не заполнена) — это не ошибка,
    // просто ни один «для водителей» пункт не подходит.
    const defs = [def("contract"), def("scanner", { roles: ["driver"] })];
    expect(applicableItems(defs, "").map((d) => d.key)).toEqual(["contract"]);
  });

  it("пункт может быть заведён сразу для нескольких должностей", () => {
    const defs = [def("clothing", { roles: ["driver", "warehouse"] })];
    expect(applicableItems(defs, "warehouse").map((d) => d.key)).toEqual(["clothing"]);
    expect(applicableItems(defs, "hr")).toEqual([]);
  });
});

describe("progressFor", () => {
  it("считает знаменателем применимые пункты, а не восемь", () => {
    // Главный смысл задачи: у бухгалтера применимы два пункта, оба выполнены —
    // значит 100%, а не «2 из 8» на всю оставшуюся жизнь.
    const items = [def("contract"), def("id")];
    const p = progressFor({ contract: "2026-09-01", id: true }, items);
    expect(p).toEqual({ done: 2, total: 2, percent: 100, missing: [] });
  });

  it("невыполненные пункты перечисляет в порядке списка", () => {
    const items = [def("contract"), def("id"), def("training")];
    const p = progressFor({ id: true }, items);
    expect(p).toEqual({ done: 1, total: 3, percent: 33, missing: ["contract", "training"] });
  });

  it("пустое состояние — ноль процентов, но список пунктов полный", () => {
    const items = [def("contract"), def("id")];
    expect(progressFor({}, items)).toEqual({
      done: 0, total: 2, percent: 0, missing: ["contract", "id"],
    });
  });

  it("выполненным считает только непустое значение", () => {
    // В базе отметка — это дата или true; false, null и пустая строка означают
    // «ещё не сделали», а не «сделали пусто».
    const items = [def("contract"), def("id"), def("card"), def("tour")];
    const p = progressFor({ contract: "", id: null, card: false, tour: "2026-09-01" }, items);
    expect(p.done).toBe(1);
    expect(p.missing).toEqual(["contract", "id", "card"]);
  });

  it("отметка по неприменимому пункту в прогресс не входит", () => {
    // Компания выключила «сканер» или человек сменил должность. Отметка в базе
    // остаётся (данные не теряем), но в счётчике её нет — иначе выполнено
    // окажется больше, чем всего.
    const items = [def("contract"), def("id")];
    const p = progressFor({ contract: true, id: true, scanner: "2026-08-01" }, items);
    expect(p).toEqual({ done: 2, total: 2, percent: 100, missing: [] });
  });

  it("считает от применимых, а не от всего, что отмечено", () => {
    const items = [def("contract"), def("id"), def("training")];
    const p = progressFor({ contract: true, scanner: true, vehicle: true }, items);
    expect(p.done).toBe(1);
    expect(p.total).toBe(3);
  });

  it("ноль применимых пунктов — это 100%, а не деление на ноль", () => {
    // Отмечать нечего, значит и незакрытого ничего нет. Ноль процентов здесь
    // означал бы «человек не оформлен», хотя оформлять нечего — ровно та
    // ошибка, ради которой знаменатель и стал считаться от применимых.
    const p = progressFor({ contract: true }, []);
    expect(p).toEqual({ done: 0, total: 0, percent: 100, missing: [] });
    expect(Number.isFinite(p.percent)).toBe(true);
  });

  it("процент округляет, чтобы в интерфейсе не было хвостов", () => {
    const items = [def("a"), def("b"), def("c")];
    expect(progressFor({ a: true, b: true }, items).percent).toBe(67);
  });
});

describe("itemsForResponsible", () => {
  it("отдаёт пункты, за которые отвечает этот человек", () => {
    const defs = [
      def("clothing", { responsible: "m-warehouse" }),
      def("contract", { responsible: "m-hr" }),
      def("scanner", { responsible: "m-warehouse" }),
    ];
    expect(itemsForResponsible(defs, "m-warehouse").map((d) => d.key)).toEqual(["clothing", "scanner"]);
  });

  it("не отдаёт пункты без ответственного", () => {
    // Ничей пункт не должен всплывать у первого попавшегося — напоминание
    // придёт человеку, который про этот пункт не знает.
    const defs = [def("contract"), def("id", { responsible: "m-hr" })];
    expect(itemsForResponsible(defs, "m-hr").map((d) => d.key)).toEqual(["id"]);
  });

  it("выключенные пункты ответственному не показывает", () => {
    // Компания выключила пункт — значит он больше не дело, а история.
    const defs = [def("scanner", { responsible: "m-warehouse", active: false })];
    expect(itemsForResponsible(defs, "m-warehouse")).toEqual([]);
  });

  it("на чужой идентификатор отдаёт пустой список", () => {
    const defs = [def("contract", { responsible: "m-hr" })];
    expect(itemsForResponsible(defs, "m-fleet")).toEqual([]);
  });
});
