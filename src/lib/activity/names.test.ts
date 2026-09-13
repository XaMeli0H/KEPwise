import { describe, expect, it } from "vitest";
import { clicksAllowed, deviceOf, nameFor, pathPattern } from "./names";

const UUID = "8d9e2f10-4b6c-4a1d-9e3f-0a1b2c3d4e5f";

describe("pathPattern", () => {
  it("uuid и числа → [id], query и hash отбрасываются", () => {
    expect(pathPattern(`/employees/${UUID}`)).toBe("/employees/[id]");
    expect(pathPattern(`/fleet/${UUID}/inspections/42?tab=x#top`)).toBe("/fleet/[id]/inspections/[id]");
    expect(pathPattern("/cards")).toBe("/cards");
    expect(pathPattern("/")).toBe("/");
    expect(pathPattern("/scheduling/")).toBe("/scheduling");
  });
  it("двойные слэши и путь без ведущего слэша нормализуются", () => {
    expect(pathPattern("//evil.com/x")).toBe("/evil.com/x");
    expect(pathPattern("edit")).toBe("/edit");
  });
});

describe("nameFor", () => {
  it("ссылка — только путь с [id], текст не берётся", () => {
    expect(nameFor({ tag: "a", href: `/employees/${UUID}`, text: "Иванов Иван" })).toBe("link:/employees/[id]");
    expect(nameFor({ tag: "A", href: `https://kepwise.de/fleet/${UUID}?x=1`, text: "B-KE 1234" })).toBe("link:/fleet/[id]");
  });
  it("ссылка без href или с адресом в схеме — без адреса", () => {
    expect(nameFor({ tag: "a", text: "Иванов" })).toBeNull();
    expect(nameFor({ tag: "a", href: "mailto:ivanov@example.com", text: "Написать" })).toBe("link:mailto:");
    expect(nameFor({ tag: "a", href: "tel:+49123", text: "Позвонить" })).toBe("link:tel:");
  });
  it("кнопка — data-track, потом aria-label, потом текст до 40", () => {
    expect(nameFor({ tag: "button", dataTrack: "cards:block", ariaLabel: "Заблокировать", text: "X" })).toBe("cards:block");
    expect(nameFor({ tag: "button", ariaLabel: "Закрыть", text: "×" })).toBe("Закрыть");
    expect(nameFor({ tag: "button", text: "  Добавить \n  сотрудника  " })).toBe("Добавить сотрудника");
    const long = "Сохранить и перейти к следующему шагу мастера осмотра";
    expect(nameFor({ tag: "button", text: long })).toBe(long.slice(0, 40).trim());
    expect(nameFor({ tag: "summary", text: "Krankmeldungen (3)" })).toBe("Krankmeldungen (3)");
  });
  it("пустое имя — null", () => {
    expect(nameFor({ tag: "button", text: "   " })).toBeNull();
    expect(nameFor({ tag: "div" })).toBeNull();
  });
  it("четыре цифры подряд — имя отбрасывается, даже за пределами 40 символов", () => {
    expect(nameFor({ tag: "button", text: "Карта 482941: заблокировать" })).toBeNull();
    expect(nameFor({ tag: "button", text: "Заблокировать карту водителя Иванова номер 482941" })).toBeNull();
    expect(nameFor({ tag: "a", href: "/reports/2026-09" })).toBeNull();
  });
});

describe("clicksAllowed", () => {
  it("на путях отпусков и карточке сотрудника клики не собираются", () => {
    expect(clicksAllowed("/scheduling")).toBe(false);
    expect(clicksAllowed("/scheduling/leaves?month=2026-09")).toBe(false);
    expect(clicksAllowed(`/employees/${UUID}`)).toBe(false);
    expect(clicksAllowed(`/employees/${UUID}/documents`)).toBe(false);
  });
  it("остальное — собираются", () => {
    expect(clicksAllowed("/employees")).toBe(true);
    expect(clicksAllowed("/employees/new")).toBe(true);
    expect(clicksAllowed("/fleet")).toBe(true);
    expect(clicksAllowed("/schedulingx")).toBe(true);
  });
});

describe("deviceOf", () => {
  it("телефон по UA или по ширине", () => {
    expect(deviceOf("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)", 1200)).toBe("phone");
    expect(deviceOf("Mozilla/5.0 (Linux; Android 14)", 1200)).toBe("phone");
    expect(deviceOf("Mozilla/5.0 (Macintosh)", 500)).toBe("phone");
    expect(deviceOf("Mozilla/5.0 (Macintosh)", 1440)).toBe("desktop");
  });
});
