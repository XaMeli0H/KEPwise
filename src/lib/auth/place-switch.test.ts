import { describe, expect, it } from "vitest";
import { hiddenDepotLabel, placeSwitchOptions, stayPathAfterSwitch } from "./place-switch";

const base = {
  cabinetOnly: false,
  observerMode: false,
  companyName: "Demo Nord",
  activeOrgId: "org-1",
  companies: [{ id: "c1" }],
  depots: [{ id: "org-1" }],
  allEligible: false,
};

describe("placeSwitchOptions — когда название в шапке нажимается", () => {
  it("одна фирма, одна локация — нечего выбирать", () => {
    expect(placeSwitchOptions(base)).toEqual({ companies: false, depots: false, all: false });
  });
  it("две фирмы — только раздел фирм", () => {
    expect(placeSwitchOptions({ ...base, companies: [{}, {}] })).toEqual({ companies: true, depots: false, all: false });
  });
  it("одна фирма, две локации — только раздел локаций", () => {
    expect(placeSwitchOptions({ ...base, depots: [{}, {}] })).toEqual({ companies: false, depots: true, all: false });
  });
  it("и то и другое — оба раздела", () => {
    expect(placeSwitchOptions({ ...base, companies: [{}, {}], depots: [{}, {}, {}] })).toEqual({ companies: true, depots: true, all: false });
  });
  it("наблюдатель платформы: локации чужой фирмы из шапки не меняет, фирмы — как до 27.09", () => {
    expect(placeSwitchOptions({ ...base, observerMode: true, depots: [{}, {}] })).toEqual({ companies: false, depots: false, all: false });
    expect(placeSwitchOptions({ ...base, observerMode: true, companies: [{}, {}], depots: [{}, {}] })).toEqual({ companies: true, depots: false, all: false });
  });
  it("провайдер с живой сессией поддержки — локации этой фирмы меняет из шапки", () => {
    expect(placeSwitchOptions({ ...base, observerMode: true, supportMode: true, depots: [{}, {}] })).toEqual({ companies: false, depots: true, all: false });
    // Одна локация — выбирать не из чего, и с сессией тоже.
    expect(placeSwitchOptions({ ...base, observerMode: true, supportMode: true })).toEqual({ companies: false, depots: false, all: false });
  });
  it("кабинет без компании или шапка без названия — кнопки нет вовсе", () => {
    const many = { companies: [{}, {}], depots: [{}, {}] };
    expect(placeSwitchOptions({ ...base, ...many, cabinetOnly: true })).toEqual({ companies: false, depots: false, all: false });
    expect(placeSwitchOptions({ ...base, ...many, companyName: null })).toEqual({ companies: false, depots: false, all: false });
  });
});

describe("placeSwitchOptions — пункт «Все локации»", () => {
  const two = { depots: [{}, {}] };
  it("метка доступна (scope.eligible) и раздел локаций есть — пункт есть", () => {
    expect(placeSwitchOptions({ ...base, ...two, allEligible: true }).all).toBe(true);
  });
  it("нет права на автопарк и кадры (eligible = false) — пункта нет", () => {
    expect(placeSwitchOptions({ ...base, ...two, allEligible: false }).all).toBe(false);
  });
  it("одна локация — пункта нет, даже если флаг пришёл", () => {
    expect(placeSwitchOptions({ ...base, allEligible: true }).all).toBe(false);
  });
  it("наблюдатель платформы — пункта нет (и с сессией поддержки тоже: метка не для провайдера)", () => {
    expect(placeSwitchOptions({ ...base, ...two, observerMode: true, allEligible: true }).all).toBe(false);
    expect(placeSwitchOptions({ ...base, ...two, observerMode: true, supportMode: true, allEligible: true }).all).toBe(false);
  });
  it("кабинет без компании — пункта нет", () => {
    expect(placeSwitchOptions({ ...base, ...two, cabinetOnly: true, allEligible: true }).all).toBe(false);
  });
});

describe("stayPathAfterSwitch — та же страница, если она есть в новом месте", () => {
  it("список раздела остаётся", () => {
    expect(stayPathAfterSwitch("/fleet")).toBe("/fleet");
    expect(stayPathAfterSwitch("/daily/tours")).toBe("/daily/tours");
    expect(stayPathAfterSwitch("/settings/depots?x=1#a")).toBe("/settings/depots");
  });
  it("карточка записи прежней локации — нет, домой по правам", () => {
    expect(stayPathAfterSwitch("/fleet/3f1c2d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f")).toBeNull();
    expect(stayPathAfterSwitch("/fleet/3f1c2d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f/history")).toBeNull();
    expect(stayPathAfterSwitch("/scheduling/2026-09-27")).toBeNull();
  });
  it("чужой адрес, кабинет и мусор — нет", () => {
    for (const bad of ["//evil.com", "/\\evil.com", "https://evil.com", "", "/", "/platform", "/platform/stats", "/login", 42, undefined]) {
      expect(stayPathAfterSwitch(bad)).toBeNull();
    }
  });
  it("служебные страницы «Все локации» — нет, иначе человек застрянет на них", () => {
    expect(stayPathAfterSwitch("/locations/pick")).toBeNull();
    expect(stayPathAfterSwitch("/locations/pick?next=%2Fworktime")).toBeNull();
    expect(stayPathAfterSwitch("/locations/open")).toBeNull();
  });
});

describe("hiddenDepotLabel — «По локации X» в общем виде", () => {
  const depots = [
    { id: "h", name: "", isHead: true },
    { id: "n", name: "Hamburg", isHead: false },
  ];
  it("общий вид — имя активной локации, у основной без имени — «Основная»", () => {
    expect(hiddenDepotLabel(true, depots, "n", "Основная")).toBe("Hamburg");
    expect(hiddenDepotLabel(true, depots, "h", "Основная")).toBe("Основная");
  });
  it("обычный вид или локация не найдена — подписи нет", () => {
    expect(hiddenDepotLabel(false, depots, "n", "Основная")).toBeNull();
    expect(hiddenDepotLabel(true, depots, "x", "Основная")).toBeNull();
    expect(hiddenDepotLabel(true, depots, null, "Основная")).toBeNull();
  });
});
