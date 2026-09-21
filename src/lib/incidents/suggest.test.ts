// Правило «кто был за рулём» — единственное место, где его можно проверить без базы.
//
// Цена ошибки здесь выше обычной: подсказка ставит на штраф ИМЯ ЖИВОГО ЧЕЛОВЕКА, и
// неверный ответ с пометкой «по плану» выглядит увереннее выбранного руками. Поэтому
// каждый исход спека § 3.2 закрыт отдельным тестом, а два самых коварных случая
// (находки прогулки B1 и B2) — своими.
import { describe, expect, it } from "vitest";
import { pickDriver } from "./suggest";

const base = {
  planCandidates: [] as { employeeId: string; tourNumber: string }[],
  assignmentDriver: null as string | null,
  hasHistory: false,
  currentDriver: null as string | null,
  historySince: null as string | null,
  day: "2026-06-12",
  stammDisplaced: false,
};

describe("подсказка водителя (спек § 3.2)", () => {
  it("нет ничего — пусто, а не выдуманный человек", () => {
    expect(pickDriver(base)).toMatchObject({ employeeId: null, source: null, candidates: [] });
  });

  it("журнал закреплений называет человека — source = assignment", () => {
    expect(pickDriver({ ...base, hasHistory: true, assignmentDriver: "petru" })).toMatchObject({
      employeeId: "petru",
      source: "assignment",
    });
  });

  it("один человек на туре ЭТОЙ машины перебивает закрепление: замена — явное решение диспетчера", () => {
    const r = pickDriver({
      ...base,
      hasHistory: true,
      assignmentDriver: "petru",
      planCandidates: [{ employeeId: "ion", tourNumber: "T-14" }],
    });
    expect(r).toMatchObject({ employeeId: "ion", source: "plan" });
    expect(r.explainKey).toBe("incSrcPlanExplain");
    expect(r.explainParams).toMatchObject({ date: "2026-06-12", tour: "T-14" });
  });

  it("двое на турах этой машины — не выбираем, показываем список", () => {
    const r = pickDriver({
      ...base,
      hasHistory: true,
      assignmentDriver: "petru",
      planCandidates: [
        { employeeId: "ion", tourNumber: "T-14" },
        { employeeId: "vasile", tourNumber: "T-15" },
      ],
    });
    expect(r.employeeId).toBeNull();
    expect(r.source).toBeNull();
    expect(r.candidates.map((c) => c.employeeId)).toEqual(["ion", "vasile"]);
  });

  it("замена со СВОИМ бусом на этой машине не появляется: доска дала ей её номер (находка B1)", () => {
    // planCandidates собраны по клетке, у которой fleet_number = наша машина.
    // У замены со своим бусом клетка несёт ЕЁ номер, значит сюда она не попадает,
    // а вытесненный Stammfahrer в этот день не ездил — говорим об этом словами.
    const r = pickDriver({ ...base, hasHistory: true, assignmentDriver: "petru", stammDisplaced: true });
    expect(r).toMatchObject({ employeeId: "petru", source: "assignment" });
    expect(r.warningKey).toBe("incSrcStammDisplaced");
  });

  it("истории нет вовсе — предлагаем нынешнего водителя отдельным исходом (находка B2)", () => {
    const r = pickDriver({ ...base, hasHistory: false, currentDriver: "petru", historySince: "2026-09-03" });
    expect(r).toMatchObject({ employeeId: "petru", source: "current", historySince: "2026-09-03" });
    expect(r.explainKey).toBe("incSrcCurrentExplain");
    expect(r.explainParams).toMatchObject({ since: "2026-09-03" });
  });

  it("история есть, но на тот момент никого — нынешний водитель только кандидат, не подставлен", () => {
    const r = pickDriver({
      ...base,
      hasHistory: true,
      assignmentDriver: null,
      currentDriver: "petru",
      historySince: "2026-09-03",
    });
    expect(r.employeeId).toBeNull();
    expect(r.source).toBeNull();
    expect(r.candidates).toEqual([{ employeeId: "petru", reason: "current", tourNumber: null }]);
  });

  it("manual подсказка не возвращает никогда — это исход правки человеком", () => {
    const sources = [
      pickDriver(base),
      pickDriver({ ...base, hasHistory: true, assignmentDriver: "a" }),
      pickDriver({ ...base, planCandidates: [{ employeeId: "b", tourNumber: "T" }] }),
      pickDriver({ ...base, currentDriver: "c" }),
    ].map((r) => r.source);
    expect(sources).not.toContain("manual");
  });

  it("день, с которого фирма ведёт журнал, доезжает до экрана при любом исходе", () => {
    // Экран обязан сказать «история ведётся с 03.09» и тогда, когда подстановки не
    // было вовсе: иначе пустое поле читается как «за рулём никого», а не как
    // «мы этого не знаем» (спек § 3.2, находка B2).
    for (const r of [
      pickDriver({ ...base, historySince: "2026-09-03" }),
      pickDriver({ ...base, hasHistory: true, assignmentDriver: "petru", historySince: "2026-09-03" }),
      pickDriver({
        ...base,
        hasHistory: true,
        planCandidates: [{ employeeId: "ion", tourNumber: "T-14" }],
        historySince: "2026-09-03",
      }),
    ]) {
      expect(r.historySince).toBe("2026-09-03");
    }
  });
});
