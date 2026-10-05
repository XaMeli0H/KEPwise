import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { dataSinceNote, monthUpTo } from "./month-label";

describe("monthUpTo", () => {
  it("текущий месяц по сегодня — «октябрь, по 5-е»", () => {
    expect(monthUpTo("2026-10-05", "ru")).toBe("октябрь, по 5-е");
  });
  it("день без нуля, месяц полностью", () => {
    expect(monthUpTo("2026-02-28", "ru")).toBe("февраль, по 28-е");
  });
});

describe("dataSinceNote — сноска «данные с …» у графиков по месяцам", () => {
  it("данные начались позже первого месяца окна — «данные с 03.2026»", () => {
    expect(dataSinceNote("2026-03", "2025-10", "ru")).toBe("данные с 03.2026");
  });
  it("с первого месяца окна или раньше, и без данных — сноски нет", () => {
    expect(dataSinceNote("2025-10", "2025-10", "ru")).toBeNull();
    expect(dataSinceNote("2024-01", "2025-10", "ru")).toBeNull();
    expect(dataSinceNote(null, "2025-10", "ru")).toBeNull();
  });
});

describe("сноска «данные с …» подключена к каждому графику по месяцам", () => {
  // Отсутствия забыли её при выпуске (QA 05.10): численность говорила «данные с …»,
  // а соседний график с теми же пустыми месяцами молчал. С 05.10 отсутствия —
  // по дням на две недели вперёд: пустых месяцев там нет, и сноски тоже.
  const callsIn = (file: string, block: string) => {
    const src = readFileSync(`src/components/dashboard/${file}`, "utf8");
    const start = src.indexOf(`async function ${block}(`);
    const next = src.indexOf("\nasync function ", start + 1);
    return src.slice(start, next < 0 ? undefined : next).includes("dataSinceNote(");
  };
  it.each([
    ["employees-dashboard.tsx", "HeadcountBlock"],
    ["fleet-dashboard.tsx", "MileageBlock"],
  ])("%s · %s", (file, block) => {
    expect(callsIn(file, block)).toBe(true);
  });
});
