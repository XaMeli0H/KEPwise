import { describe, expect, it } from "vitest";
import { nextSplitOrigin, parseSplitOrigin, splitBackHref } from "./split-origin";

const AUDIT = "/fuel/audit?preset=invoice_16_end&anchor=2026-09-16&tab=open";

describe("«Назад» в разделе с колонкой помнит, откуда вошли (07.10)", () => {
  it("из аудита в карточку машины — «Назад» возвращает в аудит с фильтрами", () => {
    const o = nextSplitOrigin(null, AUDIT, "/fleet/v1");
    expect(splitBackHref(o, "/fleet/v1")).toBe(AUDIT);
  });

  it("дальше внутри раздела — как раньше, на уровень выше", () => {
    const o1 = nextSplitOrigin(null, AUDIT, "/fleet/v1");
    const o2 = nextSplitOrigin(o1, "/fleet/v1", "/fleet/v1/damage");
    expect(splitBackHref(o2, "/fleet/v1/damage")).toBe("/fleet/v1");
    const o3 = nextSplitOrigin(o2, "/fleet/v1", "/fleet/v2");
    expect(splitBackHref(o3, "/fleet/v2")).toBe("/fleet");
    // Вернулись на карточку, куда вошли, — «Назад» снова ведёт в аудит.
    expect(splitBackHref(nextSplitOrigin(o3, "/fleet/v2", "/fleet/v1"), "/fleet/v1")).toBe(AUDIT);
  });

  it("вход из списка самого раздела — прежнее правило, на уровень выше", () => {
    expect(splitBackHref(nextSplitOrigin(null, "/fleet", "/fleet/v1"), "/fleet/v1")).toBe("/fleet");
  });

  it("вне раздела память стирается; в другой раздел — своя", () => {
    const o = nextSplitOrigin(null, AUDIT, "/fleet/v1");
    expect(nextSplitOrigin(o, "/fleet/v1", "/fuel/audit")).toBeNull();
    const e = nextSplitOrigin(o, "/fleet/v1", "/employees/e1");
    expect(e).toEqual({ section: "employees", entry: "/employees/e1", url: "/fleet/v1" });
  });

  it("откуда пришли — неизвестно: прежняя память этого раздела", () => {
    const o = nextSplitOrigin(null, AUDIT, "/fleet/v1");
    expect(nextSplitOrigin(o, null, "/fleet/v1")).toBe(o);
    expect(nextSplitOrigin(o, null, "/employees/e1")).toBeNull();
  });

  it("из хранилища — только внутренний адрес", () => {
    expect(parseSplitOrigin(JSON.stringify({ section: "fleet", entry: "/fleet/v1", url: AUDIT }))?.url).toBe(AUDIT);
    for (const url of ["//evil.com", "/\\evil.com", "https://evil.com"]) {
      expect(parseSplitOrigin(JSON.stringify({ section: "fleet", entry: "/fleet/v1", url }))).toBeNull();
    }
    expect(parseSplitOrigin("{oops")).toBeNull();
    expect(parseSplitOrigin(null)).toBeNull();
  });
});

describe("«Назад» не ходит по кругу (ревью стыков 07.10)", () => {
  it("карточка → Ведомость → карточка: «Назад» по-прежнему в список", () => {
    const o1 = nextSplitOrigin(null, "/fleet", "/fleet/v1");
    const o2 = nextSplitOrigin(o1, "/fleet/v1", "/fleet/usage");
    const o3 = nextSplitOrigin(o2, "/fleet/usage", "/fleet/v1");
    expect(splitBackHref(o3, "/fleet/v1")).toBe("/fleet");
  });

  it("сотрудник → замена машины → назад к сотруднику: «Назад» на сотруднике — в список, не в замену", () => {
    const o1 = nextSplitOrigin(null, "/employees", "/employees/e1");
    const o2 = nextSplitOrigin(o1, "/employees/e1", "/fleet/replace");
    expect(splitBackHref(o2, "/fleet/replace")).toBe("/employees/e1");
    const o3 = nextSplitOrigin(o2, "/fleet/replace?employee=e1", "/employees/e1");
    expect(splitBackHref(o3, "/employees/e1")).toBe("/employees");
  });

  it("из Ведомости, куда вошли снаружи, память входа сохраняется", () => {
    const o1 = nextSplitOrigin(null, AUDIT, "/fleet/v1");
    const o2 = nextSplitOrigin(o1, "/fleet/v1", "/fleet/usage");
    expect(o2).toBe(o1);
    expect(splitBackHref(nextSplitOrigin(o2, "/fleet/usage", "/fleet/v1"), "/fleet/v1")).toBe(AUDIT);
  });
});
