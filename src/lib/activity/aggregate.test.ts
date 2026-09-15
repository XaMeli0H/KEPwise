import { describe, expect, it } from "vitest";
import {
  dayBounds, displayName, formatOnlineMinutes, groupByHour, isOnline, onlineByUser,
  isCalendarDay, pathLabelKey, shiftDayIso, todayInStatsTz,
} from "./aggregate";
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
  it("25.10.2026 — переход на зимнее время, день длится 25 часов", () => {
    const { from, to } = dayBounds("2026-10-25");
    expect(from).toBe("2026-10-24T22:00:00.000Z");
    expect(to).toBe("2026-10-25T23:00:00.000Z");
    expect(new Date(to).getTime() - new Date(from).getTime()).toBe(25 * 3_600_000);
  });
  it("29.03.2026 — переход на летнее время, день длится 23 часа", () => {
    const { from, to } = dayBounds("2026-03-29");
    expect(from).toBe("2026-03-28T23:00:00.000Z");
    expect(to).toBe("2026-03-29T22:00:00.000Z");
    expect(new Date(to).getTime() - new Date(from).getTime()).toBe(23 * 3_600_000);
  });
  it("соседние дни стыкуются без зазора и нахлёста, в том числе через перевод часов и границу месяца", () => {
    for (const [a, b] of [
      ["2026-10-24", "2026-10-25"], ["2026-10-25", "2026-10-26"],
      ["2026-03-28", "2026-03-29"], ["2026-03-29", "2026-03-30"],
      ["2026-10-31", "2026-11-01"], ["2026-12-31", "2027-01-01"],
    ]) {
      expect(dayBounds(a).to).toBe(dayBounds(b).from);
    }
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

describe("onlineByUser", () => {
  it("пусто — пустая карта", () => {
    expect(onlineByUser([]).size).toBe(0);
  });

  it("несколько пингов в одно десятиминутное окно считаются как одно окно (две вкладки/перезагрузка)", () => {
    const map = onlineByUser([
      { user_id: "u1", seen_at: "2026-09-13T10:01:00Z" },
      { user_id: "u1", seen_at: "2026-09-13T10:05:00Z" },
      { user_id: "u1", seen_at: "2026-09-13T10:09:59Z" },
    ]);
    expect(map.get("u1")).toEqual({ minutes: 10, first: "2026-09-13T10:01:00Z", last: "2026-09-13T10:09:59Z" });
  });

  it("окна в разных десятиминутках за час суммируются, разные пользователи считаются раздельно", () => {
    const map = onlineByUser([
      { user_id: "u1", seen_at: "2026-09-13T10:00:00Z" },
      { user_id: "u1", seen_at: "2026-09-13T10:10:00Z" },
      { user_id: "u1", seen_at: "2026-09-13T10:20:00Z" },
      { user_id: "u2", seen_at: "2026-09-13T10:05:00Z" },
    ]);
    expect(map.get("u1")).toEqual({ minutes: 30, first: "2026-09-13T10:00:00Z", last: "2026-09-13T10:20:00Z" });
    expect(map.get("u2")).toEqual({ minutes: 10, first: "2026-09-13T10:05:00Z", last: "2026-09-13T10:05:00Z" });
  });

  it("первый/последний пинг не зависят от порядка строк на входе", () => {
    const map = onlineByUser([
      { user_id: "u1", seen_at: "2026-09-13T12:00:00Z" },
      { user_id: "u1", seen_at: "2026-09-13T08:00:00Z" },
      { user_id: "u1", seen_at: "2026-09-13T10:00:00Z" },
    ]);
    expect(map.get("u1")?.first).toBe("2026-09-13T08:00:00Z");
    expect(map.get("u1")?.last).toBe("2026-09-13T12:00:00Z");
  });
});

describe("formatOnlineMinutes", () => {
  it("меньше часа — только минуты", () => {
    expect(formatOnlineMinutes(0)).toBe("0 min");
    expect(formatOnlineMinutes(40)).toBe("40 min");
  });
  it("час и больше — часы и минуты", () => {
    expect(formatOnlineMinutes(60)).toBe("1 h 0 min");
    expect(formatOnlineMinutes(90)).toBe("1 h 30 min");
  });
});

describe("shiftDayIso", () => {
  it("сдвигает календарный день назад и вперёд, включая границу месяца/года", () => {
    expect(shiftDayIso("2026-09-15", -29)).toBe("2026-08-17");
    expect(shiftDayIso("2026-01-01", -1)).toBe("2025-12-31");
    expect(shiftDayIso("2026-09-15", 0)).toBe("2026-09-15");
  });
});

describe("isCalendarDay", () => {
  it("настоящий календарный день — да, лексически похожий несуществующий — нет", () => {
    expect(isCalendarDay("2026-02-28")).toBe(true);
    expect(isCalendarDay("2028-02-29")).toBe(true);
    expect(isCalendarDay("2026-02-29")).toBe(false);
    expect(isCalendarDay("2026-08-32")).toBe(false);
    expect(isCalendarDay("2026-13-01")).toBe(false);
    expect(isCalendarDay("2026-00-10")).toBe(false);
  });

  it("не формат ГГГГ-ММ-ДД или пусто — нет", () => {
    expect(isCalendarDay("2026-8-1")).toBe(false);
    expect(isCalendarDay("2026-08-01T00:00")).toBe(false);
    expect(isCalendarDay("")).toBe(false);
    expect(isCalendarDay(undefined)).toBe(false);
  });
});
