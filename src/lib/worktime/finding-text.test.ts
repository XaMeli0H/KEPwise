import { describe, expect, it } from "vitest";
import { messages } from "@/lib/i18n/messages";
import { interpolate } from "@/lib/i18n/interpolate";
import type { Finding, FindingCode } from "./checks";
import { FINDING_KEYS, findingMessage, formatCents, formatIsoDate, shortDay, sortFindings } from "./finding-text";

// Каждый вариант каждого кода из checks.ts / view.ts — с параметрами, как их
// выдают проверки. Новый код в FindingCode без строки здесь уронит тест «все коды».
const SAMPLES: Finding[] = [
  { code: "D-DAUER", severity: "W", date: "2026-09-02", params: { writtenMinutes: 510, netMinutes: 480 } },
  { code: "D-DAUER-MONTH", severity: "W", params: { deltaMinutes: 30 } },
  { code: "D-DAUER-MONTH", severity: "W", params: { deltaMinutes: -15 } },
  { code: "D-PART", severity: "E", date: "2026-09-03" },
  { code: "D-CODE", severity: "E", date: "2026-09-04", params: { code: "U" } },
  { code: "D-10H", severity: "E", date: "2026-09-05", params: { netMinutes: 630 } },
  { code: "D-8H", severity: "I", date: "2026-09-06", params: { netMinutes: 540 } },
  { code: "D-BREAK", severity: "E", date: "2026-09-07", params: { netMinutes: 420, pauseMinutes: 15, requiredMinutes: 30 } },
  { code: "D-REST", severity: "E", date: "2026-09-08", params: { restMinutes: 540 } },
  { code: "D-SUNDAY", severity: "W", date: "2026-09-13", params: { kind: "sunday" } },
  { code: "D-SUNDAY", severity: "W", date: "2026-10-03", params: { kind: "holiday" } },
  { code: "D-EMPTY", severity: "W", date: "2026-09-09" },
  { code: "D-WE", severity: "W", date: "2026-09-10" },
  { code: "D-ABS", severity: "W", date: "2026-09-11", params: { reason: "work_on_absence", kind: "vacation" } },
  { code: "D-ABS", severity: "W", date: "2026-09-11", params: { reason: "work_on_absence", kind: "sick" } },
  { code: "D-ABS", severity: "W", date: "2026-09-11", params: { reason: "work_on_absence", kind: "unpaid" } },
  { code: "D-ABS", severity: "W", date: "2026-09-11", params: { reason: "work_on_absence", kind: "other" } },
  { code: "D-ABS", severity: "W", date: "2026-09-12", params: { reason: "code_without_record", code: "K" } },
  { code: "D-OUT", severity: "W", date: "2026-09-14" },
  { code: "D-LATE", severity: "E", date: "2026-09-15", params: { daysLate: 9 } },
  { code: "M-SUM", severity: "W", params: { writtenTotal: 9600, rowsTotal: 9570 } },
  { code: "M-MILO", severity: "E", params: { basis: "gross", shortfallCents: 12345, wageCents: 1282 } },
  { code: "M-MILO", severity: "E", params: { basis: "monthly", shortfallCents: 500, wageCents: 1282 } },
  { code: "M-MILO", severity: "E", params: { basis: "hourly", shortfallCents: null, rateCents: 1200, wageCents: 1282 } },
  { code: "M-AVG6", severity: "E", params: { months: 6, avgMinutes: 512, limitMinutes: 480 } },
  { code: "M-AVG6", severity: "W", params: { months: 3, avgMinutes: 500, limitMinutes: 480 } },
  { code: "M-MINIJOB", severity: "W", params: { earningsCents: 61000, limitCents: 55600 } },
  { code: "M-PAYDATE", severity: "W", params: { paidOn: "2026-11-05", deadline: "2026-10-30" } },
  { code: "M-TYPE", severity: "I" },
];

const LOCALES = Object.keys(messages) as (keyof typeof messages)[];

describe("findingMessage", () => {
  it("покрыт каждый код FindingCode", () => {
    const codes = Object.keys(FINDING_KEYS) as FindingCode[];
    expect(new Set(SAMPLES.map((s) => s.code))).toEqual(new Set(codes));
  });

  it("каждый ключ каждого кода есть во всех 6 языках", () => {
    const missing: string[] = [];
    for (const keys of Object.values(FINDING_KEYS)) {
      for (const key of keys) for (const l of LOCALES) if (!(key in messages[l])) missing.push(`${l}:${key}`);
    }
    expect(missing).toEqual([]);
  });

  it("выдаёт только ключи своего кода, и все {плейсхолдеры} заполнены", () => {
    for (const f of SAMPLES) {
      const m = findingMessage(f, "de");
      expect(FINDING_KEYS[f.code]).toContain(m.key);
      for (const l of LOCALES) {
        const text = interpolate((messages[l] as Record<string, string>)[m.key], m.params);
        expect(text, `${l}:${m.key}`).not.toMatch(/\{\w+\}/);
      }
    }
  });

  it("каждый ключ FINDING_KEYS реально выдаётся каким-то вариантом", () => {
    const used = new Set(SAMPLES.map((f) => findingMessage(f, "de").key));
    for (const keys of Object.values(FINDING_KEYS)) for (const k of keys) expect(used, k).toContain(k);
  });

  it("минуты — h:mm, деньги — евро, даты — дд.мм.гггг", () => {
    expect(findingMessage(SAMPLES[7], "de").params).toEqual({ pause: 15, net: "7:00", required: 30 });
    expect(findingMessage(SAMPLES[8], "de").params).toEqual({ rest: "9:00" });
    const gross = findingMessage(SAMPLES[21], "de");
    expect(gross.key).toBe("wtFindingMMiloGross");
    expect(gross.params.amount).toMatch(/^123,45\s€$/);
    expect(gross.params.wage).toMatch(/^12,82\s€$/);
    const rate = findingMessage(SAMPLES[23], "de");
    expect(rate.key).toBe("wtFindingMMiloRate");
    expect(rate.params.rate).toMatch(/^12,00\s€$/);
    expect(findingMessage(SAMPLES[27], "de").params).toEqual({ paidOn: "05.11.2026", deadline: "30.10.2026" });
    expect(findingMessage(SAMPLES[25], "de")).toEqual({ key: "wtFindingMAvg6Forecast", params: { avg: "8:20", n: 3 } });
  });

  it("D-DAUER-MONTH: меньше — не «с паузой», а отдельной фразой с модулем разницы", () => {
    expect(findingMessage({ code: "D-DAUER-MONTH", severity: "W", params: { deltaMinutes: -15 } }, "de")).toEqual({
      key: "wtFindingDDauerMonthLess",
      params: { delta: "0:15" },
    });
    expect(findingMessage({ code: "D-DAUER-MONTH", severity: "W", params: { deltaMinutes: 30 } }, "de").key).toBe("wtFindingDDauerMonth");
  });

  it("D-ABS с кодом без записи в KEPwise называет код", () => {
    expect(findingMessage(SAMPLES[17], "ru")).toEqual({ key: "wtFindingDAbsCode", params: { code: "K" } });
  });
});

describe("форматы", () => {
  it("formatCents: null — прочерк", () => {
    expect(formatCents(null, "de")).toBe("—");
    expect(formatCents(1282, "en")).toBe("€12.82");
  });
  it("formatIsoDate и shortDay не сдвигают день поясом", () => {
    expect(formatIsoDate("2026-03-29", "de")).toBe("29.03.2026");
    expect(shortDay("2026-03-29")).toBe("29.03.");
  });
});

describe("sortFindings", () => {
  it("E, потом W, потом I; внутри — по дате", () => {
    const sorted = sortFindings([
      { code: "D-8H", severity: "I", date: "2026-09-01" },
      { code: "D-EMPTY", severity: "W", date: "2026-09-05" },
      { code: "D-REST", severity: "E", date: "2026-09-09" },
      { code: "D-WE", severity: "W", date: "2026-09-02" },
    ]);
    expect(sorted.map((f) => `${f.severity}${f.date?.slice(8)}`)).toEqual(["E09", "W02", "W05", "I01"]);
  });
});
