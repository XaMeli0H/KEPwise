import { describe, expect, it } from "vitest";
import { dayBounds, displayName, groupByHour, isOnline, pathLabelKey, todayInStatsTz } from "./aggregate";
import type { UsageEvent } from "@/types/database";

const ev = (created_at: string, name = "/fleet"): UsageEvent => ({
  id: created_at, organization_id: "o", company_id: "o", user_id: "u",
  kind: "view", name, path: name, device: "desktop", meta: {}, created_at,
});

describe("pathLabelKey", () => {
  it("раздел по префиксу, карточка — тот же раздел", () => {
    expect(pathLabelKey("/fleet")).toBe("fleet");
    expect(pathLabelKey("/fleet/[id]/history")).toBe("fleet");
    expect(pathLabelKey("/settings/team")).toBe("team");
    expect(pathLabelKey("/settings")).toBe("settings");
  });
  it("неизвестный путь — null, показываем как есть", () => {
    expect(pathLabelKey("/something-new")).toBeNull();
  });
});

describe("displayName", () => {
  it("ссылка без префикса, кнопка как есть", () => {
    expect(displayName("link:/fleet/[id]")).toBe("/fleet/[id]");
    expect(displayName("Сохранить")).toBe("Сохранить");
  });
});

describe("dayBounds по Берлину", () => {
  it("летом день начинается в 22:00 UTC накануне", () => {
    expect(dayBounds("2026-09-13")).toEqual({ from: "2026-09-12T22:00:00.000Z", to: "2026-09-13T22:00:00.000Z" });
  });
  it("зимой — в 23:00 UTC накануне", () => {
    expect(dayBounds("2026-01-15")).toEqual({ from: "2026-01-14T23:00:00.000Z", to: "2026-01-15T23:00:00.000Z" });
  });
  it("todayInStatsTz: ночью по UTC уже следующий день по Берлину", () => {
    expect(todayInStatsTz(new Date("2026-09-12T22:30:00Z"))).toBe("2026-09-13");
  });
});

describe("groupByHour", () => {
  it("группирует по часу пояса владельца и сортирует внутри", () => {
    const groups = groupByHour([ev("2026-09-13T07:30:00Z", "/cards"), ev("2026-09-13T07:05:00Z"), ev("2026-09-13T12:00:00Z")]);
    expect(groups.map((g) => g.hour)).toEqual(["09", "14"]);
    expect(groups[0].events.map((e) => e.name)).toEqual(["/fleet", "/cards"]);
  });
  it("пусто — пусто", () => {
    expect(groupByHour([])).toEqual([]);
  });
});

describe("isOnline", () => {
  it("пятнадцать минут — граница", () => {
    const now = new Date("2026-09-13T10:00:00Z");
    expect(isOnline("2026-09-13T09:45:30Z", now)).toBe(true);
    expect(isOnline("2026-09-13T09:44:59Z", now)).toBe(false);
  });
});
