import { describe, expect, it } from "vitest";
import { orderRoster, type RosterFlags } from "./roster-order";

const none: RosterFlags = { onboardingOpen: false, intern: false, birthday: false, anniversary: false };

describe("порядок списка сотрудников", () => {
  it("незаполненный онбординг — наверху, стажёры среди них первыми, алфавит внутри группы", () => {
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
      "Dmitri", "Boris", "Emil", "Clara", "Fatma", "Anna", "Georg",
    ]);
  });

  it("онбординг заполнен — стажёр стоит на обычном месте", () => {
    const people = [{ n: "A", f: { ...none } }, { n: "B", f: { ...none, intern: true } }];
    expect(orderRoster(people, (p) => p.f).map((p) => p.n)).toEqual(["A", "B"]);
  });

  it("пустой список — пустой", () => {
    expect(orderRoster([], () => none)).toEqual([]);
  });
});
