import { describe, expect, it } from "vitest";
import { placeSwitchOptions, stayPathAfterSwitch } from "./place-switch";

const base = {
  cabinetOnly: false,
  observerMode: false,
  companyName: "Demo Nord",
  activeOrgId: "org-1",
  companies: [{ id: "c1" }],
  depots: [{ id: "org-1" }],
};

describe("placeSwitchOptions — когда название в шапке нажимается", () => {
  it("одна фирма, одна локация — нечего выбирать", () => {
    expect(placeSwitchOptions(base)).toEqual({ companies: false, depots: false });
  });
  it("две фирмы — только раздел фирм", () => {
    expect(placeSwitchOptions({ ...base, companies: [{}, {}] })).toEqual({ companies: true, depots: false });
  });
  it("одна фирма, две локации — только раздел локаций", () => {
    expect(placeSwitchOptions({ ...base, depots: [{}, {}] })).toEqual({ companies: false, depots: true });
  });
  it("и то и другое — оба раздела", () => {
    expect(placeSwitchOptions({ ...base, companies: [{}, {}], depots: [{}, {}, {}] })).toEqual({ companies: true, depots: true });
  });
  it("наблюдатель платформы: локации чужой фирмы из шапки не меняет, фирмы — как до 27.09", () => {
    expect(placeSwitchOptions({ ...base, observerMode: true, depots: [{}, {}] })).toEqual({ companies: false, depots: false });
    expect(placeSwitchOptions({ ...base, observerMode: true, companies: [{}, {}], depots: [{}, {}] })).toEqual({ companies: true, depots: false });
  });
  it("провайдер с живой сессией поддержки — локации этой фирмы меняет из шапки", () => {
    expect(placeSwitchOptions({ ...base, observerMode: true, supportMode: true, depots: [{}, {}] })).toEqual({ companies: false, depots: true });
    // Одна локация — выбирать не из чего, и с сессией тоже.
    expect(placeSwitchOptions({ ...base, observerMode: true, supportMode: true })).toEqual({ companies: false, depots: false });
  });
  it("кабинет без компании или шапка без названия — кнопки нет вовсе", () => {
    const many = { companies: [{}, {}], depots: [{}, {}] };
    expect(placeSwitchOptions({ ...base, ...many, cabinetOnly: true })).toEqual({ companies: false, depots: false });
    expect(placeSwitchOptions({ ...base, ...many, companyName: null })).toEqual({ companies: false, depots: false });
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
