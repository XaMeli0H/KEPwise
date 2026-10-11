// Вкладка раздела «Топливо» по адресу: «назад» и подсветка вкладки держатся на этом правиле.
import { describe, expect, it } from "vitest";
import { tabOfPath } from "./fuel-tabs";

describe("tabOfPath", () => {
  it("четыре вкладки по своим адресам", () => {
    expect(tabOfPath("/fuel/audit")).toBe("audit");
    expect(tabOfPath("/fuel/audit/2026-09")).toBe("audit");
    expect(tabOfPath("/fuel/transactions")).toBe("transactions");
    expect(tabOfPath("/fuel/transactions/7f3c")).toBe("transactions");
    expect(tabOfPath("/fuel/analytics")).toBe("analytics");
    expect(tabOfPath("/cards/registry")).toBe("cards");
    expect(tabOfPath("/cards/handovers")).toBe("cards");
  });
  it("загрузка и откат файлов — внутри «Аудита», хотя адрес под «Заправками»", () => {
    expect(tabOfPath("/fuel/transactions/import")).toBe("audit");
    expect(tabOfPath("/fuel/transactions/statements")).toBe("audit");
  });
  it("настройки, цены и неизвестный адрес — «Аудит»", () => {
    expect(tabOfPath("/fuel/settings")).toBe("audit");
    expect(tabOfPath("/fuel/prices")).toBe("audit");
    expect(tabOfPath("")).toBe("audit");
  });
});
