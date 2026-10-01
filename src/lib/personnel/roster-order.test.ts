import { describe, expect, it } from "vitest";
import { orderRoster, type RosterFlags } from "./roster-order";

const none: RosterFlags = { onboardingOpen: false, intern: false, birthday: false, anniversary: false };

describe("порядок списка сотрудников", () => {
  it("именинники и годовщины — всегда наверху; дальше незаполненный онбординг, стажёры первыми", () => {
    const people = [
      { n: "Anna", f: { ...none } },
      { n: "Boris", f: { ...none, onboardingOpen: true } },
      { n: "Clara", f: { ...none, birthday: true } },
      { n: "Dmitri", f: { ...none, onboardingOpen: true, intern: true } },
      { n: "Emil", f: { ...none, onboardingOpen: true } },
      { n: "Fatma", f: { ...none, anniversary: true } },
      { n: "Georg", f: { ...none, intern: true } },
    ];
    expect(orderRoster(people, (p) => p.f).map((p) => p.n)).toEqual([
      "Clara", "Fatma", "Dmitri", "Boris", "Emil", "Anna", "Georg",
    ]);
  });

  it("именинник с незакрытым онбордингом — всё равно в самом верху", () => {
    const people = [
      { n: "A", f: { ...none, onboardingOpen: true, intern: true } },
      { n: "B", f: { ...none, onboardingOpen: true, birthday: true } },
    ];
    expect(orderRoster(people, (p) => p.f).map((p) => p.n)).toEqual(["B", "A"]);
  });

  it("онбординг заполнен — стажёр стоит на обычном месте", () => {
    const people = [{ n: "A", f: { ...none } }, { n: "B", f: { ...none, intern: true } }];
    expect(orderRoster(people, (p) => p.f).map((p) => p.n)).toEqual(["A", "B"]);
  });

  it("пустой список — пустой", () => {
    expect(orderRoster([], () => none)).toEqual([]);
  });
});
